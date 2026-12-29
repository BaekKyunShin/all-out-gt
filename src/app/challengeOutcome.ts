import type { RankState } from '../online/types';
import type { SubmitResult } from '../save/ghostStore';
import { MAX_RECORD_TICKS, SIM_STEP } from '../sim/step';
import { formatLapTime } from '../ui/hud/format';

/**
 * first 첫 기록 · best 신기록 · unsaved 더 빨랐지만 저장하지 못한 기록(모양이 틀림 — 또는 기록 한도 10분을 넘겨 저장하지 않은 판, tooLongView)
 * · carBest 그 차의 이전 기록을 줄임
 * · tie 최고 기록과 같은 시각 · close 0.2초 안으로 못 깸 · slower 그냥 못 깸(그 차로 처음 달린 판도 — 늘 참이라 소식이 아니다)
 * · unknown 첫 기록인지 모름(목표를 모르고 출발한 판인데 견줄 기록이 없다 — 서버에 더 빠른 기록이 있을 수 있다. first 자리에 온다).
 * 앞에 적은 것이 먼저다(같은 판이 여럿에 맞으면 앞의 것).
 * 상대(남의 기록)와 견준 판(rivalOutcomeView)은 rivalWin 이김 · rivalTie 같은 시각 · rivalClose 0.2초 안으로 짐 · rivalLose 그냥 짐 — 내 기록 소식은 mine.
 */
export type OutcomeKind =
  | 'first'
  | 'best'
  | 'unsaved'
  | 'carBest'
  | 'tie'
  | 'close'
  | 'slower'
  | 'unknown'
  | 'rivalWin'
  | 'rivalTie'
  | 'rivalClose'
  | 'rivalLose';

export interface OutcomeRow {
  k: string;
  v: string;
  /** 숫자 색: best = 보라(--best, 신기록의 이번 시각), gain = 초록(--gain, 앞선 차이), behind = 노랑(--caution). 없으면 흰색. */
  tone?: 'best' | 'gain' | 'behind';
  /** k가 사람 이름(상대 닉네임)이다 — 화면은 「이번」·「차이」 같은 이름표와 다르게 쓴다(닉네임이 「차이」여도 갈린다). */
  name?: true;
}

export interface OutcomeView {
  kind: OutcomeKind;
  title?: string;
  /** 어느 서킷의 기록인가(Game이 결과 판을 띄울 때 붙인다). */
  subtitle?: string;
  rows: OutcomeRow[];
  note?: string;
  /**
   * 상대와 견준 판(kind rival*)의 내 기록 소식: 첫 기록 · 신기록 · 첫 기록인지 모름. 순위 줄은 상대와 상관없이 이것으로 선다(ChallengeResult → showsRankLine).
   * 소식이 없거나 상대 판이 아니면 없다(상대 판이 아니면 kind가 곧 내 기록 소식).
   */
  mine?: Extract<OutcomeKind, 'first' | 'best' | 'unknown'>;
  /**
   * 온라인 기록판 순위 줄의 첫 상태(올리는 판만 — 없으면 순위 줄 없음). outcomeView는 정하지 않는다:
   * 결승한 판을 올리기 시작할 때 challengeRank.ts가 붙이고, 늦게 온 답은 결과 판 상태만 바꾼다(Hud.setChallengeRank).
   */
  online?: RankState;
}

