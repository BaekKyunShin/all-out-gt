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
 */
export type OutcomeKind = 'first' | 'best' | 'unsaved' | 'carBest' | 'tie' | 'close' | 'slower' | 'unknown';

export interface OutcomeRow {
  k: string;
  v: string;
  /** 숫자 색: best = 보라(--best, 신기록의 이번 시각), gain = 초록(--gain, 앞선 차이), behind = 노랑(--caution). 없으면 흰색. */
  tone?: 'best' | 'gain' | 'behind';
}

export interface OutcomeView {
  kind: OutcomeKind;
  title?: string;
  rows: OutcomeRow[];
  note?: string;
  /**
   * 온라인 기록판 순위 줄의 첫 상태(올리는 판만 — 없으면 순위 줄 없음). outcomeView는 정하지 않는다:
   * 결승한 판을 올리기 시작할 때 challengeRank.ts가 붙이고, 늦게 온 답은 결과 판 상태만 바꾼다(Hud.setChallengeRank).
   */
  online?: RankState;
}

/** 아깝게 못 깼다고 말해 주는 차이(ms). */
export const CLOSE_MS = 200;
const MINUS = '−';
/** 첫 기록 판의 안내(신기록 판에는 없다 — 반투명한 차가 처음 나오는 판의 안내 카드가 이미 가르친다). */
const NEXT = '다음 판부터 반투명한 차가 이번 주행 그대로 달립니다';
/** 저장하지 못한 판의 안내. 결과 내기가 실패한 판(challengeMode.ts safeFinishView)도 같은 말이다. */
export const UNSAVED_NOTE = '기록을 저장하지 못했습니다';
/** 기록 한도(MAX_RECORD_TICKS)를 넘겨 저장하지 않은 판의 안내: 실패가 아니라 규칙이라 까닭을 그대로 말한다. */
export const TOO_LONG_NOTE = `${Math.round((MAX_RECORD_TICKS * SIM_STEP) / 60)}분이 넘은 주행은 저장하지 않습니다`;

/** 차이 초(세 자리). */
const secs = (ms: number): string => (Math.abs(ms) / 1000).toFixed(3);

/**
 * 못 깬 판(close·slower)에서 바로 전 판보다 빨랐을 때만 쓰는 한 줄(「직전보다 0.35초 빨라졌습니다」).
 * 화면 시각(ms 내림)끼리의 차를 1/100초로 반올림해 두 자리 — 0.00이 되거나 느렸거나 같으면 undefined(나무라는 말은 쓰지 않는다).
 */
function betterThanPrevious(lapMs: number, previousMs: number | undefined): string | undefined {
  if (previousMs === undefined) return undefined;
  const cs = Math.round((Math.floor(previousMs) - Math.floor(lapMs)) / 10);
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
    return { kind: 'first', title: '첫 기록', rows, ...(saved ? { note: NEXT } : {}) };
  }
  // 화면에 쓴 두 시각(formatLapTime은 ms를 내린다)의 차 — 랩 시각에는 소수 ms가 있어 그냥 빼면 끝자리가 어긋난다.
  // 내리면 같아지는 신기록(1ms 안으로 깸)만 신기록인지로 앞섬을 정한다.
  const diff = Math.floor(lapMs) - Math.floor(r.prevBestMs);
  const ahead = diff < 0 || (diff === 0 && r.newBest);
  // 같은 시각은 앞서지도 뒤지지도 않았다: 색 없는 ±.
  const gap: OutcomeRow = ahead
    ? { k: '차이', v: `${MINUS}${secs(diff)}`, tone: 'gain' }
    : diff === 0
      ? { k: '차이', v: `±${secs(0)}` }
      : { k: '차이', v: `+${secs(diff)}`, tone: 'behind' };
  rows.push({ k: r.newBest ? '이전 최고' : '최고', v: formatLapTime(r.prevBestMs) }, gap);
  if (r.newBest) {
    now.tone = 'best';
    return { kind: 'best', title: 'NEW BEST', rows };
  }
  // 앞섰는데 신기록이 아니면 저장하지 못한 판이다.
  if (ahead) return { kind: 'unsaved', rows, note: UNSAVED_NOTE };
  if (r.carBest && r.prevCarBestMs !== undefined) return { kind: 'carBest', title: '이 차로는 가장 빠른 기록', rows };
  if (diff === 0) return { kind: 'tie', title: '최고 기록과 똑같습니다', rows };
  const better = betterThanPrevious(lapMs, previousMs);
  const note = better === undefined ? {} : { note: better };
  if (diff <= CLOSE_MS) return { kind: 'close', title: '거의 다 왔습니다', rows, ...note };
  return { kind: 'slower', rows, ...note };
}

/**
 * 기록 한도(10분)를 넘겨 저장하지 않은 판: 제목 없이(첫 판이어도 「첫 기록」이라 하지 않는다) 이번 시각 — 기록이 있으면 최고·차이도 —
 * 과 까닭 한 줄. 저장하지 않았으니 신기록·차별 최고는 따지지 않는다.
 */
export function tooLongView(r: SubmitResult, lapMs: number): OutcomeView {
  const { rows } = outcomeView({ ...r, newBest: false, carBest: false }, lapMs, false);
  return { kind: 'unsaved', rows, note: TOO_LONG_NOTE };
}
