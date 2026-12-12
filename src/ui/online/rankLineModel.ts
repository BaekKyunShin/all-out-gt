import type { RankState } from '../../online/types';
import type { ChallengeOutcomeKind } from '../hud/types';
import { countText } from './boardModel';

/**
 * 결과 판 순위 줄의 순수 뷰모델(설계 2-0 · 2-2 · 2-5): 결과 종류 + 순위 상태(RankState) → 화면에 찍을 글자. DOM을 모른다.
 * 순위는 숫자만 넘기고 「위」는 화면이 작은 글자로 붙인다(숫자 글꼴과 한글이 한 덩어리로 읽히게).
 */

/** 숫자 없는 줄의 문구(설계 2-5를 출발점으로 시안 검토에서 다듬은 것). 키는 조작 안내 줄(「L 로그인」)에만 — 판에는 이유만. */
export const RANK_TEXT = {
  login: '로그인하면 전체 순위에 오릅니다',
  failed: '순위에 올리지 못했습니다. 나중에 다시 올립니다',
  // 이 판은 옛 물리로 달린 판이라 새로 고침해도 올라가지 않는다 — 새로 고침한 뒤 다시 달린 판부터.
  version: '새 버전이 나왔습니다. 새로 고침하고 다시 달려 주세요',
  rejected: '기록을 확인하지 못해 순위에 올리지 않았습니다',
} as const;

/**
 * 순위 줄을 내는 판: 첫 기록·신기록만. 전체 순위는 선수의 가장 빠른 기록으로 세므로, 이 차로만 빠른 판(carBest)·그 차로 처음 달린 판은
 * 올려도(뒤에서 그대로 올린다) 순위가 바뀌지 않는다 — 그 판에는 줄도, 로그인 안내도 없다.
 */
export function showsRankLine(kind: ChallengeOutcomeKind | undefined): boolean {
  return kind === 'first' || kind === 'best';
}

export type RankLineView =
  | { kind: 'pending' }
  | {
      kind: 'rank';
      /** 순위(쉼표 묶음)와 그 숫자. */
      rank: string;
      rankN: number;
      /** 그 코스의 인원(「1,284명」). */
      total: string;
      /** 순위가 올랐다(▲): 이전 순위와 오른 폭. 그대로·내려감(올리는 사이 남이 앞지른 경합 때뿐)은 숫자만. */
      move?: { from: string; fromN: number; by: string };
      /** 이 코스에 처음 오름(「12위로 등장」). */
      debut?: true;
      /** 1위. */
      top?: true;
    }
  | { kind: 'login'; text: string }
  | { kind: 'note'; text: string };

/** 결과 종류 + 순위 상태 → 줄. 줄을 내지 않는 판(showsRankLine)이거나 상태가 없으면(올리지 않는 판 — 설계 2-2) undefined. */
export function rankLineView(state: RankState | undefined, outcome: ChallengeOutcomeKind | undefined): RankLineView | undefined {
  if (!state || !showsRankLine(outcome)) return undefined;
  switch (state.kind) {
    case 'pending':
      return { kind: 'pending' };
    case 'login':
      return { kind: 'login', text: RANK_TEXT.login };
    case 'failed':
    case 'version':
    case 'rejected':
      return { kind: 'note', text: RANK_TEXT[state.kind] };
    case 'rank': {
      const { rank, prevRank } = state;
      const base = { kind: 'rank' as const, rank: countText(rank), rankN: rank, total: `${countText(state.total)}명`, ...(rank === 1 ? { top: true as const } : {}) };
      if (prevRank === undefined) return { ...base, debut: true };
      if (prevRank <= rank) return base;
      return { ...base, move: { from: countText(prevRank), fromN: prevRank, by: countText(prevRank - rank) } };
    }
  }
}

/**
 * 오름 연출(short 안)에서 t(0~1)일 때 보일 순위: 이전 순위에서 새 순위로 굴러 내려온다(처음 빠르고 끝에서 천천히 — 3차 감속).
 * 끝(t ≥ 1)에는 새 순위 그대로.
 */
export function rollingRank(from: number, to: number, t: number): number {
  if (t >= 1) return to;
  const k = 1 - Math.pow(1 - Math.max(0, t), 3);
  return Math.round(from + (to - from) * k);
}