/** 아깝게 못 깼다고 말해 주는 차이(ms). */
export const CLOSE_MS = 200;
const MINUS = '−';
const CLOSE_TITLE = '거의 다 왔습니다';
/** 상대에게 0.2초 안으로 진 판의 제목(사용자 결정 2026-12-21 — 내 기록 판의 CLOSE_TITLE과 따로). */
const RIVAL_CLOSE_TITLE = '거의 따라잡았습니다';
/** 신기록 제목(레이스 NEW BEST LAP 알림과 같은 말). */
const NEW_BEST = 'NEW BEST';
/** 상대에게 졌지만 내 신기록인 판의 제목(보라 판 — NEW BEST는 상대보다 빨랐다고 읽힌다, 사용자 결정 2026-12-21). */
const LOSE_BEST_TITLE = '내 최고 기록 경신';
/** 첫 기록 판의 제목. 상대에게 그냥 진 판(제목 없음)이 이 코스 첫 기록이어도 이 제목(판 없는 흰 글자 — 안내 줄 「이 코스 첫 기록입니다」는 겹쳐 뺀다, 3.5 검토). */
const FIRST_TITLE = '첫 기록';
/** 첫 기록 판의 안내(신기록 판에는 없다 — 반투명한 차가 처음 나오는 판의 안내 카드가 이미 가르친다). */
const NEXT = '다음 판부터는 방금 달린 그대로 함께 달리는 차와 겨룹니다';
/** 저장하지 못한 판의 안내. 결과 내기가 실패한 판(challengeMode.ts safeFinishView)도 같은 말이다. */
export const UNSAVED_NOTE = '기록을 저장하지 못했습니다';
/** 기록 한도(MAX_RECORD_TICKS)를 넘겨 저장하지 않은 판의 안내: 실패가 아니라 규칙이라 까닭을 그대로 말한다. */
export const TOO_LONG_NOTE = `${Math.round((MAX_RECORD_TICKS * SIM_STEP) / 60)}분이 넘은 주행은 저장하지 않습니다`;

/** 차이 초(세 자리). */
const secs = (ms: number): string => (Math.abs(ms) / 1000).toFixed(3);

/** 화면에 쓴 두 시각(formatLapTime은 ms를 내린다)의 차 ms − otherMs — 랩 시각에는 소수 ms가 있어 그냥 빼면 끝자리가 어긋난다. */
const shownDiff = (ms: number, otherMs: number): number => Math.floor(ms) - Math.floor(otherMs);

/** 차이 줄(diff = shownDiff): 앞섬은 초록 −, 같은 시각은 앞서지도 뒤지지도 않아 색 없는 ±, 뒤짐은 노랑 +. */
function gapRow(diff: number, ahead: boolean): OutcomeRow {
  if (ahead) return { k: '차이', v: `${MINUS}${secs(diff)}`, tone: 'gain' };
  if (diff === 0) return { k: '차이', v: `±${secs(0)}` };
  return { k: '차이', v: `+${secs(diff)}`, tone: 'behind' };
}

/**
 * 못 깬 판(close·slower — 상대 판은 진 판 rivalClose·rivalLose)에서 바로 전 판보다 빨랐을 때만 쓰는 한 줄(「직전보다 0.35초 빨라졌습니다」).
 * 화면 시각(ms 내림)끼리의 차를 1/100초로 반올림해 두 자리 — 0.00이 되거나 느렸거나 같으면 undefined(나무라는 말은 쓰지 않는다).
 */
function betterThanPrevious(lapMs: number, previousMs: number | undefined): string | undefined {
  if (previousMs === undefined) return undefined;
  const cs = Math.round(shownDiff(previousMs, lapMs) / 10);
  if (cs < 1) return undefined;
  return `직전보다 ${(cs / 100).toFixed(2)}초 빨라졌습니다`;
}

/**
 * 기록 도전 한 판이 끝났을 때 결과 판에 쓸 것(저장 결과 + 이번 시각). 결과 판·알림·효과음을 무엇으로 할지 여기서 정한다.
 * 시간은 게임 표기(세 자리), 결과 판 차이도 세 자리. 제목에는 숫자를 쓰지 않는다(차이는 바로 아래 줄에 있다).
 * saved = 저장소가 기록을 받았는지: 아니면 첫 기록 판에 「다음 판부터 …」를 쓰지 않고, 더 빨랐던 판(unsaved)만 저장하지 못했다고 알린다.
 * previousMs = 같은 묶음에서 바로 전에 끝낸 판의 시각(없으면 undefined): 못 깬 판(close·slower)이 그보다 빨랐으면 안내 줄에 알린다.
 * targetUnknown = 목표를 모르고 출발한 판(ChallengeSession.targetUnknown — 이 PC 사본이 서버 「내 기록」을 받지 못한 채 출발): 견줄 기록이 없어도
 * 「첫 기록」이라 단정하지 않고 제목·안내 없이 이번 시각만(unknown — 「다음 판부터 …」도 서버 기록이 오면 틀린다). 첫 기록인지는 순위 줄이 말한다.
 */
