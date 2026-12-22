import { maskChat } from './chatFilter';
import { CLOSE, ROOM_MAX } from './protocol';
import type { Away, ClientMsg, RoomConfig, ServerMsg } from './protocol';
import { endsAt, expiresAt, nextWake, pickHost, seatOf, viewOf } from './state';
import type { CarPick, Conn, Effect, Race, Resume, Room, RoomCore, RoomEvent, Seat } from './state';

/**
 * 친구 방의 규칙(설계 2-2 · 2-6 · 4-3): 사건 하나 → 다음 방 + 할 일. 저장 · 타이머 · 소켓 · 난수 · 시계를 모르는 순수 함수라
 * Cloudflare 방 객체와 개발용 Node 서버가 같은 것을 부른다. 넘긴 방은 바꾸지 않고, 바뀌지 않은 core · conns는 같은 객체로 돌려준다
 * (부르는 쪽이 !==로 저장할지 정한다).
 */

/** 스스로 나간 소켓을 닫는 코드(WebSocket의 정상 닫기). */
const CLOSE_LEFT = 1000;
/**
 * 유휴 시각을 적는 간격. 메시지마다 적으면 채팅 한 줄이 저장 한 번이 된다. 1분에 한 번이면 저장과 알람 두 줄이라
 * 하루 내내(깨어 있을 수 있는 28.9시간) 떠들어도 약 3,500줄 — 무료 한도 10만 줄의 4%다. 대신 유휴 30분이 1분까지 이르게 찰 수 있다.
 */
const IDLE_STEP_MS = 60_000;
/** 떠난 사람의 입장권을 기억하는 시간: 입장권 수명 60초 + 발급 서버와의 시계 차이 여유. 그 뒤로는 서명 확인이 만료로 막는다. */
const LEFT_MS = 120_000;
/** 도배로 이만큼 닫히면 그 방에서 차단한다(설계 4-5). */
const FLOOD_MAX = 3;

type Join = Extract<RoomEvent, { e: 'join' }>;
type Rejoin = Extract<RoomEvent, { e: 'resume' }>;

/** 사건 하나를 다루는 동안의 작업대. core · conns는 고치지 않고 새 것으로 바꿔 끼운다. */
export interface Turn extends Room {
  readonly now: number;
  closes: Effect[];
  /** 바뀐 방을 알린 다음에 보낼 것(알림 · 채팅 · 답). */
  says: Effect[];
  /** 방금 들어온 소켓: 바뀐 방 대신 welcome을 받는다. */
  greet: { cid: string; id: number; token: string } | null;
  /** 방을 닫는다. */
  over: boolean;
}

export function step(room: Room, ev: RoomEvent, now: number): { room: Room; effects: Effect[] } {
  const t: Turn = { core: room.core, conns: room.conns, now, closes: [], says: [], greet: null, over: false };
  handle(t, ev);
  if (t.over) return endRoom(room);
  // 울린 알람은 이미 없어졌다
  return settle(room, t, ev.e === 'wake' ? null : nextWake(room, now));
}

function handle(t: Turn, ev: RoomEvent): void {
  switch (ev.e) {
    case 'join': return onJoin(t, ev);
    case 'resume': return onResume(t, ev);
    case 'wake': return onWake(t);
  }
  const who = whoOf(t, ev.cid);
  if (!who) return; // 이미 밀려나거나 닫은 소켓의 뒤늦은 사건
  switch (ev.e) {
    case 'msg': return onMsg(t, who, ev.msg);
    case 'drop': return onDrop(t, who);
    case 'flood': return onFlood(t, who);
  }
}

/** 메시지를 보낸 사람(이어진 소켓과 그 자리). */
interface Who { conn: Conn; seat: Seat }

function whoOf(t: Turn, cid: string): Who | undefined {
  const conn = t.conns.find((c) => c.cid === cid);
  const seat = conn && seatOf(t.core, conn.id);
  return seat && { conn, seat };
}

