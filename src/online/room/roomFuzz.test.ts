import { describe, expect, it } from 'vitest';
import { createRng } from '../../core/rng';
import type { Rng } from '../../core/rng';
import { CLOSE, ROOM_MAX } from './protocol';
import type { Away, RoomConfig, RoomView, ServerMsg } from './protocol';
import { CONFIG, MIN, SEC, T0 } from './roomTestKit';
import { EMPTY_MS, expiresAt, GONE_MS, IDLE_MS, LIFE_MS, LOST_MS, newRoom, nextWake, raceCapMs, REPORT_MS, viewOf } from './state';
import type { CarPick, Conn, Effect, Resume, Room, RoomCore, RoomEvent, RoomMsg, Runner } from './state';
import { step } from './step';

/**
 * 방 규칙을 무작위로 두드리는 시험: 사람들이 들어오고 준비하고 달리는 방에 끊김 · 도배 · 틀린 토큰 · 늦은 알람을 섞고, 사건마다 지킬 것을 본다.
 * 고정 시험(step · race)이 떠올리지 못한 차례를 찾는 것이 일이다. 찾으면 그 차례를 고정 시험으로 옮기고 고친다.
 * 실패하면 시드와 마지막 사건들이 나온다. 그 시드만 다시: `ROOM_FUZZ=<시드> npx vitest run --project unit src/online/room/roomFuzz.test.ts`
 * (더 오래 돌려 볼 때는 `ROOM_FUZZ=<처음>-<끝>`).
 */

const SEEDS = 200;
const EVENTS = 300;

// ── 값싼 비교 ──

/** 같은 값인가(0과 -0을 가린다). toStrictEqual은 사건 6만 개에 쓰기에 느리다. */
function same(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  let more = Object.keys(b).length;
  for (const k in a) {
    if (!same(a[k as never], b[k as never])) return false;
    more--;
  }
  return more === 0;
}

/**
 * 깊이 얼리면서(규칙이 넘겨받은 방을 고치면 던진다) JSON으로 왕복해도 같은 값인지 본다.
 * 이미 언 것은 안까지 본 것이라 새로 생긴 칸만 돈다 — 왕복한 것과 통째로 견주는 것보다 훨씬 싸다.
 */
function seal(v: unknown): void {
  if (typeof v === 'number') return must(Number.isFinite(v) && !Object.is(v, -0), '저장하면 달라지는 수(-0 · 무한 · NaN)가 있다');
  if (v === null || typeof v === 'string' || typeof v === 'boolean') return;
  must(typeof v === 'object' && (Array.isArray(v) || Object.getPrototypeOf(v) === Object.prototype), `저장하면 달라지는 값이 있다: ${String(v)}`);
  if (Object.isFrozen(v)) return;
  Object.freeze(v);
  for (const k in v) seal(v[k as never]);
}

const revive = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

function must(ok: boolean, what: string): asserts ok {
  if (!ok) throw new Error(what);
}

const twice = (list: readonly unknown[]): boolean => new Set(list).size !== list.length;
const hasConn = ({ conns }: Room, cid: string): boolean => conns.some((c) => c.cid === cid);
/** 대기실에서 말이나 조작으로 치지 않는 메시지(유휴를 미루지 않는다): 시각 재기와, 판이 끝난 뒤에 늦게 닿은 보고. */
const QUIET: ReadonlySet<RoomMsg['t']> = new Set(['time', 'lap', 'finish', 'stop']);
const running = (r: Runner): boolean => r.ms === null && !r.out;

// ── 사건마다 지킬 것 ──

/** 방 하나만 보고 아는 것(방이 바뀐 사건마다). */
function checkRoom({ core, conns }: Room): void {
  const { phase, race, results, seats, ai, config } = core;
  const ids = seats.map((s) => s.id);
  must(!twice(ids), '한 사람이 두 자리에 앉았다');
  must(!twice(seats.map((s) => s.slot)) && seats.every((s) => Number.isInteger(s.slot) && s.slot >= 0 && s.slot < ROOM_MAX), '자리 번호가 겹치거나 0~7이 아니다');
  must(!twice(conns.map((c) => c.id)) && !twice(conns.map((c) => c.cid)), '한 사람에 연결이 둘이다');
  must(seats.length + ai.length <= ROOM_MAX, '사람과 AI가 정원을 넘었다');
  must(ai.every((n, i) => Number.isInteger(n) && n >= 0 && (i === 0 || n > ai[i - 1]!)), 'AI 번호가 겹치거나 차례가 틀렸다');
  must(!seats.some((s) => core.banned.includes(s.id)), '내보낸 사람이 앉아 있다');
  for (const c of conns) {
    const seat = seats.find((s) => s.id === c.id);
    must(seat !== undefined, '이어진 연결에 자리가 없다');
    must(seat.lostAt === null, '이어진 사람이 끊긴 것으로 적혀 있다');
    must(!c.ready || (c.id !== core.hostId && c.away !== 'garage' && (config.classes?.includes(seat.carClass) ?? true)), '준비할 수 없는 사람이 준비했다');
  }
  if (phase === 'lobby') {
    must(race === null && results === null && core.resultsUntil === null, '대기실에 지난 판이 남았다');
    must(conns.length === 0 || ids.includes(core.hostId), '대기실의 방장이 자리에 없다');
    return;
  }
  must(race !== null && !twice(race.runners.map((r) => r.id)), '달리는 명단이 없거나 겹친다');
  must(race.runners.every((r) => r.laps <= config.laps && !(r.out && r.ms !== null)), '랩이 넘치거나, 결승한 사람이 멈췄다');
  if (phase === 'race') {
    must(results === null && core.resultsUntil === null, '달리는 중인데 결과가 있다');
    must(race.runners.some(running), '모두 끝난 판이 끝나지 않았다');
    must(race.runners.every((r) => !running(r) || ids.includes(r.id)), '자리에 없는 사람이 달리고 있다');
    return;
  }
  must(results !== null && core.resultsUntil !== null, '결과 단계에 결과가 없다');
  must(!race.runners.some(running), '결과가 나왔는데 달리는 사람이 있다');
  must(results.length === race.runners.length && race.runners.every((r) => results.some((v) => v.id === r.id && v.ms === r.ms)), '결과가 달린 명단과 다르다');
  must(results.every((v, i) => i === 0 || (results[i - 1]!.ms ?? Infinity) <= (v.ms ?? Infinity)), '결과가 기록 순이 아니다');
}

