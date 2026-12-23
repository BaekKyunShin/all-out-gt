import type { RoomLinkView } from '../online/menuRoom';
import { canSetUp } from '../online/setupDesk';

/** 친구 방의 두 화면: 들어가기(방 만들기 · 코드 · 끝난 까닭)와 대기실. */
export type RoomScreen = 'friends' | 'room';

/**
 * open = 여는 화면(act가 있으면 그 전에 방 연결을 부른다).
 * gate = 그 화면 대신 계정 카드(로그인 문). host는 초대한 방 주인의 닉네임(알면).
 */
export type RoomPlace = { open: 'room' } | { open: 'friends'; act?: 'leave' | 'retry' } | { gate: RoomScreen; host?: string };

/** 대기실이 보일 방이 있나: 방에 섰고 끝나지 않았다. 다시 잇기를 그쳤어도 보던 방은 남는다(「다시 연결」). */
export const inLobby = ({ link, room }: RoomLinkView): boolean => room !== null && (link.at !== 'off' || link.why === 'offline');

/**
 * 들어가기 화면이나 대기실을 열려 할 때 실제로 열 것. 두 화면 중 무엇이 맞는지는 누른 단추가 아니라 방 연결이 안다:
 * 방에 서기 전(들어가는 중)과 끝난 뒤의 까닭은 어느 길로 왔든 들어가기 화면이 보이고(무엇을 보일지는 entryOf 한 곳), 대기실은 설 방이 있을 때만 열린다.
 * 초대 링크로 온 손님은 방이 있는지부터 알아야 하므로 확인하는 동안 로그인 문에 걸리지 않는다(설계 2-1).
 */
export function roomPlace(want: RoomScreen, view: RoomLinkView | null, guest: boolean): RoomPlace {
  if (!view) return guest ? { gate: 'friends' } : { open: 'friends' };
  if (inLobby(view)) return want === 'room' ? { open: 'room' } : { open: 'friends', act: 'leave' };
  const { link, code, room, host } = view;
  if (link.at !== 'off' || link.why !== 'login' || (guest && room)) return { open: 'friends' };
  if (!guest) return { open: 'friends', act: 'retry' };
  return code === null ? { gate: 'friends' } : { gate: 'room', ...(host !== undefined && { host }) };
}

/** 대기실과 거기서 다녀오는 화면(quality = 대기실에서 묻는 그래픽 품질). */
export type LobbyScreen = 'room' | 'garage' | 'setup' | 'quality';

/**
 * 대기실이나 거기서 다녀오는 화면에 더 있어도 되나(안 되면 메뉴가 대기실로, 방이 끝났으면 들어가기 화면으로 옮긴다).
 * 차고와 품질 안내는 방이 있는 동안, 레이스 설정은 고른 것이 뜻이 있는 동안이다: 그사이 방장이 넘어갔거나 판이 시작됐으면 골라도 아무 데도 가지 않는다.
 */
export const canStay = (screen: LobbyScreen, view: RoomLinkView | null): boolean => (screen === 'setup' ? canSetUp(view) : view !== null && inLobby(view));
