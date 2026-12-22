import { expect } from 'vitest';
import type { RoomConfig, ServerMsg } from './protocol';
import { newRoom, nextWake, RESULTS_MS, viewOf } from './state';
import type { Conn, Effect, Race, Room, RoomCore, RoomEvent, RoomMsg, Seat } from './state';
import { step } from './step';

/** 친구 방 규칙의 시험 도구(시험에서만 가져온다): 손으로 지은 방 · 사건을 넣어 보는 시험대 · 보낸 것 읽기. */

export const CONFIG: RoomConfig = { trackId: 'coast', laps: 2, timeOfDay: 'sunset', weather: 'clear', classes: null };
export const T0 = 1_800_000_000_000;
export const SEC = 1000, MIN = 60 * SEC;

/** 자리에 앉은 사람 id(소켓은 `c<id>`). 들어온 순서도 자리도 번호 순. */
export const seat = (id: number, more: Partial<Seat> = {}): Seat =>
  ({ id, nick: `p${id}`, slot: id - 1, carId: 'car-a', paint: null, carClass: 'S', wins: 0, joined: id, lostAt: null, lastIat: 100, resumeHash: `hash-${id}`, win: `win-${id}`, floods: 0, ...more });
export const conn = (id: number, more: Partial<Conn> = {}): Conn =>
  ({ cid: `c${id}`, id, build: '3.1', ready: false, away: null, pct: null, visible: true, ...more });
/** 손으로 지은 방: 첫 사람이 방장이고 모두 이어져 있다. */
export function roomOf(ids: number[], core: Partial<RoomCore> = {}, conns: Conn[] = ids.map((id) => conn(id))): Room {
  const base = newRoom('482913', CONFIG, T0).core;
  return { core: { ...base, hostId: ids[0] ?? 1, joins: Math.max(1, ...ids), seats: ids.map((id) => seat(id)), ...core }, conns };
}
/** 달리는 판(출발 자리는 넘긴 차례). */
export const raceOf = (ids: number[], more: Partial<Race> = {}): Race => ({
  goAt: T0, seed: 9, poseHz: 10, ai: [], aiClass: 'S', deadlineMs: null,
  runners: ids.map((id) => ({ id, nick: `p${id}`, carId: 'car-a', paint: null, laps: 0, ms: null, bestLapMs: null, out: false, distance: 0 })), ...more,
});
export const racing = (ids: number[], runners: number[], core: Partial<RoomCore> = {}, conns?: Conn[]): Room =>
  roomOf(ids, { phase: 'race', raceNo: 1, race: raceOf(runners), ...core }, conns);

const revive = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
function freeze<T>(v: T): T {
  if (typeof v === 'object' && v !== null) { Object.freeze(v); Object.values(v).forEach(freeze); }
  return v;
}

/**
 * 방 하나에 사건을 차례로 넣어 보는 시험대. 사건마다 함께 본다: 입력을 바꾸지 않는다(얼려 둔다) ·
 * 결과가 JSON으로 왕복해도 같다 · 저장소에서 되살린 방으로 해도 효과까지 같다 · 이어진 소켓에만 보낸다 · room은 한 번만 ·
 * 맞춰 둔 알람이 늘 다음에 깨울 시각이다.
 */
export function bench(start: Room, at = T0) {
  let room = freeze(start), now = at, alarm = nextWake(start, at);
  const fire = (ev: RoomEvent): Effect[] => {
    const got = step(room, freeze(ev), now);
    expect(revive(got.room)).toStrictEqual(got.room);
    expect(step(revive(room), ev, now)).toStrictEqual(got);
    const open = got.room.conns.map((c) => c.cid);
    const sent = got.effects.filter((x) => x.x === 'send');
    for (const { to } of sent) expect(to === 'all' ? open.length > 0 : open.includes(to)).toBe(true);
    expect(sent.filter((x) => x.to === 'all' && x.msg.t === 'room').length).toBeLessThanOrEqual(1);
    if (ev.e === 'wake') alarm = null;
    for (const x of got.effects) if (x.x === 'wake') alarm = x.at;
    if (!got.effects.some((x) => x.x === 'end')) expect(alarm && Math.max(alarm, now)).toBe(nextWake(got.room, now));
    room = freeze(got.room);
    return got.effects;
  };
  return {
    fire,
    say: (id: number, msg: RoomMsg) => fire({ e: 'msg', cid: `c${id}`, msg }),
    drop: (id: number) => fire({ e: 'drop', cid: `c${id}` }),
    /** 방장이 아닌 사람의 출발도 넣어 볼 수 있게 누른 사람을 받는다. */
    start: (id: number, without: number[] = [], more: { seed?: number; barred?: boolean } = {}) =>
      fire({ e: 'start', cid: `c${id}`, without, seed: 77, barred: false, ...more }),
    flood: (id: number, cid = `c${id}`) => fire({ e: 'flood', cid }),
    wake: () => fire({ e: 'wake' }),
    /** 시각을 민다(그사이 알람은 울리지 않는다). */
    pass(ms: number) { now += ms; },
    get room() { return room; },
    get core() { return room.core; },
    get now() { return now; },
    view: () => viewOf(room),
    seat: (id: number) => viewOf(room).seats.find((s) => s.id === id),
  };
}

export const joinOf = (id: number, more: Partial<Extract<RoomEvent, { e: 'join' }>> = {}): RoomEvent => ({
  e: 'join', cid: `c${id}`, id, nick: `p${id}`, iat: 1000, build: '3.1', create: false,
  car: { carId: 'car-a', paint: null, carClass: 'S' }, win: `win-${id}`, again: false, resume: { token: `token-${id}`, hash: `hash-${id}` }, ...more,
});
export const closes = (fx: Effect[]) => fx.filter((x) => x.x === 'close').map((x) => [x.cid, x.code]);
export const sends = (fx: Effect[]) => fx.filter((x) => x.x === 'send').map((x) => [x.to, x.msg] as [string, ServerMsg]);
/** 보낸 것을 `받는 곳:종류`로(알림은 종류까지). */
export const heard = (fx: Effect[]) => sends(fx).map(([to, m]) => `${to}:${m.t}${m.t === 'notice' ? `-${m.what}-${m.id}` : ''}`);
export const wakes = (fx: Effect[]) => fx.filter((x) => x.x === 'wake').map((x) => x.at);

export const LEAVE: RoomMsg = { t: 'leave' };
/** 결과 단계의 방(T0부터 8초). */
export const showing = (ids: number[], core: Partial<RoomCore> = {}, conns?: Conn[]): Room =>
  roomOf(ids, { phase: 'results', raceNo: 1, race: raceOf(ids), results: [], resultsUntil: T0 + RESULTS_MS, ...core }, conns);
export const ON: RoomMsg = { t: 'ready', on: true };
export const CAR: Extract<RoomMsg, { t: 'car' }> = { t: 'car', carId: 'car-b', paint: 0x2366c4, carClass: 'A' };
export const setTo = (more: Partial<RoomConfig>): RoomMsg => ({ t: 'config', config: { ...CONFIG, ...more } });
/** 아무 일도 없어야 하는 메시지. */
export function ignored(b: ReturnType<typeof bench>, id: number, msg: RoomMsg): void {
  const { room } = b;
  expect(b.say(id, msg)).toStrictEqual([]);
  expect(b.room).toBe(room);
}