/**
 * 시각이 지난 뒤의 어느 사건이든 단계를 넘기고 끊긴 줄을 치운다(알람이 늦어도 갇히지 않게). 시각을 셈하는 함수(phaseEnd · expiresAt)가 틀려도
 * 걸리게 여기서 따로 셈한다.
 */
function checkOnTime({ core, conns }: Room, now: number): void {
  const { phase, race, seats, config, resultsUntil } = core;
  if (phase === 'lobby') return must(conns.length === 0 || seats.every((s) => s.lostAt === null || now < s.lostAt + LOST_MS), '끊긴 지 30초가 지난 줄이 대기실에 남았다');
  if (phase === 'results') return must(now < resultsUntil!, '결과를 다 보였는데 대기실로 돌아가지 않았다');
  if (phase !== 'race') return;
  const { goAt, deadlineMs, runners } = race!;
  must(now < goAt + (deadlineMs === null ? raceCapMs(config.laps) : deadlineMs + REPORT_MS), '마감이나 상한이 지난 판이 끝나지 않았다');
  const waited = (r: Runner): boolean => running(r) && now < (seats.find((s) => s.id === r.id)?.lostAt ?? Infinity) + GONE_MS;
  must(runners.some(waited), '기다릴 사람이 없는 판이 끝나지 않았다');
}

/** 방을 바꾸지 않는 말들(준비 · 자리 비움 · 보고 있음은 저장하지 않는 연결의 값이다). */
const LIGHT: ReadonlySet<RoomMsg['t']> = new Set(['time', 'chat', 'visible', 'ready', 'away']);

/** 저장 횟수: core가 바뀔 때마다 저장 한 번이다. 자주 오는 메시지는 까닭이 있을 때만 바꾼다(까닭 없이 바꾸면 되풀이해 보내 하루 한도를 태울 수 있다). */
function checkSaved(msg: RoomMsg, old: RoomCore, core: RoomCore, now: number): void {
  if (core === old || !(LIGHT.has(msg.t) || msg.t === 'lap')) return;
  const why = core.phase !== old.phase
    || core.hostId !== old.hostId || core.seats.length < old.seats.length
    || core.seats.some((s) => s.lostAt !== null && old.seats.some((v) => v.id === s.id && v.lostAt === null))
    || (old.phase === 'lobby' && !QUIET.has(msg.t) && now - old.idleSince >= MIN)
    || (msg.t === 'lap' && core.race!.runners.some((r, i) => r.laps > old.race!.runners[i]!.laps));
  must(why, `까닭 없이 저장한다: ${msg.t}`);
}

/** 저장한 값이 앞으로만 가는지(한 번 정해진 것이 바뀌거나, 는 것이 줄지 않는지). */
function checkForward(old: RoomCore, core: RoomCore): void {
  // 결과를 다 보인 뒤라면 한 번 눌러 대기실을 지나 바로 출발한다
  must(core.raceNo === old.raceNo || (core.raceNo === old.raceNo + 1 && old.phase !== 'race' && core.phase === 'race'), '판의 번호가 틀렸다');
  must(core.joins >= old.joins, '입장의 횟수가 줄었다');
  must(old.phase === 'lobby' || core.phase === 'lobby' || (core.config === old.config && core.hostId === old.hostId), '달리는 중에 방 설정이나 방장이 바뀌었다');
  for (const s of core.seats) {
    const was = old.seats.find((v) => v.joined === s.joined);
    if (!was) continue;
    const won = s.wins - was.wins;
    must(won === 0 || (won === 1 && old.phase === 'race' && core.phase !== 'race'), '우승 횟수가 줄거나, 판이 끝나지 않았는데 늘었다');
    if (old.phase === 'race' && core.phase === 'results') must(won === Number(core.results!.some((v) => v.id === s.id && v.rank === 1 && v.ms !== null)), '우승 횟수가 결과와 다르다');
    must(s.slot === was.slot, '앉아 있는 사람의 자리 번호가 바뀌었다');
    must(s.id === was.id && s.lastIat >= was.lastIat && s.floods >= was.floods, '자리의 값이 되돌아갔다');
  }
  for (const { id, floods } of [...old.seats, ...old.left]) {
    const kept = core.seats.find((s) => s.id === id) ?? core.left.find((l) => l.id === id);
    must(floods === 0 || core.banned.includes(id) || (kept?.floods ?? 0) >= floods, '도배로 닫힌 횟수가 지워졌다');
  }
  const { race: a } = old, { race: b } = core;
  if (!a || !b || core.raceNo !== old.raceNo || a === b) return;
  must(a.deadlineMs === null || b.deadlineMs === a.deadlineMs, '마감이 바뀌었다');
  must(b.goAt === a.goAt && b.seed === a.seed && b.ai === a.ai && b.aiClass === a.aiClass && b.poseHz === a.poseHz, '굳힌 판이 바뀌었다');
  must(b.runners.length === a.runners.length, '달리는 명단이 바뀌었다');
  a.runners.forEach((was, i) => {
    const r = b.runners[i]!;
    must(r.id === was.id && r.carId === was.carId && r.paint === was.paint, '달리는 명단이 바뀌었다');
    must(r.laps >= was.laps && r.distance >= was.distance, '랩이나 거리가 줄었다');
    must(was.ms === null || (r.ms === was.ms && r.bestLapMs === was.bestLapMs), '결승 기록이 바뀌었다');
    must(!was.out || r.out, '멈춘 사람이 다시 달린다');
  });
}

