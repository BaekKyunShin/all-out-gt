/**
 * 온라인 기능 자리. 서버가 생기면 여기서 켠다(docs/STATUS.md 온라인 로드맵: 1-b 기록판 → 2 친구 방 → 3 공개 매칭).
 *
 * - leaderboard: 내 기록 카드 안 `[data-leaderboard]` 상자에 트랙별 상위 기록을 그린다.
 *   붙일 때 할 일: fetch로 기록을 받아 표를 그리고 `hidden`을 푼다. 서버가 없거나 실패하면 상자는 숨긴 채로 둔다(가짜 숫자를 보이지 않는다).
 * - liveCount: 첫 화면 칩 옆에 "지금 달리는 사람 N명"(실시간 접속 수가 생기면).
 */
export const ONLINE = {
  leaderboard: false,
  liveCount: false,
} as const;

export function mountOnline(): void {
  if (!ONLINE.leaderboard) return;
  // 기록판 API가 생기면 여기에서 [data-leaderboard]를 채운다.
}
