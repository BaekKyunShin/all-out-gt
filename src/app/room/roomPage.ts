import { readInvite } from '../../online/room/invite';
import type { RoomEnd } from '../../online/room/client';
import { RACE_KEYS } from '../launchParams';
import type { RoomLink, RoomLinkView } from './roomLink';

/** 다시 들어갈 수 없는 끝. */
const GONE: readonly RoomEnd[] = ['kicked', 'idle', 'expired', 'missing'];

/** 페이지를 다시 열면 돌아갈 방의 코드. 없으면 null. */
export function roomToReturn(view: RoomLinkView | null): string | null {
  return view === null || (view.link.at === 'off' && GONE.includes(view.link.why)) ? null : view.code;
}

/** 방보다 먼저 그 레이스를 여는 키(skipsMenu). */
const RACE = [...RACE_KEYS, 'autostart', 'autopilot'];

/**
 * 방 코드를 지금 방에 맞춘 주소: 새로 고치면 그 방으로 돌아온다(재입장 토큰은 저장하지 않으므로 주소가 유일한 길이다).
 * 레이스 주소로 연 페이지에서 방에 들어갔으면 레이스 키는 지운다.
 */
export function roomUrl(href: string, view: RoomLinkView | null): string {
  const url = new URL(href);
  const old = url.searchParams.get('room');
  const code = roomToReturn(view);
  const race = code === null ? [] : RACE.filter((key) => url.searchParams.has(key));
  if (race.length === 0 && (code === null ? old === null : readInvite(old ?? '') === code)) return href;
  for (const key of race) url.searchParams.delete(key);
  if (code === null) url.searchParams.delete('room');
  else url.searchParams.set('room', code);
  return url.href;
}

/** 브라우저에서 받아 쓰는 것. */
export interface RoomPage extends Pick<EventTarget, 'addEventListener'> {
  document: Pick<EventTarget, 'addEventListener'> & { readonly visibilityState: string };
  location: { readonly href: string };
  history: Pick<History, 'state' | 'replaceState'>;
}

/**
 * 방 연결을 이 페이지에 잇는다: 창이 보이는지를 방에 알리고, 인터넷이 돌아오면 바로 다시 잇고, 주소가 지금 방을 따라가게 한다.
 * 이 브라우저가 기억한 계정이 로그인 쿠키와 달라 끝났으면(account) fixAccount로 바로잡는다. 그대로면 retry()가 같은 까닭으로 또 끝난다.
 */
export function watchRoom(room: Pick<RoomLink, 'subscribe' | 'setVisible' | 'netBack'>, page: RoomPage, fixAccount: () => void): void {
  const seen = (): void => room.setVisible(page.document.visibilityState === 'visible');
  seen();
  page.document.addEventListener('visibilitychange', seen);
  page.addEventListener('online', () => room.netBack());
  room.subscribe((view) => {
    const url = roomUrl(page.location.href, view);
    if (url !== page.location.href) page.history.replaceState(page.history.state, '', url);
    if (view?.link.at === 'off' && view.link.why === 'account') fixAccount();
  });
}
