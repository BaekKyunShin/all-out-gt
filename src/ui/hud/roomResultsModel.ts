import { TIE_MS } from '../../online/room/race';
import { formatLapTime } from './format';
import { formatGap } from './Results';
import { clockText, gapOf, isLate, isOut, placed, placeOf, settled, waitingLine, type Placed } from './roomFinishModel';
import type { RoomAiFinisher, RoomFinisher, RoomFinishState } from './types';

/** 친구 방의 결과표(순수): 줄의 차례 · 칸의 글자 · 머리 · 발. 아직 달리는 사람이 있는 동안에도 같은 표를 채워 간다. */

export interface ResultLine {
  /** 줄마다 하나뿐이고 판 내내 같다. */
  key: string;
  name: string;
  car: string;
  color: string;
  me: boolean;
  ai: boolean;
  /** 사람끼리의 순위. 없으면 빈칸: AI · 달리는 중 · 완주 못 함 · 아직 바뀔 수 있음(settled). */
  rank: number | undefined;
  state: 'in' | 'running' | 'out';
  /** 기록 칸. word면 숫자가 아니라 말이다. */
  time: string;
  word: boolean;
  best: string;
  /** 사람 가운데 가장 빠른 랩. */
  fastest: boolean;
}

export interface ResultBoard {
  title: string;
  sub: string;
  /** 정해진 내 순위와 사람 수. */
  place: number | undefined;
  total: number;
  rows: ResultLine[];
  /** 채워지는 동안은 종료까지 남은 시간, 닫힌 뒤에는 대기실까지 남은 초. */
  foot: { until: string; late: boolean } | { back: number } | undefined;
  /** 발 오른쪽에 「Enter 지금 돌아가기」를 쓴다: 판이 닫혔거나, 내가 끊겨 방이 데려가 줄 수 없다. */
  leave: boolean;
}

const OUT = '완주 못 함';
/**
 * 달리는 사람과 AI는 이만큼(m) 넘게 앞서야 줄을 바꾼다. 친구의 자리는 소식이 닿을 때(0.1~0.2초)마다 뛰고 AI의 자리는 매 프레임 가므로, 나란히 달리면 줄이 오르내린다.
 */
const SWAP_M = 15;

/** 차이는 1등(사람)과 견준다. 1등과 그보다 빠른 AI는 기록을 쓴다. */
const timeText = (ms: number, top: number | undefined): string => (top === undefined || ms <= top ? formatLapTime(ms) : formatGap(gapOf(top, ms)));

/** 10m 단위로 올린다. 들어오기 전에는 0m가 되지 않는다. */
const leftText = (m: number): string => `${Math.max(10, Math.ceil(m / 10) * 10).toLocaleString('ko-KR')}m 남음`;

/** 아직 달리는 사람의 기록 칸. */
function runText({ state, leftM, laps }: RoomFinisher, total: number): string {
  if (state === 'lost') return '끊김';
  return leftM === undefined ? `${Math.min(laps + 1, total)}/${total}랩` : leftText(leftM);
}

interface Runner {
  line: ResultLine;
  leftM: number | undefined;
}

/**
 * 아직 달리는 줄: 사람끼리는 받은 차례(순위표) 그대로 두고, AI를 남은 거리로 그 사이에 넣는다 — 앞선 사람이 하나라도 있으면 그 아래다. 거리를 모르면 맨 뒤로 친다.
 * before = 바로 앞에 그린 줄들.
 */
function blend(people: readonly Runner[], bots: readonly Runner[], before: readonly ResultLine[]): ResultLine[] {
  const was = new Map(before.map(({ key }, i) => [key, i])), left = ({ leftM }: Runner): number => leftM ?? Infinity;
  const leads = (r: Runner, bot: Runner): boolean => {
    const a = was.get(r.line.key), b = was.get(bot.line.key), hold = a === undefined || b === undefined ? 0 : a < b ? SWAP_M : -SWAP_M;
    return left(r) < left(bot) + hold;
  };
  const rows: Runner[][] = [[], ...people.map((r) => [r])];
  for (const bot of [...bots].sort((a, b) => left(a) - left(b) || 0)) rows[1 + people.findLastIndex((r) => leads(r, bot))]!.push(bot);
  return rows.flat().map(({ line }) => line);
}

