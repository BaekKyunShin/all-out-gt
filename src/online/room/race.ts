import { canDrive } from './protocol';
import type { ResultRow, ServerMsg } from './protocol';
import { gridOrder, LIFE_MS, phaseEnd, raceView, RESULTS_MS, seatOf } from './state';
import type { Conn, Race, RoomEvent, RoomMsg, Runner } from './state';
import { canSetUp, patch, say, setRunner, setSeat, unreadyAll } from './turn';
import type { Turn, Who } from './turn';

/** 달리는 판의 규칙(설계 2-3 · 2-5 · 3-4): 출발 → 달리는 중 → 결승 → 결과 → 다시 대기실. */

/** 출발을 누르고 GO까지. 그동안 카메라가 내 차 뒤로 돌아 들어가고 신호등이 켜진다. */
const GO_MS = 7000;
/** 자세를 초당 몇 묶음 보내나. 받는 요청이 사람 수만큼 늘어 5명부터는 반으로 줄인다(설계 4-4). */
const poseHz = (runners: number): number => (runners <= 4 ? 10 : 5);
/** 1등이 들어온 뒤 나머지에게 주는 시간(1등 기록부터). */
const GRACE_MS = 30_000;
/** 1등의 보고가 늦게 닿아도(끊겼다 이은 1등) 달리던 사람들이 바로 끝나지 않게, 닿은 때부터 이만큼은 준다. */
const GRACE_MIN_MS = 10_000;
/** 결승 기록이 보고가 온 시각보다 이만큼까지는 뒤여도 그대로 믿는다(시계 차이). */
const AFTER_MS = 2000;

/** 이 안의 차이는 같은 기록이다(달리는 화면의 순위도 이 값을 쓴다). */
export const TIE_MS = 0.5;

type Msg<T extends RoomMsg['t']> = Extract<RoomMsg, { t: T }>;
type Start = Extract<RoomEvent, { e: 'start' }>;
type No = Extract<ServerMsg, { t: 'no' }>['why'];

// ── 출발 ──

/** 방장과, 이어져 있고 준비한 손님이 달린다. 명단 · 차 · AI를 이 순간의 값으로 굳힌다. */
export function onStart(t: Turn, who: Who, ev: Start): void {
  const going = t.conns.filter((c) => c.ready || c.id === who.seat.id);
  if (!canSetUp(t, who) && !allBack(t, who, going)) return;
  const why = startRefusal(t, going, ev);
  if (why !== null) return say(t, who.conn.cid, { t: 'no', why });
  const { core } = t;
  const runners = gridOrder(core).filter((id) => going.some((c) => c.id === id)).map((id): Runner => {
    const { nick, carId, paint } = seatOf(core, id)!;
    return { id, nick, carId, paint, laps: 0, ms: null, bestLapMs: null, out: false, distance: 0 };
  });
  // 방장 차는 제한에 걸리지 않는 등급이다(걸렸으면 위에서 거절했다)
  const race: Race = {
    goAt: t.now + GO_MS, seed: ev.seed, poseHz: poseHz(runners.length), runners,
    ai: core.ai, aiClass: who.seat.carClass, deadlineMs: null,
  };
  t.core = { ...core, phase: 'race', raceNo: core.raceNo + 1, race, results: null, resultsUntil: null };
  // 이제부터 누르는 준비는 다음 판의 「미리 준비」다
  unreadyAll(t);
  say(t, 'all', { t: 'go', race: raceView(race), now: t.now });
}

/**
 * 결과를 보이는 동안에도 바로 출발할 수 있나: 앉은 사람이 모두 달린다. 준비는 대기실에서만 누르므로 결과표를 보는 사람이 없다(끊긴 사람은 돌아와 볼 수 있다).
 * 수명이 다한 방은 대기실로 돌아가는 순간 닫으므로 새 판을 열지 않는다.
 */
const allBack = ({ core, now }: Turn, { seat }: Who, going: Conn[]): boolean =>
  core.phase === 'results' && seat.id === core.hostId && going.length === core.seats.length && now < core.createdAt + LIFE_MS;

/** 출발할 수 없는 까닭. 방장이 바로 풀 수 있는 것부터 본다. */
function startRefusal({ core, conns }: Turn, going: Conn[], { without, barred }: Start): No | null {
  // 방장이 본 적 없는 사람을 빼고 출발하지 않게, 그사이 누가 들어오거나 준비를 풀었으면 다시 묻는다
  const waiting = conns.filter((c) => !going.includes(c));
  if (without.length !== waiting.length || !waiting.every((c) => without.includes(c.id))) return 'unready';
  if (going.length < 2) return 'alone';
  if (going.some((c) => !canDrive(core.config.classes, seatOf(core, c.id)!.carClass))) return 'class';
  if (new Set(going.map((c) => c.build)).size > 1) return 'build';
  return barred ? 'budget' : null;
}

// ── 달리는 중 ──

/** 아직 달리는 사람과 그 판(결승했거나 멈췄거나 판이 끝났으면 undefined). */
function racing({ core }: Turn, id: number): { race: Race; r: Runner } | undefined {
  const { phase, race } = core;
  const r = race?.runners.find((v) => v.id === id && v.ms === null && !v.out);
  return phase === 'race' && race && r ? { race, r } : undefined;
}