/** 브라우저에 나가도 되는 칸의 이름. 비밀(재입장 토큰의 해시 · 입장권 시각 · 내보낸 명단)이 다른 이름으로 새도 걸리게 되는 것을 적는다. */
const OPEN = new Set([
  't', 'you', 'resume', 'now', 'room', 'race', 'id', 'nick', 'text', 'what', 'ms', 'deadlineMs', 'c', 's', 'why', // ServerMsg
  'code', 'hostId', 'phase', 'raceNo', 'config', 'seats', 'grid', 'ai', 'results', 'resultsUntil', // RoomView
  'trackId', 'laps', 'timeOfDay', 'weather', 'classes', // RoomConfig
  'slot', 'carId', 'paint', 'carClass', 'wins', 'ready', 'away', 'pct', 'lost', 'build', // SeatView
  'goAt', 'seed', 'poseHz', 'runners', 'aiClass', 'bestLapMs', 'out', 'rank', // RaceView · RunnerView · ResultRow
]);
/** 시험의 토큰과 해시는 이 글자로 시작한다. */
const TOKEN = 'token#', HASH = 'hash#';

function checkOpen(v: unknown, key = ''): void {
  if (typeof v === 'string') return must(!v.startsWith(HASH) && (!v.startsWith(TOKEN) || key === 'resume'), `비밀이 새어 나갔다: ${key}`);
  if (typeof v !== 'object' || v === null) return;
  if (Array.isArray(v)) return v.forEach((one) => checkOpen(one, key));
  for (const k in v) {
    must(OPEN.has(k), `모르는 칸이 나갔다: ${k}`);
    checkOpen(v[k as never], k);
  }
}

// ── 방 하나와 그 둘레(소켓 · 알람 · 저장소) ──

/** 방에 드나드는 사람: 브라우저가 기억하는 것. */
interface Person {
  id: number;
  /** 마지막으로 쓴 입장권의 발급 시각. */
  iat: number;
  /** 받아 둔 재입장 토큰의 해시(처음이면 null)와 이미 바뀐 옛것. */
  hash: string | null;
  used: string | null;
  /** 마지막으로 들어온 창과, 그 창에 자리를 내준 옛 창. */
  win: string | null;
  old: string | null;
}

/** 시험이 정말 방을 돌렸는지 세는 것: 시작한 판 · 누군가 완주하고 끝난 판 · 그 가운데 그 방의 둘째 판부터 · 방이 한 일의 종류. */
interface Tally { started: number; finished: number; again: number; seen: Set<string> }
/** 방이 할 수 있는 일 모두(버전 · 예산 · 다시 잇기로 닫는 것은 규칙 밖의 일이다). */
const EVERYTHING = [
  ...[1000, CLOSE.replaced, CLOSE.kicked, CLOSE.idle, CLOSE.expired, CLOSE.flood, CLOSE.full, CLOSE.missing, CLOSE.auth].map((code) => `close ${code}`),
  ...['unready', 'build', 'class', 'budget', 'alone'].map((why) => `no ${why}`),
  ...['joined', 'left', 'kicked', 'host'].map((what) => `notice ${what}`),
  'welcome', 'room', 'go', 'chat', 'finish', 'time', '옛 창을 막음',
].sort();

/** 방 하나와, 부르는 쪽(방 운전기)이 할 일을 흉내 낸 것. 사건을 넣을 때마다 위의 것들을 본다. */
class World {
  readonly rng: Rng;
  readonly tally: Tally;
  now = T0;
  room!: Room;
  /** 저장소와 소켓 첨부에서 되살린 같은 방. */
  back!: Room;
  alarm: number | null = null;
  people: Person[] = [];
  /** 이 방에 모이려는 사람 수. */
  size = 2;
  /** 이미 끝난 소켓(뒤늦은 사건을 보내 본다). */
  gone: string[] = [];
  /** 소켓마다 화면이 마지막으로 받은 방. */
  screens = new Map<string, RoomView>();
  /** 내보내졌다고 알린 사람. */
  kicked = new Set<number>();
  /** 마지막으로 누가 무언가 한 시각. */
  actedAt = T0;
  /** 최근 사건(실패를 알릴 때 쓴다). */
  log: { at: number; ev: RoomEvent | string }[] = [];
  events = 0;
  over = false;
  private serial = 0;

  constructor(seed: number, tally: Tally) {
    this.rng = createRng(seed);
    this.tally = tally;
    this.open();
  }

  /** 새 방(앞의 방이 끝났으면 다른 코드로 다시 만든 셈이다). 사건 300개로는 6시간이 거의 지나지 않아, 몇은 연 지 다섯 시간이 넘은 방이다. */
  open(): void {
    const { core, conns } = newRoom('482913', CONFIG, this.now);
    this.room = { core: { ...core, createdAt: this.now - (this.rng.chance(0.15) ? this.rng.int(300, 355) * MIN : 0) }, conns };
    seal(this.room);
    this.back = revive(this.room);
    this.alarm = null;
    this.people = Array.from({ length: 10 }, (_, i) => ({ id: 251 + i, iat: 0, hash: null, used: null, win: null, old: null }));
    this.size = this.rng.int(2, 9);
    this.gone = [];
    this.screens.clear();
    this.kicked.clear();
    this.over = false;
  }