/** 우승자를 말한다. 1등이 아직 바뀌거나 늘 수 있으면(같은 기록은 공동 우승) 누구라고 하지 않는다. */
function titleOf(s: RoomFinishState, done: readonly Placed[]): string {
  const winners = done.filter((r) => r.rank === 1);
  if (winners.length === 0) return '레이스 결과';
  if (!settled(s, winners.at(-1)!.ms + TIE_MS)) return 'FINISH';
  const mine = winners.some(({ racer }) => racer.id === s.me);
  if (winners.length === 1) return mine ? 'VICTORY' : `${winners[0]!.racer.name} 우승`;
  return mine ? '공동 우승' : `${winners.length}명 공동 우승`;
}

function subOf(s: RoomFinishState, done: readonly Placed[]): string {
  if (s.backMs !== undefined) return s.course;
  const last = done.find(({ racer }) => racer.id === s.me) ?? done[0];
  return (last && waitingLine(s, last.ms)) ?? `${s.racers.length}명 중 ${done.length}명 완주`;
}

function footOf({ backMs, deadlineMs, nowMs }: RoomFinishState): ResultBoard['foot'] {
  if (backMs !== undefined) return { back: Math.max(0, Math.ceil(backMs / 1000)) };
  if (deadlineMs === null) return undefined;
  return { until: clockText(deadlineMs - nowMs), late: isLate(deadlineMs - nowMs) };
}

/** 결과표. AI는 `s.ai`를 주지 않으면 서지 않는다 — 사람의 순위 · 우승 · 사람 수에는 처음부터 들지 않는다. before = 바로 앞에 그린 줄들. */
export function resultBoard(s: RoomFinishState, before: readonly ResultLine[] = []): ResultBoard {
  const done = placed(s.racers), top = done[0]?.ms;
  // 내가 끊겨 순위를 비워 둔 동안에는 가장 빠른 랩도 아직 모른다
  const known = !s.offline || done.every(({ ms }) => settled(s, ms));
  const fastest = known ? Math.min(...s.racers.flatMap((r) => r.bestLapMs ?? [])) : undefined;

  const person = (r: RoomFinisher, state: ResultLine['state'], time: string, rank?: number): ResultLine => ({
    key: `p${r.id}`, name: r.name, car: r.car, color: r.color, me: r.id === s.me, ai: false, rank, state, time, word: state !== 'in',
    best: r.bestLapMs === null ? '' : formatLapTime(r.bestLapMs), fastest: r.bestLapMs === fastest,
  });
  const bot = (r: RoomAiFinisher, state: ResultLine['state'], time: string): ResultLine => ({
    key: `ai${r.id}`, name: r.name, car: r.car, color: r.color, me: false, ai: true, rank: undefined, state, time, word: state !== 'in', best: '', fastest: false,
  });

  const came = done.map(({ racer, ms, rank }) => ({ ms, line: person(racer, 'in', timeText(ms, top), settled(s, ms) ? rank : undefined) }));
  const running: Runner[] = [], out: ResultLine[] = [], botsRunning: Runner[] = [], botsOut: ResultLine[] = [];
  for (const r of s.racers) {
    if (isOut(s, r)) out.push(person(r, 'out', OUT));
    else if (r.ms === null) running.push({ line: person(r, 'running', runText(r, s.laps)), leftM: r.leftM });
  }
  for (const r of s.ai ?? []) {
    if (r.ms !== null) came.push({ ms: r.ms, line: bot(r, 'in', timeText(r.ms, top)) });
    else if (s.backMs !== undefined) botsOut.push(bot(r, 'out', OUT));
    else botsRunning.push({ line: bot(r, 'running', r.leftM === undefined ? '' : leftText(r.leftM)), leftM: r.leftM });
  }
  came.sort((a, b) => a.ms - b.ms);

  return {
    title: titleOf(s, done), sub: subOf(s, done), place: placeOf(s, done), total: s.racers.length,
    rows: [...came.map(({ line }) => line), ...blend(running, botsRunning, before), ...out, ...botsOut],
    foot: footOf(s), leave: s.backMs !== undefined || !!s.offline,
  };
}