export function outcomeView(r: SubmitResult, lapMs: number, saved = true, previousMs?: number, targetUnknown = false): OutcomeView {
  const now: OutcomeRow = { k: '이번', v: formatLapTime(lapMs) };
  const rows: OutcomeRow[] = [now];
  if (r.prevBestMs === undefined) {
    if (targetUnknown) return { kind: 'unknown', rows };
    return { kind: 'first', title: FIRST_TITLE, rows, ...(saved ? { note: NEXT } : {}) };
  }
  // 내리면 같아지는 신기록(1ms 안으로 깸)만 신기록인지로 앞섬을 정한다.
  const diff = shownDiff(lapMs, r.prevBestMs);
  const ahead = diff < 0 || (diff === 0 && r.newBest);
  rows.push({ k: r.newBest ? '이전 최고' : '최고', v: formatLapTime(r.prevBestMs) }, gapRow(diff, ahead));
  if (r.newBest) {
    now.tone = 'best';
    return { kind: 'best', title: NEW_BEST, rows };
  }
  // 앞섰는데 신기록이 아니면 저장하지 못한 판이다.
  if (ahead) return { kind: 'unsaved', rows, note: UNSAVED_NOTE };
  if (r.carBest && r.prevCarBestMs !== undefined) return { kind: 'carBest', title: '이 차로는 가장 빠른 기록', rows };
  if (diff === 0) return { kind: 'tie', title: '최고 기록과 똑같습니다', rows };
  const better = betterThanPrevious(lapMs, previousMs);
  const note = better === undefined ? {} : { note: better };
  if (diff <= CLOSE_MS) return { kind: 'close', title: CLOSE_TITLE, rows, ...note };
  return { kind: 'slower', rows, ...note };
}

/** 겨룬 상대(남의 기록): 닉네임과 그 기록의 랩. */
export interface RivalLap {
  name: string;
  lapMs: number;
}

/**
 * 상대(남의 기록 — 설계 docs/plans/2026-12-21-rival-ghost-design.md 2-5)와 겨룬 판의 결과 판. 줄은 늘 「이번 · (닉네임) · 차이」(차이는 상대와),
 * 제목은 상대와 견준 것(rivalHead). 내 기록 소식(r = 내 사본에 낸 결과)은 안내 한 줄로 — 저장 못 함 > 내 신기록(이번 시각 보라) > 이 코스 첫 기록
 * (myNews) > 직전보다 빨라짐(진 판 — 거의·짐만). 다만 제목 없는 짐 판의 내 신기록은 제목이 「내 최고 기록 경신」(진 판에서도 신기록이 주인공 —
 * 사용자 결정 2026-12-21. 보라 판은 결과 판이 kind rivalLose + mine best로 고른다)이고 안내 줄은 제목과 겹치지 않게 줄인 양만(cutNote),
 * 짐 판의 이 코스 첫 기록은 제목 「첫 기록」이고 안내 줄은 없다(제목과 같은 말 — 직전보다 빨라짐도 쓰지 않는다).
 * 순위 줄을 낼 판인지는 mine이 말한다. 이 차로만 빠름(carBest)은 따지지 않는다.
 * saved · previousMs · targetUnknown은 outcomeView와 같다. 기록 한도(10분)를 넘긴 판은 상대 판이어도 tooLongView가 먼저다(판 묶음이 고른다).
 */
export function rivalOutcomeView(
  r: SubmitResult,
  lapMs: number,
  rival: RivalLap,
  saved = true,
  previousMs?: number,
  targetUnknown = false,
): OutcomeView {
  const diff = shownDiff(lapMs, rival.lapMs);
  const { cut, ...news } = myNews(r, lapMs, saved, targetUnknown);
  const now: OutcomeRow = { k: '이번', v: formatLapTime(lapMs) };
  if (news.mine === 'best') now.tone = 'best';
  const rows: OutcomeRow[] = [now, { k: rival.name, v: formatLapTime(rival.lapMs), name: true }, gapRow(diff, diff < 0)];
  const head = rivalHead(diff);
  // 그냥 진 판의 내 신기록 · 첫 기록은 제목이 그 소식이다. 줄인 양이 없으면(1ms 안으로 깨 화면 시각이 같다) 안내 줄 없이 제목만.
  if (head.kind === 'rivalLose' && news.mine === 'best') return { ...head, title: LOSE_BEST_TITLE, rows, mine: 'best', ...(cut === undefined ? {} : { note: cut }) };
  if (head.kind === 'rivalLose' && news.mine === 'first') return { ...head, title: FIRST_TITLE, rows, mine: 'first' };
  const better = news.note === undefined && diff > 0 ? betterThanPrevious(lapMs, previousMs) : undefined;
  return { ...head, rows, ...news, ...(better === undefined ? {} : { note: better }) };
}