/** 자격이 없거나 지금 단계에 맞지 않는 메시지는 조용히 무시한다(화면이 막는 일이라 답할 말이 없다). */
function onMsg(t: Turn, who: Who, msg: ClientMsg): void {
  if (msg.t === 'time') return say(t, who.conn.cid, { t: 'time', c: msg.c, s: t.now });
  markLost(t);
  switch (msg.t) {
    // 달리는 판의 규칙(Task 1.4)
    case 'start': case 'lap': case 'finish': case 'stop': return;
  }
  touch(t);
  switch (msg.t) {
    case 'car': return onCar(t, who, msg);
    case 'ready': return onReady(t, who, msg.on);
    case 'away': return onAway(t, who, msg.what, msg.pct);
    case 'visible': return setConn(t, who.conn, { visible: msg.on });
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
  const changed = JSON.stringify(view) !== JSON.stringify(viewOf(before));
  const news: ServerMsg = { t: 'room', room: view };
  if (!greet) return changed && room.conns.length > 0 ? [{ x: 'send', to: 'all', msg: news }] : [];
  const others = changed ? room.conns.filter((c) => c.cid !== greet.cid) : [];
  return [
    { x: 'send', to: greet.cid, msg: { t: 'welcome', you: greet.id, resume: greet.token, now, room: view } },
    ...others.map((c): Effect => ({ x: 'send', to: c.cid, msg: news })),
  ];
}

// ── 작업대 도구 ──

/** 바뀐 칸이 있을 때만 새 객체(같은 값으로 고치면 그대로 — 저장도 알림도 없게). */
function patch<T extends object>(old: T, change: Partial<T>): T {
  return (Object.keys(change) as (keyof T)[]).some((k) => !Object.is(old[k], change[k])) ? { ...old, ...change } : old;
}

const swap = <T>(list: T[], old: T, next: T): T[] => (next === old ? list : list.map((v) => (v === old ? next : v)));

function setSeat(t: Turn, seat: Seat, change: Partial<Seat>): void {
  t.core = patch(t.core, { seats: swap(t.core.seats, seat, patch(seat, change)) });
}

function setConn(t: Turn, conn: Conn, change: Partial<Conn>): void {
  t.conns = swap(t.conns, conn, patch(conn, change));
}

/** 대기실에서 누가 무언가 했다(유휴를 다시 센다). */
function touch(t: Turn): void {
  if (t.core.phase === 'lobby' && t.now - t.core.idleSince >= IDLE_STEP_MS) t.core = { ...t.core, idleSince: t.now };
}

const say = (t: Turn, to: 'all' | string, msg: ServerMsg): void => void t.says.push({ x: 'send', to, msg });
const shut = (t: Turn, cid: string, code: number): void => void t.closes.push({ x: 'close', cid, code });

/** 아는 칸만. -0은 JSON으로 왕복하면 0이 되므로 0으로 둔다. */
const carOf = ({ carId, paint, carClass }: CarPick): CarPick => ({ carId, paint: paint === null ? null : paint + 0, carClass });

// ── 들어오기 ──

function onJoin(t: Turn, ev: Join): void {
  markLost(t);
  clearLost(t, ev.id);
  const refused = refusal(t.core, ev);
  if (refused === null) enter(t, ev);
  else shut(t, ev.cid, refused);
  settleHost(t);
}

function enter(t: Turn, ev: Join): void {
  const seat = seatOf(t.core, ev.id);
  // 이미 앉은 사람이면 자리는 두고, 지금 들어온 창이 고른 차로 바꾼다
  if (seat) setSeat(t, seat, { nick: ev.nick, lastIat: ev.iat, ...carOf(ev.car) });
  else sitDown(t, ev);
  plugIn(t, ev.id, ev);
}

/** 입장권으로 들어올 수 없는 까닭(닫는 코드). 들어올 수 있으면 null. */
function refusal(core: RoomCore, ev: Join): number | null {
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
  const seat: Seat = { id: ev.id, nick: ev.nick, ...carOf(ev.car), wins: 0, joined, lostAt: null, lastIat: ev.iat, resumeHash: null, floods: 0 };
  const seats = [...core.seats, seat];
  const ai = seats.length + core.ai.length > ROOM_MAX ? core.ai.slice(0, ROOM_MAX - seats.length) : core.ai;
  t.core = { ...core, joins: joined, hostId: core.joins === 0 ? ev.id : core.hostId, seats, ai };
  for (const c of t.conns) say(t, c.cid, { t: 'notice', what: 'joined', id: ev.id, nick: ev.nick });
}

function onResume(t: Turn, ev: Rejoin): void {
  markLost(t);
  const seat = t.core.seats.find((s) => s.resumeHash === ev.hash);
  if (!seat) return shut(t, ev.cid, CLOSE.auth);
  plugIn(t, seat.id, ev);
  settleHost(t);
}

/** 앉은 사람에게 새 소켓을 잇는다. 그 사람의 옛 소켓은 나중 것에 밀려 닫힌다. 준비처럼 연결마다의 값은 처음부터다. */
function plugIn(t: Turn, id: number, { cid, build, resume }: { cid: string; build: string; resume: Resume }): void {
  for (const c of t.conns) if (c.id === id) shut(t, c.cid, CLOSE.replaced);
  const conn: Conn = { cid, id, build, ready: false, away: null, pct: null, visible: true };
  t.conns = [...t.conns.filter((c) => c.id !== id), conn];
  setSeat(t, seatOf(t.core, id)!, { lostAt: null, resumeHash: resume.hash });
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
    return settleHost(t);
  }
  shut(t, conn.cid, CLOSE.flood);
  setSeat(t, seat, { floods });
  unplug(t, seat.id);
  markLost(t);
}