  next(): number { return ++this.serial; }

  note(ev: RoomEvent | string): void {
    this.log.push({ at: this.now, ev });
    if (this.log.length > 12) this.log.shift();
  }

  /** 끊김 사건 없이 소켓이 사라진다(방 객체가 다시 시작했다). */
  vanish(cids: string[]): void {
    this.note(`사라짐: ${cids.join(' ')}`);
    const left = (conns: Conn[]): Conn[] => conns.filter((c) => !cids.includes(c.cid));
    this.room = { core: this.room.core, conns: left(this.room.conns) };
    seal(this.room);
    this.back = { core: this.back.core, conns: left(this.back.conns) };
    this.bury(cids);
  }

  private bury(cids: string[]): void {
    for (const cid of cids) this.screens.delete(cid);
    this.gone = [...this.gone, ...cids].slice(-6);
  }

  fire(ev: RoomEvent): void {
    this.events++;
    this.note(ev);
    const { room: old, back, now } = this;
    const got = step(old, ev, now);
    this.checkRevived(got, step(back, ev, now));
    const { room, effects } = got;
    this.over = effects.some((x) => x.x === 'end');
    if (!this.over) checkOnTime(room, now);
    if (!this.over && ev.e === 'msg') checkSaved(ev.msg, old.core, room.core, now);
    this.checkAnswered(ev, old, effects);
    if (!this.over && room !== old) {
      must(room.core === old.core || !same(room.core, old.core), '바뀐 것이 없는데 core가 새 객체다');
      // conns는 한 사건에 두 번 바뀌어 제자리로 올 수 있다(준비를 누른 순간 방장이 된 사람) → core가 그대로일 때만 본다
      must(room.core !== old.core || !same(room.conns, old.conns), '바뀐 것이 없는데 conns가 새 객체다');
      checkRoom(room);
      checkForward(old.core, room.core);
    }
    this.room = room;
    this.deliver(ev, old, effects);
    if (this.over) return this.checkEnd(old, effects);
    // 모르는 소켓의 사건과 시각 재기는 단계만 넘기고, 사라진 소켓은 돌아보지 않는다
    const deaf = 'cid' in ev && ev.e !== 'join' && ev.e !== 'resume' && (!hasConn(old, ev.cid) || (ev.e === 'msg' && ev.msg.t === 'time'));
    const { unaware } = this;
    must(deaf || !unaware, '소켓이 사라진 자리를 알아채지 못했다');
    this.checkAlarm(ev, unaware);
    if (!unaware) this.checkScreens();
    this.remember(ev, old);
  }

  /** 대기실이거나, 결과를 다 보인 뒤이거나, 결과표를 보는 사람이 없으면(앉은 손님이 모두 준비했다) 방장이 누른 출발은 언제나 답을 받는다(출발하거나 까닭을 듣거나). */
  private checkAnswered(ev: RoomEvent, { core, conns }: Room, effects: Effect[]): void {
    if (ev.e !== 'start' || !conns.some((c) => c.cid === ev.cid && c.id === core.hostId)) return;
    const open = core.phase === 'lobby' || (core.phase === 'results' && (this.now >= core.resultsUntil! || (this.now < core.createdAt + LIFE_MS && core.seats.every((s) => s.id === core.hostId || conns.some((c) => c.id === s.id && c.ready)))));
    const answered = effects.some((x) => x.x === 'send' && (x.msg.t === 'go' || (x.msg.t === 'no' && x.to === ev.cid)));
    must(answered === open, open ? '방장이 누른 출발이 답 없이 버려졌다' : '대기실이 아닌데 출발을 받았다');
  }

  /** 휴면 내성: 저장소와 소켓 첨부만으로 되살린 방도 똑같이 움직인다. */
  private checkRevived(got: Stepped, again: Stepped): void {
    const { room, back } = this;
    const { core, conns } = got.room;
    // 바뀌지 않은 쪽은 되살린 방에서도 같은 객체라, 견줄 것도 다시 되살릴 것도 없다
    const kept = { core: core === room.core, conns: conns === room.conns };
    must(kept.core ? again.room.core === back.core : same(again.room.core, core), '되살린 방의 core가 다르다');
    must(kept.conns ? again.room.conns === back.conns : same(again.room.conns, conns), '되살린 방의 conns가 다르다');
    must(same(again.effects, got.effects), '되살린 방이 다른 일을 한다');
    seal(got.room);
    this.back = { core: kept.core ? back.core : revive(core), conns: kept.conns ? back.conns : revive(conns) };
  }

  /** 소켓과 알람에 한 일을 옮긴다. */
  private deliver(ev: RoomEvent, old: Room, effects: Effect[]): void {
    const { room } = this;
    if (ev.e === 'wake') this.alarm = null;
    const closed: string[] = [];
    for (const x of effects) {
      switch (x.x) {
        case 'send':
          must(x.to === 'all' ? room.conns.length > 0 : hasConn(room, x.to), `없거나 닫은 소켓에 보냈다: ${x.to}`);
          this.receive(x.to, x.msg, ev);
          break;
        case 'close':
          must(!closed.includes(x.cid) && (hasConn(old, x.cid) || ('cid' in ev && ev.cid === x.cid)), `모르는 소켓을 닫았다: ${x.cid}`);
          must(!hasConn(room, x.cid), '닫은 소켓이 방에 남았다');
          closed.push(x.cid);
          this.tally.seen.add(`close ${x.code}`);
          break;
        case 'wake':
          must(x.at === null || Number.isInteger(x.at), '알람은 정수 ms로만 맞춘다');
          this.alarm = x.at;
          break;
      }
    }
    const cut = old.conns.filter((c) => !hasConn(room, c.cid)).map((c) => c.cid);
    must(cut.every((cid) => closed.includes(cid) || (ev.e === 'drop' && ev.cid === cid)), '닫지 않고 방에서만 뺀 소켓이 있다');
    this.bury([...new Set([...cut, ...closed])]);
    if (ev.e !== 'join' && ev.e !== 'resume') return;
    const [code] = effects.flatMap((x) => (x.x === 'close' && x.cid === ev.cid ? [x.code] : []));
    must((code === CLOSE.replaced) === this.isLate(ev, old), code === CLOSE.replaced ? '자리를 쥔 창이나 처음 온 창을 막았다' : '옛 창이 새 창의 자리를 가져갔다');
    must(ev.e === 'join' || code === undefined || code === CLOSE.auth, '틀린 토큰의 까닭이 auth가 아니다');
    if (ev.e === 'join' && code === CLOSE.replaced && old.conns.some((c) => c.id === ev.id)) this.tally.seen.add('옛 창을 막음');
    const greeted = effects.filter((x) => x.x === 'send' && x.msg.t === 'welcome').length;
    must(hasConn(room, ev.cid) ? greeted === 1 : greeted === 0 && closed.includes(ev.cid), '들어온 소켓이 welcome도 닫힘도 받지 못했다');
  }

