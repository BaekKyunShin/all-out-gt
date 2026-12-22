import { maskChat } from './chatFilter';
import { CLOSE, ROOM_MAX } from './protocol';
import type { Away, RoomConfig, ServerMsg } from './protocol';
import { endRace, endResults, onFinish, onLap, onStart, onStop, stopRunner } from './race';
import { expiresAt, nextWake, roomClosesAt, seatOf, viewOf } from './state';
import type { CarPick, Conn, Effect, Resume, Room, RoomCore, RoomEvent, RoomMsg, Seat } from './state';
import { canSetUp, patch, say, setConn, setRunner, setSeat, settleHost, shut, touch, unreadyAll, whoOf } from './turn';
import type { Turn, Who } from './turn';

/**
 * 친구 방의 규칙(설계 2-2 · 2-6 · 4-3): 사건 하나 → 다음 방 + 할 일. 저장 · 타이머 · 소켓 · 난수 · 시계를 모르는 순수 함수라
 * Cloudflare 방 객체와 개발용 Node 서버가 같은 것을 부른다. 넘긴 방은 바꾸지 않고, 바뀌지 않은 core · conns는 같은 객체로 돌려준다
 * (부르는 쪽이 !==로 저장할지 정한다).
 */

/** 스스로 나간 소켓을 닫는 코드(WebSocket의 정상 닫기). */
const CLOSE_LEFT = 1000;
/** 떠난 사람의 입장권을 기억하는 시간: 입장권 수명 60초 + 발급 서버와의 시계 차이 여유. 그 뒤로는 서명 확인이 만료로 막는다. */
const LEFT_MS = 120_000;
/** 도배로 이만큼 닫히면 그 방에서 차단한다(설계 4-5). */
const FLOOD_MAX = 3;

type Join = Extract<RoomEvent, { e: 'join' }>;
type Rejoin = Extract<RoomEvent, { e: 'resume' }>;

export function step(room: Room, ev: RoomEvent, now: number): { room: Room; effects: Effect[] } {
  const t: Turn = { core: room.core, conns: room.conns, now, closes: [], says: [], greet: null, over: false };
  handle(t, ev);
  if (t.over) return endRoom(room);
  keepTime(t);
  // 울린 알람은 이미 없어졌다
  return settle(room, t, ev.e === 'wake' ? null : nextWake(room, now));
}

function handle(t: Turn, ev: RoomEvent): void {
  switch (ev.e) {
    case 'join': return onJoin(t, ev);
    case 'resume': return onResume(t, ev);
    case 'wake': return onWake(t);
  }
  if (forLobby(ev)) leaveResults(t);
  const who = whoOf(t, ev.cid);
  if (!who) return; // 이미 밀려나거나 닫은 소켓의 뒤늦은 사건
  switch (ev.e) {
    case 'msg': return onMsg(t, who, ev.msg);
    case 'start':
      markLost(t);
      touch(t);
      return onStart(t, who, ev);
    case 'drop': return onDrop(t, who);
    case 'flood': return onFlood(t, who);
  }
}

/** 대기실에서만 되는 방장의 일. 결과를 보일 시각이 지났으면 먼저 대기실로 돌아온다 — 알람이 늦었다고 누른 것이 답 없이 버려지지 않게. */
const forLobby = (ev: RoomEvent): boolean => ev.e === 'start' || (ev.e === 'msg' && (ev.msg.t === 'config' || ev.msg.t === 'ai'));

/** 자격이 없거나 지금 단계에 맞지 않는 메시지는 조용히 무시한다(화면이 막는 일이라 답할 말이 없다). */
function onMsg(t: Turn, who: Who, msg: RoomMsg): void {
  if (msg.t === 'time') return say(t, who.conn.cid, { t: 'time', c: msg.c, s: t.now });
  markLost(t);
  switch (msg.t) {
    case 'lap': return onLap(t, who, msg);
    case 'finish': return onFinish(t, who, msg);
    case 'stop': return onStop(t, who, msg);
  }
  touch(t);
  switch (msg.t) {
    case 'car': return onCar(t, who, msg);
    case 'ready': return onReady(t, who, msg.on);
    case 'away': return onAway(t, who, msg.what, msg.pct);
    case 'visible': return setConn(t, who.conn.cid, { visible: msg.on });
    case 'chat': return say(t, 'all', { t: 'chat', id: who.seat.id, nick: who.seat.nick, text: maskChat(msg.text) });
    case 'config': return onConfig(t, who, msg.config);
    case 'ai': return 'add' in msg ? addAi(t, who) : removeAi(t, who, msg.remove);
    case 'kick': return onKick(t, who, msg.id);
    case 'leave': return onLeave(t, who);
  }
}