/** 랩을 마쳤다. 랩 수가 늘 때만 적는다 — 거리만 조금씩 늘려 보내면 메시지마다 저장이 되어 하루 한도를 태운다. */
export function onLap(t: Turn, { seat }: Who, msg: Msg<'lap'>): void {
  const on = racing(t, seat.id);
  const laps = Math.min(msg.laps, t.core.config.laps);
  if (!on || t.now <= on.race.goAt || laps <= on.r.laps) return;
  setRunner(t, seat.id, { laps, distance: Math.max(on.r.distance, msg.distance) });
}

/** 마감 · 포기 · 너무 밀림 · 새로 고침. 새로 연 창은 달린 거리를 모른다 — 이미 아는 거리보다 줄이지 않는다. */
export function onStop(t: Turn, { seat }: Who, msg: Msg<'stop'>): void {
  const on = racing(t, seat.id);
  if (on) setRunner(t, seat.id, { out: true, distance: Math.max(on.r.distance, msg.distance) });
}

/** 방을 나간 사람은 「완주 못 함」이다(이미 결승했으면 그 기록 그대로). */
export function stopRunner(t: Turn, id: number): void {
  if (racing(t, id)) setRunner(t, id, { out: true });
}

/** 결승. 첫 결승이 마감을 정하고, 그 뒤로는 더 빠른 기록이 늦게 와도 마감은 그대로다(이미 모두의 화면에서 줄고 있다). */
export function onFinish(t: Turn, { seat }: Who, msg: Msg<'finish'>): void {
  const on = racing(t, seat.id);
  if (!on || t.now <= on.race.goAt) return;
  const { race, r } = on;
  const { laps } = t.core.config;
  const at = t.now - race.goAt;
  const ms = recordOf(msg.ms, at);
  const deadlineMs = race.deadlineMs ?? Math.max(ms + GRACE_MS, at + GRACE_MIN_MS);
  if (ms > deadlineMs) return setRunner(t, r.id, { laps, out: true });
  t.core = patch(t.core, { race: patch(race, { deadlineMs }) });
  setRunner(t, r.id, { laps, ms, bestLapMs: Math.min(msg.bestLapMs, ms) });
  say(t, 'all', { t: 'finish', id: r.id, ms, deadlineMs });
}

/**
 * 결승 기록은 각자의 PC가 잰 것을 믿되, 아직 오지 않은 시각이면 보고가 온 시각(at)을 쓴다(설계 3-4).
 * 늦은 보고는 얼마나 늦었는지 보지 않는다: 결승선 앞에서 망이 멎으면 그만큼 늦게 닿고, 너무 늦은 것은 판이 닫혀 받지 않는다.
 */
const recordOf = (ms: number, at: number): number => (ms > at + AFTER_MS ? at : ms);

// ── 끝 ──

/** 지금 단계가 스스로 끝날 시각이 됐나. */
const due = ({ core, now }: Turn): boolean => now >= (phaseEnd(core) ?? Infinity);

/** 끝날 때가 된 판을 닫는다. */
export function endRace(t: Turn): void {
  if (t.core.phase === 'race' && t.core.race && due(t)) closeRace(t, t.core.race);
}

/** 결과를 보일 만큼 보였으면 대기실로 돌아간다. */
export function endResults(t: Turn): void {
  if (t.core.phase !== 'results' || !due(t)) return;
  // 빈 방이면 idleSince는 비게 된 시각이다 — 새로 적으면 빈 방 10분이 늘어난다
  const idleSince = t.conns.length > 0 ? t.now : t.core.idleSince;
  t.core = { ...t.core, phase: 'lobby', race: null, results: null, resultsUntil: null, idleSince };
}

/**
 * 판을 닫고 결과를 보인다. 알람이 늦어도 볼 사람이 있으면 지금부터 8초다(결과를 못 보고 대기실로 넘어가지 않게). 볼 사람이 없으면 바로 넘긴다.
 * 판은 결과 단계에도 남긴다 — 이때 들어오거나 다시 이은 화면도 누가 어떤 차로 달렸는지 알고, 대기실에만 없다는 규칙이 단순하다.
 */
function closeRace(t: Turn, race: Race): void {
  const results = rank(race.runners, t.core.config.laps);
  for (const { id, rank, ms } of results) {
    const seat = seatOf(t.core, id);
    if (seat && rank === 1 && ms !== null) setSeat(t, id, { wins: seat.wins + 1 });
  }
  const runners = race.runners.map((r) => (r.ms === null ? { ...r, out: true } : r));
  t.core = {
    ...t.core, phase: 'results', race: { ...race, runners }, results, lastOrder: results.map((r) => r.id),
    resultsUntil: t.now + (t.conns.length > 0 ? RESULTS_MS : 0),
  };
}

/** 결과표: 완주자는 기록 순, 그 아래 「완주 못 함」은 달린 거리 순(마감을 넘겨 들어온 사람은 코스를 다 돌았으니 맨 앞). */
function rank(runners: Runner[], laps: number): ResultRow[] {
  const whole = (r: Runner): number => Number(r.laps >= laps);
  const order = [
    ...runners.filter((r) => r.ms !== null).sort((a, b) => a.ms! - b.ms!),
    ...runners.filter((r) => r.ms === null).sort((a, b) => whole(b) - whole(a) || b.distance - a.distance),
  ];
  // 바로 앞사람이 아니라 그 순위의 첫 사람과 견준다 — 0.4ms씩 이어진 줄이 모두 같은 순위가 되지 않게
  let top = 0;
  return order.map(({ id, nick, carId, ms, bestLapMs }, i) => {
    const first = order[top]!.ms;
    if (first === null || ms === null || ms - first > TIE_MS) top = i;
    return { id, nick, carId, rank: top + 1, ms, bestLapMs };
  });
}