  /** 다른 창에 자리를 내준 옛 창이 새 입장권으로 돌아왔나. */
  private isLate(ev: RoomEvent, old: Room): boolean {
    return ev.e === 'join' && ev.again && old.core.seats.some((s) => s.id === ev.id) && this.people.find((p) => p.id === ev.id)!.win !== ev.win;
  }

  private receive(to: string, msg: ServerMsg, ev: RoomEvent): void {
    checkOpen(msg);
    this.tally.seen.add(msg.t === 'no' ? `no ${msg.why}` : msg.t === 'notice' ? `notice ${msg.what}` : msg.t);
    if (msg.t === 'welcome') {
      must((ev.e === 'join' || ev.e === 'resume') && ev.cid === to && msg.resume === ev.resume.token, '토큰이 다른 사람에게 갔다');
    }
    if (msg.t === 'notice' && msg.what === 'kicked') this.kicked.add(msg.id);
    if (msg.t !== 'welcome' && msg.t !== 'room') return;
    for (const { cid } of this.room.conns) if (to === 'all' || to === cid) this.screens.set(cid, msg.room);
  }

  /** 소켓이 사라진 줄 모르는 자리가 있나(다음 메시지나 알람에서 알아챈다). */
  get unaware(): boolean {
    return this.room.core.seats.some((s) => s.lostAt === null && !this.room.conns.some((c) => c.id === s.id));
  }

  private checkAlarm(ev: RoomEvent, unaware: boolean): void {
    const { room, now, alarm } = this;
    if (room.core.joins === 0) return must(alarm === null, '아직 없는 방을 깨운다');
    must(alarm !== null, '깨울 시각이 없는 방이다');
    if (!unaware) must(Math.max(alarm, now) === nextWake(room, now), '맞춰 둔 알람이 깨울 시각과 다르다');
    // 깨울 시각을 셈하는 함수가 틀려도 걸리게, 끊긴 자리는 따로 본다
    must(room.core.seats.every((s) => alarm <= Math.max(now, expiresAt(room.core, s) ?? Infinity)), '끊긴 자리를 제때 치우지 않는다');
    if (ev.e !== 'wake') return;
    must(alarm > now, '깨어나서 할 일을 남겼다(알람이 끝없이 되풀이된다)');
  }

  /** 모두의 화면이 지금 방과 같다. */
  private checkScreens(): void {
    const view = viewOf(this.room);
    // 같은 묶음을 받은 화면은 한 번만 견준다
    for (const seen of new Set(this.room.conns.map((c) => this.screens.get(c.cid)))) must(same(seen, view), '바뀐 방을 받지 못한 화면이 있다');
  }

  private checkEnd(old: Room, effects: Effect[]): void {
    const { now, room } = this;
    must(room.core === old.core && room.conns.length === 0, '끝난 방에 저장할 것이 남았다');
    must(effects.every((x) => x.x === 'end' || (x.x === 'close' && (x.code === CLOSE.idle || x.code === CLOSE.expired))) && effects.at(-1)!.x === 'end', '방을 지우면서 다른 일을 했다');
    // 1분에 한 번만 적으므로(IDLE_STEP_MS) 그만큼 이를 수 있다
    const saidIdle = effects.some((x) => x.x === 'close' && x.code === CLOSE.idle), saidOld = effects.some((x) => x.x === 'close' && x.code === CLOSE.expired);
    must(!saidIdle || now >= this.actedAt + IDLE_MS - MIN, '방금까지 쓰던 방을 오래 쉬었다고 한다');
    must(!saidOld || now >= old.core.createdAt + LIFE_MS, '6시간이 되기 전에 다 됐다고 한다');
    must(old.core.phase === 'lobby' || old.conns.length === 0 || now >= old.core.createdAt + LIFE_MS, '달리는 방을 닫았다');
    must(now >= Math.min(this.actedAt + EMPTY_MS, old.core.createdAt + LIFE_MS), '쓰고 있는 방을 닫았다');
  }