/** 작업대 → 다음 방과 할 일. 차례: 닫기 → 바뀐 방 → 알림 → 알람(armed = 지금 맞춰져 있는 시각). */
function settle(before: Room, t: Turn, armed: number | null): { room: Room; effects: Effect[] } {
  const same = t.core === before.core && t.conns === before.conns;
  const room = same ? before : { core: t.core, conns: t.conns };
  const says = room.conns.length > 0 ? t.says : []; // 들을 사람이 없으면 보내지 않는다
  const effects = [...t.closes, ...roomNews(before, room, t), ...says];
  const at = nextWake(room, t.now);
  if (at !== armed) effects.push({ x: 'wake', at });
  return { room, effects };
}

/** 모두 닫고 방을 지운다. core는 넘겨받은 그대로 돌려준다 — 지운 뒤에 저장해 방이 되살아나는 일이 없게. */
function endRoom({ core, conns }: Room): { room: Room; effects: Effect[] } {
  const closes = conns.map((c): Effect => ({ x: 'close', cid: c.cid, code: CLOSE.ended }));
  return { room: { core, conns: [] }, effects: [...closes, { x: 'end' }] };
}

/** 보이는 것이 바뀌었으면 바뀐 방을 모두에게. 방금 들어온 소켓에는 언제나 welcome을. */
function roomNews(before: Room, room: Room, { greet, now }: Turn): Effect[] {
  if (room === before) return [];
  const view = viewOf(room);
  // 소켓이 끊김 사건 없이 사라졌으면 넘겨받은 방에는 이미 없어 앞뒤가 같아 보인다 → 이번에 끊긴 것으로 적은 자리가 있으면 알린다
  const lost = room.core.seats.some((s) => s.lostAt !== null && seatOf(before.core, s.id)?.lostAt === null);
  const changed = lost || JSON.stringify(view) !== JSON.stringify(viewOf(before));
  const news: ServerMsg = { t: 'room', room: view };
  if (!greet) return changed && room.conns.length > 0 ? [{ x: 'send', to: 'all', msg: news }] : [];
  const others = changed ? room.conns.filter((c) => c.cid !== greet.cid) : [];
  return [
    { x: 'send', to: greet.cid, msg: { t: 'welcome', you: greet.id, resume: greet.token, now, room: view } },
    ...others.map((c): Effect => ({ x: 'send', to: c.cid, msg: news })),
  ];
}

// ── 들어오기 ──

/** 아는 칸만. -0은 JSON으로 왕복하면 0이 되므로 0으로 둔다. */
const carOf = ({ carId, paint, carClass }: CarPick): CarPick => ({ carId, paint: paint === null ? null : paint + 0, carClass });

function onJoin(t: Turn, ev: Join): void {
  markLost(t);
  clearLost(t, ev.id);
  const refused = joinRefusal(t.core, ev);
  if (refused === null) enter(t, ev);
  else shut(t, ev.cid, refused);
  settleHost(t);
}

function enter(t: Turn, ev: Join): void {
  // 이미 앉은 사람이면 자리는 두고, 지금 들어온 창이 고른 차로 바꾼다
  if (seatOf(t.core, ev.id)) setSeat(t, ev.id, { nick: ev.nick, lastIat: ev.iat, ...carOf(ev.car) });
  else sitDown(t, ev);
  plugIn(t, ev.id, ev, null);
}

/** 입장권으로 들어올 수 없는 까닭(닫는 코드). 들어올 수 있으면 null. */
function joinRefusal(core: RoomCore, ev: Join): number | null {
  if (core.joins === 0) return ev.create ? null : CLOSE.missing;
  if (core.banned.includes(ev.id)) return CLOSE.kicked;
  const seat = seatOf(core, ev.id);
  const lastIat = seat?.lastIat ?? core.left.find((l) => l.id === ev.id)?.iat;
  if (lastIat !== undefined && ev.iat <= lastIat) return CLOSE.auth;
  return !seat && core.seats.length >= ROOM_MAX ? CLOSE.full : null;
}

/** 새 자리. 방의 첫 사람이면 방장이고, 사람 + AI가 정원을 넘으면 번호가 큰 AI부터 빠진다. */
function sitDown(t: Turn, ev: Join): void {
  const { core } = t;
  const joined = core.joins + 1;
  const seat: Seat = { id: ev.id, nick: ev.nick, ...carOf(ev.car), wins: 0, joined, lostAt: null, lastIat: ev.iat, resumeHash: null, usedHash: null, floods: 0 };
  const seats = [...core.seats, seat];
  const ai = seats.length + core.ai.length > ROOM_MAX ? core.ai.slice(0, ROOM_MAX - seats.length) : core.ai;
  t.core = { ...core, joins: joined, hostId: core.joins === 0 ? ev.id : core.hostId, seats, ai };
  for (const c of t.conns) say(t, c.cid, { t: 'notice', what: 'joined', id: ev.id, nick: ev.nick });
}

