import type { RankState } from '../../online/types';
import type { ChallengeOutcomeKind } from '../hud/types';
import { countText } from './boardModel';

/**
 * 결과 판 순위 줄의 순수 뷰모델(설계 2-0 · 2-2 · 2-5): 결과 종류 + 순위 상태(RankState) → 화면에 찍을 글자. DOM을 모른다.
 * 순위는 숫자만 넘기고 「위」는 화면이 작은 글자로 붙인다(숫자 글꼴과 한글이 한 덩어리로 읽히게).
 * 1~3위도 메달 없이 숫자만 — 금·은·동 메달은 랭킹 화면에만 둔다(사용자 결정 2026-12-13).
 */

/**
 * 숫자 없는 줄의 문구(설계 2-5를 출발점으로 시안 검토에서 다듬은 것). 게임의 다른 안내 줄처럼 마침표 없이 — 두 문장이면 줄을 나눠(\n) 문장마다 한 줄
 * (마침표 없이 한 줄에 이어 붙으면 한 문장처럼 읽힌다).
 */
export const RANK_TEXT = {
  failed: '랭킹에 올리지 못했습니다\n나중에 다시 올립니다',
  // 못 올림인데 지금 로그아웃 상태(달리는 사이 로그아웃 · 로그인 풀림): 로그인해야 올라간다 — 상태 종류가 아니라 화면이 로그인 여부로 고른다.
  signedOut: '로그아웃되어 랭킹에 올리지 못했습니다\n다시 로그인하면 올립니다',
  // 이 판은 옛 물리로 달린 판이라 새로 고침해도 올라가지 않는다 — 새로 고침한 뒤 다시 달린 판부터.
  version: '새 버전이 나와 랭킹에 올리지 못했습니다\n새로 고침하고 다시 달려 주세요',
  rejected: '기록을 확인하지 못해 랭킹에 올리지 않았습니다',
} as const;

/**
 * 순위 줄을 내는 판: 첫 기록·신기록·첫 기록인지 모르는 판. 랭킹(등급 무관)은 선수의 가장 빠른 기록으로 세므로, 이 차로만 빠른 판(carBest)·그 차로 처음 달린 판은
 * 올려도(뒤에서 그대로 올린다) 순위가 바뀌지 않는다 — 그 판에는 줄이 없다. 첫 기록인지 모르는 판(unknown — 목표를 모르고 출발)은
 * 순위가 바뀌었는지(처음 오름 · 오름 · 그대로)를 올리기 답이 말한다. 상대와 견준 판(rival*)은 결과 종류가 상대와의 결과라 줄이 없고,
 * 결과 판이 대신 내 기록 소식(mine)으로 묻는다(ChallengeResult — 올리기는 상대와 상관없다).
 */
export function showsRankLine(kind: ChallengeOutcomeKind | undefined): boolean {
  return kind === 'first' || kind === 'best' || kind === 'unknown';
}

export type RankLineView =
  | { kind: 'pending' }
  | {
      kind: 'rank';
      /** 순위(쉼표 묶음). */
      rank: string;
      /** 그 코스의 인원(「1,284명」). */
      total: string;
      /** 순위가 올랐다(▲): 이전 순위와 오른 폭. 그대로·내려감(올리는 사이 남이 앞지른 경합 때뿐)은 숫자만. */
      move?: { from: string; by: string };
      /** 이 코스에 처음 오름(「12위」 + NEW 딱지). */
      debut?: true;
    }
  | { kind: 'note'; text: string };

/**
 * 결과 종류 + 순위 상태 → 줄. 줄을 내지 않는 판(showsRankLine)이거나 상태가 없으면(올리지 않는 판 — 설계 2-2) undefined.
 * signedIn = 지금 로그인 상태인가(못 올림의 문구만 가른다 — 로그아웃 상태면 다시 로그인하면 올린다고 알린다).
 */
export function rankLineView(state: RankState | undefined, outcome: ChallengeOutcomeKind | undefined, signedIn = true): RankLineView | undefined {
  if (!state || !showsRankLine(outcome)) return undefined;
  switch (state.kind) {
    case 'pending':
      return { kind: 'pending' };
    case 'failed':
      return { kind: 'note', text: signedIn ? RANK_TEXT.failed : RANK_TEXT.signedOut };
    case 'version':
    case 'rejected':
      return { kind: 'note', text: RANK_TEXT[state.kind] };
    case 'rank': {
      const { rank, prevRank } = state;
      const base = { kind: 'rank' as const, rank: countText(rank), total: `${countText(state.total)}명` };
      if (prevRank === undefined) return { ...base, debut: true };
      if (prevRank <= rank) return base;
      return { ...base, move: { from: countText(prevRank), by: countText(prevRank - rank) } };
    }
  }
}
