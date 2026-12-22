import type { RoomLinkView } from '../online/menuRoom';

/** 친구 방의 두 화면: 들어가기(방 만들기 · 코드 · 끝난 까닭)와 대기실. */
export type RoomScreen = 'friends' | 'room';

/**
 * open = 여는 화면(act가 있으면 그 전에 방 연결을 부른다).
 * gate = 그 화면 대신 계정 카드(로그인 문). host는 초대한 방 주인의 닉네임(알면).
 */
export type RoomPlace = { open: RoomScreen; act?: 'leave' | 'retry' } | { gate: RoomScreen; host?: string };

/**
 * 들어가기 화면이나 대기실을 열려 할 때 실제로 열 것. 두 화면 중 무엇이 맞는지는 누른 단추가 아니라 방 연결이 안다:
 * 방이 끝났으면 대기실이 있을 수 없고, 초대 링크로 온 손님은 방이 있는지부터 알아야 한다(설계 2-1).
 */
export function roomPlace(want: RoomScreen, view: RoomLinkView | null, guest: boolean): RoomPlace {
  if (!view) return guest ? { gate: 'friends' } : { open: 'friends' };
  const { link, code, room, host } = view;
  // 다시 잇기를 그쳤어도 보던 방이 있으면 대기실에 남는다(「다시 연결」)
  if (link.at !== 'off' || (link.why === 'offline' && room)) {
    if (want === 'room') return { open: 'room' };
    return guest ? { gate: 'friends' } : { open: 'friends', act: 'leave' };
  }
  if (link.why !== 'login' || (guest && room)) return { open: 'friends' };
  if (!guest) return { open: 'room', act: 'retry' };
  return code === null ? { gate: 'friends' } : { gate: 'room', ...(host !== undefined && { host }) };
}