/**
 * 이어진 소켓이 없는데 끊긴 줄 모르는 자리를 끊긴 것으로 적는다. 방 객체가 다시 시작하면 소켓이 끊김 사건 없이 사라질 수 있다
 * — 적어 두지 않으면 그 자리는 치워지지 않고, 남은 사람의 채팅이 유휴를 미루는 동안 사라진 방장이 방을 붙든다.
 */
function markLost(t: Turn): void {
  const gone = t.core.seats.filter((s) => s.lostAt === null && !t.conns.some((c) => c.id === s.id));
  for (const seat of gone) setSeat(t, seat, { lostAt: t.now });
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
  const { core } = t;
  for (const c of t.conns) if (c.id === seat.id) shut(t, c.cid, code);
  const left = core.left.filter((l) => l.id !== seat.id && t.now - l.at < LEFT_MS);
  t.core = {
    ...core, race: core.race && stopRunner(core.race, seat.id),
    seats: core.seats.filter((s) => s.id !== seat.id), left: [...left, { id: seat.id, iat: seat.lastIat, at: t.now }],
  };
  unplug(t, seat.id);
  say(t, 'all', { t: 'notice', what, id: seat.id, nick: seat.nick });
}

/** 결승하지 못한 채 나간 사람은 「완주 못 함」이다. */
const stopRunner = (race: Race, id: number): Race =>
  ({ ...race, runners: race.runners.map((r) => (r.id === id && r.ms === null ? { ...r, out: true } : r)) });

/** 알람. 할 일마다 제 시각이 됐는지 다시 본다(일찍 울리거나 겹쳐 울려도 되게). */
function onWake(t: Turn): void {
  markLost(t);
  const end = endsAt(t);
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

/**
 * 방장 자리를 정한다(누가 방장이어야 하는지는 pickHost). 대기실에서만 바뀐다 — 레이스 · 결과는 방이 스스로 넘기므로 방장이 필요 없다.
 * 대기실로 돌아오는 순간(Task 1.4)에도 부른다.
 */
export function settleHost(t: Turn): void {
  if (t.core.phase !== 'lobby') return;
  const hostId = pickHost(t, t.now);
  if (hostId === t.core.hostId) return;
  t.core = { ...t.core, hostId };
  setConn(t, t.conns.find((c) => c.id === hostId)!, { ready: false });
  say(t, 'all', { t: 'notice', what: 'host', id: hostId, nick: seatOf(t.core, hostId)!.nick });
}

// ── 준비 ──

/** 차를 바꾼다(레이스 중에도 — 달리는 판은 출발 때 굳힌 차로 끝까지 간다). */
function onCar(t: Turn, { conn, seat }: Who, car: CarPick): void {
  const { core } = t;
  setSeat(t, seat, carOf(car));
  if (t.core !== core) setConn(t, conn, { ready: false });
}

/** 준비는 손님의 일이다. 불러오는 중에도 받는다: 늦게 불러온 사람은 기다리지 않고 늦게 출발하므로(설계 2-3) 막을 까닭이 없다. */
function onReady(t: Turn, { conn, seat }: Who, on: boolean): void {
  if (seat.id === t.core.hostId) return;
  if (on && conn.away === 'garage') return;
  const { carClass } = t.core.config;
  if (on && carClass !== null && seat.carClass !== carClass) return say(t, conn.cid, { t: 'no', why: 'class' });
  setConn(t, conn, { ready: on });
}

/** 차고로 가면 준비가 풀린다. 불러오기는 준비한 뒤에도 시작된다(새로 온 친구의 차 받기 등) — 풀지 않는다. */
function onAway(t: Turn, { conn }: Who, what: Away, pct: number | undefined): void {
  setConn(t, conn, { away: what, pct: pct === undefined ? null : pct + 0, ready: conn.ready && what !== 'garage' });
}

// ── 방장의 일 ──

/** 레이스 설정과 AI는 방장이 대기실에서만 바꾼다(달리는 판은 방 설정으로 짓는다 — RaceView). */
const canSetUp = ({ core }: Turn, { seat }: Who): boolean => seat.id === core.hostId && core.phase === 'lobby';

function onConfig(t: Turn, who: Who, config: RoomConfig): void {
  const next = patch(t.core.config, config);
  if (!canSetUp(t, who) || next === t.core.config) return;
  t.core = { ...t.core, config: next };
  if (t.conns.some((c) => c.ready)) t.conns = t.conns.map((c) => patch(c, { ready: false }));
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