  /** 사람들이 기억할 것과 세는 것. */
  private remember(ev: RoomEvent, old: Room): void {
    const { core } = this.room, { tally } = this;
    if ((ev.e === 'join' || ev.e === 'resume') && hasConn(this.room, ev.cid)) {
      const id = this.room.conns.find((c) => c.cid === ev.cid)!.id;
      const p = this.people.find((v) => v.id === id)!;
      must(!this.kicked.has(id), '내보낸 사람이 다시 들어왔다');
      if (ev.e === 'join') {
        must(ev.iat > p.iat, '이미 쓴 입장권으로 들어왔다');
        p.iat = ev.iat;
        if (ev.win !== p.win) p.old = p.win;
        p.win = ev.win;
      } else must(ev.hash === p.hash, '틀린 토큰으로 들어왔다');
      p.used = p.hash;
      p.hash = ev.resume.hash;
      this.actedAt = this.now;
    } else if ((ev.e === 'start' || (ev.e === 'msg' && !QUIET.has(ev.msg.t))) && hasConn(old, ev.cid)) this.actedAt = this.now;
    if (ev.e === 'resume' && !hasConn(this.room, ev.cid)) {
      must(!this.people.some((p) => p.hash === ev.hash && old.core.seats.some((s) => s.id === p.id)), '맞는 토큰을 거절했다');
    }
    if (this.room.conns.length === 0 && old.conns.length > 0) this.actedAt = this.now; // 빈 방 10분은 이때부터다
    if (core.raceNo > old.core.raceNo) {
      const ids = core.race!.runners.map((r) => r.id);
      must(ids.length >= 2 && ids.every((id) => old.conns.some((c) => c.id === id && (c.ready || id === core.hostId))), '달릴 수 없는 사람이 출발했다');
      tally.started++;
    }
    if (old.core.phase === 'race' && core.phase === 'results' && core.results!.some((r) => r.ms !== null)) {
      tally.finished++;
      if (core.raceNo >= 2) tally.again++;
    }
  }
}

type Stepped = ReturnType<typeof step>;

// ── 무작위 사건 ──

const talk = (cid: string, msg: RoomMsg): RoomEvent => ({ e: 'msg', cid, msg });
const pickOf = <T>(w: World, list: readonly T[]): T | undefined => (list.length > 0 ? w.rng.pick(list) : undefined);
const anyone = (w: World): Conn | undefined => pickOf(w, w.room.conns);
const host = (w: World): Conn | undefined => w.room.conns.find((c) => c.id === w.room.core.hostId);
/** 방장의 일은 대개 방장이, 가끔 손님이 해 본다. */
const boss = (w: World): Conn | undefined => (w.rng.chance(0.9) ? host(w) : anyone(w));
/** 대개 달리는 사람. */
const racer = (w: World): Conn | undefined =>
  (w.rng.chance(0.9) ? pickOf(w, w.room.conns.filter((c) => w.room.core.race?.runners.some((r) => r.id === c.id && running(r)))) : anyone(w));

const newResume = (w: World): Resume => { const n = w.next(); return { token: `${TOKEN}${n}`, hash: `${HASH}${n}` }; };
const carOf = ({ rng }: World): CarPick => ({ carId: rng.pick(['car-a', 'car-b', 'car-c']), paint: rng.pick([null, 0x2366c4, 0, -0]), carClass: rng.pick(['S', 'A', 'A', 'B', 'B', 'B']) });
const buildOf = ({ rng }: World): string => (rng.chance(0.96) ? '3.1' : '3.0');

const byTicket = (w: World, p: Person, iat: number): RoomEvent => ({
  e: 'join', cid: `s${w.next()}`, id: p.id, nick: `p${p.id}`, iat, build: buildOf(w),
  create: w.rng.chance(w.room.core.joins === 0 ? 0.95 : 0.1), car: carOf(w), resume: newResume(w), ...windowOf(w, p),
});
/** 어느 창으로 오나: 새 창 · 자리를 쥔 창(환영을 놓쳤거나 자리가 치워졌다) · 그 창에 자리를 내준 옛 창. */
function windowOf(w: World, { win, old }: Person): { win: string; again: boolean } {
  const known = w.rng.pick([win, win, old, null, null]);
  return { win: known ?? `win${w.next()}`, again: known !== null };
}
const byToken = (w: World, hash: string): RoomEvent => ({ e: 'resume', cid: `s${w.next()}`, hash, build: buildOf(w), resume: newResume(w) });
const comeBack = (w: World, p: Person): RoomEvent => (p.hash !== null && w.rng.chance(0.6) ? byToken(w, p.hash) : byTicket(w, p, w.now - w.rng.int(0, 900)));

/** 방 밖의 사람이 들어온다(처음이든 끊겼다가 돌아오든). 모이려던 수가 찼으면 드물게만. */
function enter(w: World): RoomEvent | undefined {
  const p = pickOf(w, w.people.filter((v) => !w.room.conns.some((c) => c.id === v.id)));
  return p && (w.room.conns.length < w.size || w.rng.chance(0.15)) ? comeBack(w, p) : undefined;
}

/** 이미 이어진 사람이 새 창을 연다. */
function openAgain(w: World): RoomEvent | undefined {
  const c = anyone(w);
  return c && comeBack(w, w.people.find((p) => p.id === c.id)!);
}

/** 이미 쓴 입장권(수명이 남은 것만 — 지난 것은 서명 확인이 막는다)이나 틀린 토큰으로 두드린다. */
function sneak(w: World): RoomEvent | undefined {
  const p = w.rng.pick(w.people);
  if (w.rng.chance(0.4)) return byToken(w, p.used ?? `${HASH}none`);
  return w.now - p.iat < 60 * SEC ? byTicket(w, p, p.iat - w.rng.int(0, 1) * 500) : undefined;
}

function ready(w: World): RoomEvent | undefined {
  const c = w.rng.chance(0.9) ? pickOf(w, w.room.conns.filter((v) => !v.ready && v.id !== w.room.core.hostId)) : anyone(w);
  return c && talk(c.cid, { t: 'ready', on: !c.ready });
}