/**
 * 토큰이 맞는 자리에 다시 잇는다. 거절할 때 그 사람이 이미 이어져 있으면 다른 창이 이어받은 것이라 replaced로 닫는다
 * — auth면 옛 창이 스스로 새 입장권을 받아 와, 지금 달리는 새 창을 밀어낸다.
 */
function onResume(t: Turn, ev: Rejoin): void {
  markLost(t);
  const seat = t.core.seats.find((s) => s.resumeHash === ev.hash || s.usedHash === ev.hash);
  if (!seat) return shut(t, ev.cid, t.conns.some((c) => c.id === ev.id) ? CLOSE.replaced : CLOSE.auth);
  plugIn(t, seat.id, ev, ev.hash);
  settleHost(t);
}

/** 앉은 사람에게 새 소켓을 잇는다. 그 사람의 옛 소켓은 나중 것에 밀려 닫힌다. 준비처럼 연결마다의 값은 처음부터다. */
function plugIn(t: Turn, id: number, { cid, build, resume }: { cid: string; build: string; resume: Resume }, usedHash: string | null): void {
  for (const c of t.conns) if (c.id === id) shut(t, c.cid, CLOSE.replaced);
  const conn: Conn = { cid, id, build, ready: false, away: null, pct: null, visible: true };
  t.conns = [...t.conns.filter((c) => c.id !== id), conn];
  setSeat(t, id, { lostAt: null, resumeHash: resume.hash, usedHash });
  setRunner(t, id, { dropped: true });
  t.greet = { cid, id, token: resume.token };
  touch(t);
}

// ── 끊김 · 나가기 · 깨우기 ──

function onDrop(t: Turn, { seat }: Who): void {
  unplug(t, seat.id);
  markLost(t);
}

/** 도배. 두 번까지는 닫기만 하고(자리는 끊긴 줄로 남아 다시 이을 수 있다) 세 번째면 내보낸다. 방장이라도 같다. */
function onFlood(t: Turn, { conn, seat }: Who): void {
  const floods = seat.floods + 1;
  if (floods >= FLOOD_MAX) {
    ban(t, seat, CLOSE.flood);
    markLost(t);
    return settleHost(t);
  }
  shut(t, conn.cid, CLOSE.flood);
  setSeat(t, seat.id, { floods });
  unplug(t, seat.id);
  markLost(t);
}

/**
 * 이어진 소켓이 없는데 끊긴 줄 모르는 자리를 끊긴 것으로 적는다. 방 객체가 다시 시작하면 소켓이 끊김 사건 없이 사라질 수 있다
 * — 적어 두지 않으면 그 자리는 치워지지 않고, 남은 사람의 채팅이 유휴를 미루는 동안 사라진 방장이 방을 붙든다.
 */
function markLost(t: Turn): void {
  const gone = t.core.seats.filter((s) => s.lostAt === null && !t.conns.some((c) => c.id === s.id));
  for (const { id } of gone) setSeat(t, id, { lostAt: t.now });
  if (gone.length > 0) restIfEmpty(t);
}

/** 그 사람의 소켓을 방에서 뗀다. 마지막 소켓이었으면 이때부터 빈 방이다. */
function unplug(t: Turn, id: number): void {
  if (!t.conns.some((c) => c.id === id)) return;
  t.conns = t.conns.filter((c) => c.id !== id);
  restIfEmpty(t);
}

/** 빈 방이 된 시각을 적는다(어차피 core가 바뀌는 사건이라 저장이 늘지 않는다). */
function restIfEmpty(t: Turn): void {
  if (t.conns.length === 0) t.core = patch(t.core, { idleSince: t.now });
}

function onLeave(t: Turn, { seat }: Who): void {
  standUp(t, seat, 'left', CLOSE_LEFT);
  settleHost(t);
}

/** 자리를 없앤다. 달리던 사람이면 그 판에는 멈춘 사람으로 남는다. */
function standUp(t: Turn, seat: Seat, what: 'left' | 'kicked', code: number): void {
  for (const c of t.conns) if (c.id === seat.id) shut(t, c.cid, code);
  stopRunner(t, seat.id);
  const { core } = t;
  const left = core.left.filter((l) => l.id !== seat.id && t.now - l.at < LEFT_MS);
  t.core = { ...core, seats: core.seats.filter((s) => s.id !== seat.id), left: [...left, { id: seat.id, iat: seat.lastIat, at: t.now }] };
  unplug(t, seat.id);
  say(t, 'all', { t: 'notice', what, id: seat.id, nick: seat.nick });
}

