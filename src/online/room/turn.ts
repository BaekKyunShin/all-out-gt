import type { ServerMsg } from './protocol';
import { pickHost, seatOf } from './state';
import type { Conn, Effect, Room, Runner, Seat } from './state';

/**
 * 방 규칙의 작업대: 사건 하나를 다루는 동안 모아 두는 것과, 그것을 고치는 도구. 규칙 파일(step.ts · race.ts)이 같이 쓴다.
 * 가져오는 길은 step → race → turn → state 한 방향이다(여기서 규칙 파일을 가져오지 않는다).
 */

/** core · conns는 고치지 않고 새 것으로 바꿔 끼운다. 바뀐 것이 없으면 같은 객체로 둔다(부르는 쪽이 !==로 저장할지 정한다). */
export interface Turn extends Room {
  readonly now: number;
  closes: Effect[];
  /** 바뀐 방을 알린 다음에 보낼 것(알림 · 채팅 · 답). */
  says: Effect[];
  /** 방금 들어온 소켓: 바뀐 방 대신 welcome을 받는다. */
  greet: { cid: string; id: number; token: string } | null;
}

/** 메시지를 보낸 사람(이어진 소켓과 그 자리 — 사건이 시작될 때의 값). */
export interface Who { conn: Conn; seat: Seat }

export function whoOf(t: Turn, cid: string): Who | undefined {
  const conn = t.conns.find((c) => c.cid === cid);
  const seat = conn && seatOf(t.core, conn.id);
  return seat && { conn, seat };
}

/**
 * 유휴 시각을 적는 간격. 메시지마다 적으면 채팅 한 줄이 저장 한 번이 된다. 1분에 한 번이면 저장과 알람 두 줄이라
 * 하루 내내(깨어 있을 수 있는 28.9시간) 떠들어도 약 3,500줄 — 무료 한도 10만 줄의 4%다. 대신 유휴 30분이 1분까지 이르게 찰 수 있다.
 */
const IDLE_STEP_MS = 60_000;

/** 바뀐 칸이 있을 때만 새 객체(같은 값으로 고치면 그대로 — 저장도 알림도 없게). */
export function patch<T extends object>(old: T, change: Partial<T>): T {
  return (Object.keys(change) as (keyof T)[]).some((k) => !Object.is(old[k], change[k])) ? { ...old, ...change } : old;
}

/** 고른 것의 칸만 고친 목록(바뀐 것이 없으면 그대로). */
function edit<T extends object>(list: T[], which: (v: T) => boolean, change: Partial<T>): T[] {
  const next = list.map((v) => (which(v) ? patch(v, change) : v));
  return next.every((v, i) => v === list[i]) ? list : next;
}

/** 자리를 고친다. 객체가 아니라 번호로 찾는다 — 한 사건에 여러 번 고쳐도 옛 참조로 헛고치지 않게. */
export function setSeat(t: Turn, id: number, change: Partial<Seat>): void {
  t.core = patch(t.core, { seats: edit(t.core.seats, (s) => s.id === id, change) });
}

/** 달리는 판의 사람을 고친다(그 판에 없으면 그대로). */
export function setRunner(t: Turn, id: number, change: Partial<Runner>): void {
  const { race } = t.core;
  if (race) t.core = patch(t.core, { race: patch(race, { runners: edit(race.runners, (r) => r.id === id, change) }) });
}

export function setConn(t: Turn, cid: string, change: Partial<Conn>): void {
  t.conns = edit(t.conns, (c) => c.cid === cid, change);
}

/** 모두의 준비를 푼다. */
export function unreadyAll(t: Turn): void {
  t.conns = edit(t.conns, () => true, { ready: false });
}

/** 대기실에서 누가 무언가 했다(유휴를 다시 센다). */
export function touch(t: Turn): void {
  if (t.core.phase === 'lobby' && t.now - t.core.idleSince >= IDLE_STEP_MS) t.core = { ...t.core, idleSince: t.now };
}

/** 레이스 설정 · AI · 출발은 방장이 대기실에서만 한다(달리는 판은 방 설정으로 짓는다 — RaceView). 출발만은 결과 단계에서도 될 때가 있다(race.ts onStart). */
export const canSetUp = ({ core }: Turn, { seat }: Who): boolean => seat.id === core.hostId && core.phase === 'lobby';

/** 바뀐 방을 알린 다음에 보낸다('all' = 사건이 끝났을 때 이어진 모두). */
export const say = (t: Turn, to: 'all' | string, msg: ServerMsg): void => void t.says.push({ x: 'send', to, msg });
/** 소켓을 닫는다. conns에서 빼는 것은 부르는 쪽이 한다. */
export const shut = (t: Turn, cid: string, code: number): void => void t.closes.push({ x: 'close', cid, code });

/**
 * 방장 자리를 정한다(누가 방장이어야 하는지는 pickHost). 대기실에서만 바뀐다 — 레이스 · 결과는 방이 스스로 넘기므로 방장이 필요 없다.
 * 사건마다 부른다(step.ts의 catchUp).
 */
export function settleHost(t: Turn): void {
  if (t.core.phase !== 'lobby') return;
  const hostId = pickHost(t);
  if (hostId === t.core.hostId) return;
  t.core = { ...t.core, hostId };
  setConn(t, t.conns.find((c) => c.id === hostId)!.cid, { ready: false });
  say(t, 'all', { t: 'notice', what: 'host', id: hostId, nick: seatOf(t.core, hostId)!.nick });
}