function start(w: World): RoomEvent | undefined {
  const c = boss(w), { rng, room: { conns, core } } = w;
  if (!c) return undefined;
  const waiting = conns.filter((v) => !v.ready && v.id !== core.hostId).map((v) => v.id);
  if (conns.length - waiting.length < 2 && rng.chance(0.9)) return undefined; // 혼자면 단추가 잠겨 있다
  const without = rng.chance(0.9) ? waiting : w.people.filter(() => rng.chance(0.3)).map((p) => p.id).slice(0, ROOM_MAX);
  return { e: 'start', cid: c.cid, without, seed: rng.int(0, 0xffffffff), barred: rng.chance(0.03) };
}

function lap(w: World): RoomEvent | undefined {
  const c = racer(w), { rng } = w;
  const laps = Math.min((w.room.core.race?.runners.find((r) => r.id === c?.id)?.laps ?? 0) + 1, 5);
  const msg: RoomMsg = rng.chance(0.85)
    ? { t: 'lap', laps, distance: laps * 1500 + rng.range(-3, 3) }
    : { t: 'lap', laps: rng.int(1, 5), distance: rng.pick([-1000, -0, 0.5, 100_000]) };
  return c && talk(c.cid, msg);
}

function finish(w: World): RoomEvent | undefined {
  const c = racer(w), { rng, room: { core } } = w;
  const at = w.now - (core.race?.goAt ?? w.now);
  const rival = core.race?.runners.find((r) => r.ms !== null)?.ms ?? at;
  // 보통은 조금 늦게 닿은 제 기록이고, 가끔 앞사람과 비기거나 시계가 크게 틀렸다
  const said = rng.chance(0.75) ? at - rng.range(0, 1500) : rng.chance(0.5) ? rival + rng.range(-0.7, 0.7) : at + rng.range(-90, 60) * SEC;
  const ms = Math.min(Math.max(said, 0.25), 60 * MIN);
  return c && talk(c.cid, { t: 'finish', ms, bestLapMs: rng.chance(0.8) ? ms / core.config.laps : ms + 1 });
}

function kick(w: World): RoomEvent | undefined {
  const c = boss(w);
  return c && talk(c.cid, { t: 'kick', id: w.rng.pick(w.people).id });
}

const say = (make: (w: World) => RoomMsg, who: (w: World) => Conn | undefined = anyone) => (w: World): RoomEvent | undefined => {
  const c = who(w);
  return c && talk(c.cid, make(w));
};
const AWAYS: readonly Away[] = ['garage', 'loading', null, null];
const configOf = ({ rng }: World): RoomConfig =>
  ({ ...CONFIG, trackId: rng.pick(['coast', 'city']), laps: rng.pick([1, 2, 2, 3, 5]), classes: rng.pick([null, null, ['A', 'B'], ['B']]) });

/** 할 일과 그 무게(대기실 · 레이스 · 결과). 사람이 모여 준비하고 달리는 일이 잦고, 훼방은 드물다. 할 사람이 없으면 다시 뽑는다. */
const ACTS: readonly { at: readonly [number, number, number]; make: (w: World) => RoomEvent | undefined }[] = [
  { at: [14, 2, 3], make: enter },
  { at: [12, 1, 2], make: ready },
  { at: [5, 0.2, 0.2], make: start },
  { at: [0.2, 8, 0.3], make: lap },
  { at: [0.2, 7, 0.5], make: finish },
  { at: [0.2, 1, 0.3], make: say(({ rng }) => ({ t: 'stop', distance: rng.pick([-3, -0, 900.5, 2100]) }), racer) },
  { at: [1, 0.5, 0.5], make: say((w) => ({ t: 'car', ...carOf(w) })) },
  { at: [1, 0.3, 0.5], make: say(({ rng }) => ({ t: 'away', what: rng.pick(AWAYS), ...(rng.chance(0.5) && { pct: rng.pick([-0, 40, 100]) }) })) },
  { at: [0.7, 0.3, 0.3], make: say(({ rng }) => ({ t: 'visible', on: rng.chance(0.6) })) },
  { at: [1, 0.5, 1], make: say(({ rng }) => ({ t: 'chat', text: rng.pick(['가자', '한 판 더?', '시발', 'gg']) })) },
  { at: [0.6, 0.1, 0.1], make: say((w) => ({ t: 'config', config: configOf(w) }), boss) },
  { at: [1.2, 0.1, 0.1], make: say(() => ({ t: 'ai', add: true }), boss) },
  { at: [0.5, 0.1, 0.1], make: say(({ rng }) => ({ t: 'ai', remove: rng.int(0, 7) }), boss) },
  { at: [0.3, 0.2, 0.2], make: kick },
  { at: [0.7, 0.7, 0.7], make: say(({ rng }) => ({ t: 'time', c: rng.int(0, 1e6) })) },
  { at: [0.4, 0.3, 0.3], make: say(() => ({ t: 'leave' })) },
  { at: [1, 0.8, 0.5], make: (w) => { const c = anyone(w); return c && { e: 'drop', cid: c.cid }; } },
  { at: [0.3, 0.2, 0.2], make: (w) => { const c = anyone(w); return c && { e: 'flood', cid: c.cid }; } },
  { at: [0.4, 0.3, 0.3], make: openAgain },
  { at: [0.4, 0.2, 0.2], make: sneak },
  // 이미 끝난 소켓의 뒤늦은 사건
  { at: [0.3, 0.2, 0.2], make: (w) => { const cid = pickOf(w, w.gone); return cid === undefined ? undefined : w.rng.pick<RoomEvent>([{ e: 'drop', cid }, { e: 'flood', cid }, talk(cid, { t: 'leave' }), talk(cid, { t: 'ready', on: true })]); } },
  // 때가 아닌데 울린 알람
  { at: [0.2, 0.2, 0.2], make: () => ({ e: 'wake' }) },
];
const PHASES = ['lobby', 'race', 'results'] as const;
const TOTALS = PHASES.map((_, p) => ACTS.reduce((sum, a) => sum + a.at[p]!, 0));