/**
 * 단계를 지금 시각까지 넘긴다: 달리는 중 → 결과 → 대기실. 알람이 늦어도 갇히지 않게 어떤 사건이든 다룬 뒤에 본다.
 * 다루기 전에 넘기지 않는 까닭: 이미 닿은 결승 · 멈춤 보고는 세고 닫아야 하고, 오래 끊겼다 지금 돌아온 본인의 자리를 치우면 안 되고,
 * 지금 나가는 사람을 방장으로 뽑으면 안 된다.
 */
function keepTime(t: Turn): void {
  endRace(t);
  leaveResults(t);
}

/** 결과를 다 보였으면 대기실로 돌아와, 판 때문에 미뤄 둔 자리와 방장을 정리한다. */
function leaveResults(t: Turn): void {
  if (!endResults(t)) return;
  clearLost(t);
  settleHost(t);
}

/** 알람. 할 일마다 제 시각이 됐는지 다시 본다(일찍 울리거나 겹쳐 울려도 되게). 방을 닫을지는 판을 넘긴 뒤에 본다(달리는 판에는 유휴와 수명이 없다). */
function onWake(t: Turn): void {
  markLost(t);
  keepTime(t);
  const end = roomClosesAt(t);
  if (end !== null && t.now >= end) {
    t.over = true;
    return;
  }
  clearLost(t);
  settleHost(t);
}

/**
 * 시각이 지난 끊긴 자리를 치운다. 누가 들어올 때도 부른다(알람이 늦으면 지난 자리 때문에 새 사람이 못 들어온다)
 * — 그때 들어오는 본인(but)의 자리는 둔다(우승 횟수가 이어지게).
 */
function clearLost(t: Turn, but?: number): void {
  for (const seat of t.core.seats) {
    const at = expiresAt(t.core, seat);
    if (at !== null && t.now >= at && seat.id !== but) standUp(t, seat, 'left', CLOSE_LEFT);
  }
}

// ── 준비 ──

/** 차를 바꾼다(레이스 중에도 — 달리는 판은 출발 때 굳힌 차로 끝까지 간다). */
function onCar(t: Turn, { conn, seat }: Who, car: CarPick): void {
  const { core } = t;
  setSeat(t, seat.id, carOf(car));
  if (t.core !== core) setConn(t, conn.cid, { ready: false });
}

/** 준비는 손님의 일이다. 불러오는 중에도 받는다: 늦게 불러온 사람은 기다리지 않고 늦게 출발하므로(설계 2-3) 막을 까닭이 없다. */
function onReady(t: Turn, { conn, seat }: Who, on: boolean): void {
  if (seat.id === t.core.hostId) return;
  if (on && conn.away === 'garage') return;
  const { carClass } = t.core.config;
  if (on && carClass !== null && seat.carClass !== carClass) return say(t, conn.cid, { t: 'no', why: 'class' });
  setConn(t, conn.cid, { ready: on });
}

/** 차고로 가면 준비가 풀린다. 불러오기는 준비한 뒤에도 시작된다(새로 온 친구의 차 받기 등) — 풀지 않는다. */
function onAway(t: Turn, { conn }: Who, what: Away, pct: number | undefined): void {
  setConn(t, conn.cid, { away: what, pct: pct === undefined ? null : pct + 0, ready: conn.ready && what !== 'garage' });
}

// ── 방장의 일 ──

function onConfig(t: Turn, who: Who, config: RoomConfig): void {
  const next = patch(t.core.config, config);
  if (!canSetUp(t, who) || next === t.core.config) return;
  t.core = { ...t.core, config: next };
  unreadyAll(t);
}

/** 가장 작은 빈 번호로 하나 더한다(빠진 번호를 메워도 나머지 AI의 드라이버 · 차는 그대로다). */
function addAi(t: Turn, who: Who): void {
  const { seats, ai } = t.core;
  if (!canSetUp(t, who) || seats.length + ai.length >= ROOM_MAX) return;
  let n = 0;
  while (ai.includes(n)) n++;
  t.core = { ...t.core, ai: [...ai, n].sort((a, b) => a - b) };
}

function removeAi(t: Turn, who: Who, n: number): void {
  const { ai } = t.core;
  if (canSetUp(t, who) && ai.includes(n)) t.core = { ...t.core, ai: ai.filter((k) => k !== n) };
}

/** 내보낸다(어느 단계든). 그 사람은 이 방에 다시 들어올 수 없다. */
function onKick(t: Turn, { seat }: Who, id: number): void {
  const target = seatOf(t.core, id);
  if (seat.id !== t.core.hostId || !target || id === seat.id) return;
  ban(t, target, CLOSE.kicked);
}

function ban(t: Turn, seat: Seat, code: number): void {
  t.core = { ...t.core, banned: [...t.core.banned, seat.id] };
  standUp(t, seat, 'kicked', code);
}
