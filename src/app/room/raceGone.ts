import type { RoomLinkView } from '../../ui/online/menuRoom';

/**
 * 달리던 판(goAt)을 접고 방 화면으로 가야 하나: 방이 끝났거나(내보내짐 · 닫힘 · 로그아웃 …), 다시 잇기를 그쳤거나, 방이 이미 그 판을 떠났다.
 * 다시 잇는 중에는 계속 달린다 — 대기실이 보일지 까닭이 보일지는 메뉴가 정한다(roomPlace).
 */
export function raceGone(view: RoomLinkView | null, goAt: number): boolean {
  return view === null || view.link.at === 'off' || view.room?.race?.goAt !== goAt;
}