function act(w: World): RoomEvent {
  const p = PHASES.indexOf(w.room.core.phase);
  for (;;) {
    let left = w.rng.next() * TOTALS[p]!;
    const ev = ACTS.find((a) => (left -= a.at[p]!) < 0)?.make(w);
    if (ev) return ev;
  }
}

/** 다음 일까지의 시간: 대개 짧고, 가끔 30초 · 마감을 넘기고, 드물게 몇십 분이 지난다. 신호등 앞에서는 대개 GO까지 간다. */
function gap({ rng, room: { core }, now }: World): number {
  if (core.phase === 'race' && core.race && now <= core.race.goAt && rng.chance(0.5)) return core.race.goAt - now + rng.int(1, 9000);
  const roll = rng.next();
  if (roll < 0.8) return rng.int(0, 600);
  if (roll < 0.96) return rng.int(1, 12) * SEC;
  return roll < 0.993 ? rng.int(10_000, 50_000) : rng.int(1, 40) * MIN;
}

/** 시간을 민다. 그사이의 알람은 대개 제때 울리고, 가끔 늦거나(밀고 나서 다음에) 두 번 울린다. */
function pass(w: World, ms: number): void {
  const to = w.now + ms;
  while (!w.over && w.alarm !== null && w.alarm <= to && w.rng.chance(0.85)) {
    w.now = Math.max(w.now, w.alarm);
    w.fire({ e: 'wake' });
    if (!w.over && w.rng.chance(0.05)) w.fire({ e: 'wake' });
  }
  w.now = Math.max(w.now, to);
}

/**
 * 사건이 끊긴 방은 알람만으로 끝난다: 길어야 달리던 판의 상한 · 마감 · 결과를 지나 유휴 30분이고,
 * 모두 끊긴 방이면 판이 15초 뒤에 끝나 빈 방 10분이다.
 */
function drain(w: World): void {
  if (w.rng.chance(0.5)) for (const { cid } of w.room.conns) w.fire({ e: 'drop', cid });
  const empty = w.room.conns.length === 0 && !w.unaware;
  const by = w.now + (empty ? EMPTY_MS + GONE_MS : raceCapMs(5) + MIN + IDLE_MS);
  for (let i = 0; !w.over; i++) {
    must(w.alarm !== null && i < 40, '알람만으로 끝나지 않는 방이다');
    w.now = Math.max(w.now, w.alarm);
    must(w.now <= by, '정해진 시간 안에 끝나지 않는 방이다');
    w.fire({ e: 'wake' });
  }
}

function play(seed: number, tally: Tally): void {
  const w = new World(seed, tally);
  try {
    while (w.events < EVENTS) {
      pass(w, gap(w));
      if (w.over) w.open();
      const { conns } = w.room;
      if (conns.length > 0 && w.rng.chance(0.015)) w.vanish(conns.filter(() => w.rng.chance(0.5)).map((c) => c.cid));
      w.fire(act(w));
      if (w.over) w.open();
    }
    if (w.room.core.joins > 0) drain(w);
  } catch (e) {
    const log = w.log.map(({ at, ev }) => `  +${((at - T0) / SEC).toFixed(3)}초 ${typeof ev === 'string' ? ev : JSON.stringify(ev)}`);
    throw new Error(`시드 ${seed}, 사건 ${w.events}: ${(e as Error).message}\n${log.join('\n')}\n방: ${JSON.stringify(w.room)}`, { cause: e });
  }
}

/** `ROOM_FUZZ`(시드 하나나 `처음-끝`). 잘못 적으면 한 판도 돌지 않고 통과해 버리므로 여기서 던진다. */
function seedsOf(text: string): [from: number, to: number] {
  const [, a, b = a] = /^(\d+)(?:-(\d+))?$/.exec(text) ?? [];
  const from = Number(a), to = Number(b);
  must(from >= 1 && from <= to && Number.isSafeInteger(to), `ROOM_FUZZ는 시드 하나나 <처음>-<끝>으로 적는다(1부터): "${text}"`);
  return [from, to];
}

describe('무작위 순서', () => {
  it('시드를 잘못 적으면 한 판도 안 돌고 통과하는 대신 실패한다', () => {
    expect(seedsOf('7')).toEqual([7, 7]);
    expect(seedsOf('1-5000')).toEqual([1, 5000]);
    for (const bad of ['', 'abc', '5000-1', '1–5000', '0-5', '-3', '1-', '1.5', '1-2-3', '9'.repeat(20)]) expect(() => seedsOf(bad), bad).toThrow('ROOM_FUZZ');
  });

  it(`시드 ${SEEDS}개 × 사건 ${EVENTS}개`, () => {
    const tally: Tally = { started: 0, finished: 0, again: 0, seen: new Set() };
    const [from, to] = seedsOf(process.env.ROOM_FUZZ ?? `1-${SEEDS}`);
    for (let seed = from; seed <= to; seed++) play(seed, tally);
    if (process.env.ROOM_FUZZ !== undefined) return;
    // 아무것도 안 하는 무작위 시험이 되지 않게(지금은 1,700 · 1,600 · 1,300판쯤이다)
    expect(tally.started).toBeGreaterThan(1000);
    expect(tally.finished).toBeGreaterThan(900);
    expect(tally.again).toBeGreaterThan(700);
    expect([...tally.seen].sort()).toEqual(EVERYTHING);
  }, process.env.ROOM_FUZZ === undefined ? 30_000 : 600_000); // 혼자 돌면 2초쯤이지만, 전체 시험과 같이 돌거나 CI면 몇 배 걸린다(시드 5,000개는 1분쯤)
});