/** 상대와 견준 결과 종류·제목(diff = shownDiff(이번, 상대)). 그냥 진 판은 제목 없음. */
function rivalHead(diff: number): Pick<OutcomeView, 'kind' | 'title'> {
  if (diff < 0) return { kind: 'rivalWin', title: '상대를 이겼습니다' };
  if (diff === 0) return { kind: 'rivalTie', title: '상대와 같은 기록입니다' };
  if (diff <= CLOSE_MS) return { kind: 'rivalClose', title: RIVAL_CLOSE_TITLE };
  return { kind: 'rivalLose' };
}

/**
 * 상대 판의 내 기록 소식: 안내 한 줄과 mine(신기록이면 줄인 양 cut도 — 진 판의 제목 아래 줄). 저장하지 못한 판은 내 기록이 될 판(첫 기록 · 내 최고보다 빠름)만 저장하지 못했다고 알리고,
 * 목표를 모르고 출발한 판은 견줄 내 기록이 없어도 첫 기록이라 단정하지 않는다(안내 없이 mine unknown — 순위 줄이 말한다).
 * 줄인 양은 화면 시각끼리 세 자리(cutNote) — 내리면 같아지는 신기록(1ms 안으로 깸)은 0.000초라 숫자 없이.
 */
function myNews(r: SubmitResult, lapMs: number, saved: boolean, targetUnknown: boolean): Pick<OutcomeView, 'note' | 'mine'> & { cut?: string } {
  if (r.prevBestMs === undefined) {
    // 첫 기록이 될 판을 저장하지 못했으면 다음 판도 첫 기록이다.
    if (!saved) return { note: UNSAVED_NOTE };
    return targetUnknown ? { mine: 'unknown' } : { note: '이 코스 첫 기록입니다', mine: 'first' };
  }
  const diff = shownDiff(lapMs, r.prevBestMs);
  if (r.newBest) {
    const cut = cutNote(lapMs, r.prevBestMs);
    return cut === undefined ? { note: '내 최고 기록을 줄였습니다', mine: 'best' } : { note: `내 최고 기록을 ${cut}`, mine: 'best', cut };
  }
  // 내 최고보다 빨랐는데 신기록이 아니면 저장하지 못한 판이다(outcomeView의 unsaved).
  return diff < 0 ? { note: UNSAVED_NOTE } : {};
}

/** 내 신기록으로 줄인 양 「0.800초 줄였습니다」(화면 시각끼리 세 자리). 내리면 같아지는 신기록(1ms 안으로 깸)이면 undefined. */
function cutNote(lapMs: number, prevBestMs: number): string | undefined {
  const diff = shownDiff(lapMs, prevBestMs);
  return diff < 0 ? `${secs(diff)}초 줄였습니다` : undefined;
}

/**
 * 기록 한도(10분)를 넘겨 저장하지 않은 판: 제목 없이(첫 판이어도 「첫 기록」이라 하지 않는다) 이번 시각 — 기록이 있으면 최고·차이도 —
 * 과 까닭 한 줄. 저장하지 않았으니 신기록·차별 최고는 따지지 않는다. 상대와 겨룬 판(rival)이면 줄은 「이번 · 닉네임 · 차이」(상대와 — rivalOutcomeView)이고
 * 나머지는 같다(mine이 없어 순위 줄도 없다).
 */
export function tooLongView(r: SubmitResult, lapMs: number, rival?: RivalLap): OutcomeView {
  const unsaved = { ...r, newBest: false, carBest: false };
  const { rows } = rival ? rivalOutcomeView(unsaved, lapMs, rival, false) : outcomeView(unsaved, lapMs, false);
  return { kind: 'unsaved', rows, note: TOO_LONG_NOTE };
}
