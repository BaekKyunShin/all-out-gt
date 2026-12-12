import type { RankState } from '../../online/types';
import { countText } from './boardModel';

/**
 * 결과 판 순위 줄의 순수 뷰모델(설계 2-0 · 2-2 · 2-5): 순위 상태(RankState) → 화면에 찍을 글자. DOM을 모른다.
 * 순위는 숫자만 넘기고 「위」는 화면이 작은 글자로 붙인다(숫자 글꼴과 한글이 한 덩어리로 읽히게).
 */

/** 숫자 없는 줄의 문구(설계 2-5를 출발점으로 다듬은 것). */
export const RANK_TEXT = {
  login: '로그인하면 전체 순위에 오릅니다',
  failed: '순위에 올리지 못했습니다. 나중에 다시 올립니다',
  // 이 판은 옛 물리로 달린 판이라 새로 고침해도 올라가지 않는다 — 새로 고침한 뒤의 판부터.
  version: '새 버전이 나왔습니다. 새로 고침하면 다음 판부터 순위에 오릅니다',
  rejected: '확인되지 않은 기록이라 순위에 올리지 않았습니다',
} as const;

export type RankLineView =
  | { kind: 'pending' }
  | {
      kind: 'rank';
      rank: string;
      /** 그 코스의 인원(「1,284명」). */
      total: string;
      /** 순위가 바뀌었다(오름 ▲ · 내려감 ▼): 이전 순위와 폭. */
      move?: { dir: 'up' | 'down'; from: string; by: string };
      /** 이 코스에 처음 오름(「12위로 등장」). */
      debut?: true;
      /** 1위. */
      top?: true;
    }
  | { kind: 'login'; text: string; key: string }
  | { kind: 'note'; text: string };

/** 순위 상태 → 줄. 상태가 없으면 줄도 없다(올리지 않는 판 — 설계 2-2). key = 로그인 키캡 글자. */
export function rankLineView(state: RankState | undefined, key = 'L'): RankLineView | undefined {
  if (!state) return undefined;
  switch (state.kind) {
    case 'pending':
      return { kind: 'pending' };
    case 'login':
      return { kind: 'login', text: RANK_TEXT.login, key };
    case 'failed':
    case 'version':
    case 'rejected':
      return { kind: 'note', text: RANK_TEXT[state.kind] };
    case 'rank': {
      const { rank, prevRank } = state;
      const base = { kind: 'rank' as const, rank: countText(rank), total: `${countText(state.total)}명`, ...(rank === 1 ? { top: true as const } : {}) };
      if (prevRank === undefined) return { ...base, debut: true };
      if (prevRank === rank) return base;
      const dir = prevRank > rank ? 'up' : 'down';
      return { ...base, move: { dir, from: countText(prevRank), by: countText(Math.abs(prevRank - rank)) } };
    }
  }
}
