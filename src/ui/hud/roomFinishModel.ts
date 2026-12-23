import { TIE_MS } from '../../online/room/race';
import type { RoomFinisher, RoomFinishState } from './types';

/**
 * 친구 방의 결승 순간(순수): 순위가 정해졌는지 · 앞뒤 사람과의 차이 · 종료 시계의 글자.
 * 기록은 사람마다 제 PC에서 재어 늦게 닿기도 한다. 나보다 빠른 기록이 아직 올 수 있거나, 끊긴 채 들어와 내 기록이 방에 닿지 않았으면
 * 순위를 말하지 않는다 — 1등이라고 했다가 물리지 않게.
 */

/** 이보다 빠른 차는 없다(m/s). 가장 빠른 차가 114m/s이고, 내리막 · 부스트 · 코스 안쪽으로 질러가는 몫을 더 잡았다. */
const FASTEST = 150;
/** 이만큼(ms) 소식이 없으면 누구를 기다리는지 쓴다. 그 전에는 곧 정해지므로 쓰지 않는다. */
const QUIET_MS = 2000;
/** 앞뒤 사람과의 차이는 이 안쪽일 때만 말한다(ms). 나머지는 결과표가 맡는다. */
const CLOSE_MS = 1000;
/** 이만큼 남으면 종료 시계가 노래진다(ms). */
const LATE_MS = 10_000;

/** 결승 순간에 크게 쓰는 것. place가 없으면 낱말만 쓴다. */
export interface FinishCard {
  word: 'FINISH' | 'TIME UP';
  place?: number | undefined;
  /** 사람 수. */
  total: number;
  ms?: number | undefined;
  /** 한 바퀴짜리 판에는 없다: 기록과 늘 같다. */
  bestLapMs?: number | undefined;
  /** 한 문장: 앞뒤 사람과의 차이 · 누구의 기록(내가 끊겼으면 연결)을 기다리는지 · 완주하지 못함. */
  line?: string | undefined;
}

export interface Placed {
  racer: RoomFinisher;
  ms: number;
  rank: number;
}

/** 결승한 사람들을 기록 순으로. 같은 기록은 같은 순위다(방의 결과표 race.ts와 같은 법: 그 순위의 첫 사람과 견준다). */
export function placed(racers: readonly RoomFinisher[]): Placed[] {
  const rows = racers.flatMap((racer): Placed[] => (racer.ms === null ? [] : [{ racer, ms: racer.ms, rank: 1 }])).sort((a, b) => a.ms - b.ms);
  let top = 0;
  rows.forEach((row, i) => {
    if (row.ms - rows[top]!.ms > TIE_MS) top = i;
    row.rank = top + 1;
  });
  return rows;
}

/** 들어오지 못한 채 끝난 사람인가. 판이 닫히면 남은 사람은 모두 그렇다. */
export const isOut = (s: RoomFinishState, r: RoomFinisher): boolean => r.ms === null && (r.state === 'out' || s.backMs !== undefined);

/** 그 기록(ms)보다 먼저 들어왔을 수 있는 사람들. 마지막 소식의 자리에서 그때까지 결승선에 닿을 수 없으면 뺀다. */
const rivals = (s: RoomFinishState, ms: number): RoomFinisher[] =>
  s.racers.filter((r) => r.ms === null && !isOut(s, r) && r.heardMs + ((r.leftM ?? 0) / FASTEST) * 1000 < ms);

/** 내 기록이 없던 것이 되면 그 기록의 순위도 바뀌나. 끊긴 채 들어왔는데 판이 먼저 닫히면 나는 완주하지 못한 사람이 된다. */
function hangsOnMine(s: RoomFinishState, ms: number): boolean {
  const mine = s.racers.find((r) => r.id === s.me)?.ms ?? Infinity;
  return !!s.offline && !s.received && mine <= ms;
}

/** 그 기록의 순위가 정해졌나(더 빠른 기록이 나올 수도, 앞의 내 기록이 사라질 수도 없나). */
export const settled = (s: RoomFinishState, ms: number): boolean => rivals(s, ms).length === 0 && !hangsOnMine(s, ms);

/** 정해진 내 순위. rows = 결승한 사람들(placed). */
export function placeOf(s: RoomFinishState, rows: readonly Placed[]): number | undefined {
  const mine = rows.find(({ racer }) => racer.id === s.me);
  return mine && settled(s, mine.ms) ? mine.rank : undefined;
}

/** 순위가 왜 아직인지: 내가 끊겼으면 내 연결을, 아니면 누구의 기록을 기다리는지. 곧 올 것이면 쓰지 않는다. */
export function waitingLine(s: RoomFinishState, ms: number): string | undefined {
  if (s.offline && !settled(s, ms)) return '다시 연결하는 중입니다.';
  const late = rivals(s, ms).filter((r) => r.state === 'lost' || s.nowMs - r.heardMs >= QUIET_MS);
  if (late.length === 0) return undefined;
  return `${late.length === 1 ? late[0]!.name : `${late.length}명`}의 기록을 기다리는 중`;
}

/** 두 기록의 차이(ms). 소수 계산의 끝자리 때문에 1ms 모자라게 버려지지 않게 한다. */
export const gapOf = (from: number, to: number): number => Math.floor(to - from + 1e-6);

/** 100분의 1초까지. 그보다 가까우면 1000분의 1초까지 쓴다(「0.00초」가 되지 않게). */
const seconds = (gap: number): string => (gap < 10 ? (Math.max(1, gap) / 1000).toFixed(3) : (Math.floor(gap / 10) / 100).toFixed(2));

/** 바로 앞사람과의 차이. 앞이 멀면(1위도) 바로 뒷사람과의 차이. */
function closeLine(rows: readonly Placed[], at: number): string | undefined {
  const mine = rows[at]!, ahead = rows[at - 1], behind = rows[at + 1];
  const tie = [ahead, behind].find((r) => r?.rank === mine.rank);
  if (tie) return `${tie.racer.name}도 같은 기록입니다.`;
  const lost = ahead && gapOf(ahead.ms, mine.ms), won = behind && gapOf(mine.ms, behind.ms);
  if (lost !== undefined && lost <= CLOSE_MS) return `${ahead!.racer.name}보다 ${seconds(lost)}초 늦었습니다.`;
  if (won !== undefined && won <= CLOSE_MS) return `${behind!.racer.name}보다 ${seconds(won)}초 빨랐습니다.`;
  return undefined;
}

/** 내가 들어왔거나 들어오지 못하게 된 순간의 카드. 아직 달리는 중이면 없다. */
export function finishCard(s: RoomFinishState): FinishCard | undefined {
  const me = s.racers.find((r) => r.id === s.me)!, total = s.racers.length;
  if (isOut(s, me)) return { word: 'TIME UP', total, line: '완주하지 못했습니다.' };
  const rows = placed(s.racers), at = rows.findIndex(({ racer }) => racer === me);
  if (at < 0) return undefined;
  const { ms, rank } = rows[at]!, sure = settled(s, ms);
  return {
    word: 'FINISH', total, ms, bestLapMs: s.laps > 1 ? (me.bestLapMs ?? undefined) : undefined,
    place: sure ? rank : undefined,
    line: sure ? closeLine(rows, at) : waitingLine(s, ms),
  };
}

/** 남은 시간 「0:30」. 0이 되기 전에는 0으로 보이지 않게 올린다. */
export function clockText(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export const isLate = (ms: number): boolean => ms <= LATE_MS;
