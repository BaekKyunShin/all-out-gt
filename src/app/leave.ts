/** 게임에서 나가면 가는 첫 페이지(랜딩). 개발 서버는 `/`가 게임이라 `/site/`(site/plugin.ts). */
export const HOME_URL = import.meta.env.DEV ? '/site/' : '/';

/**
 * 게임에서 나간 뒤에도 브라우저가 이 페이지를 통째로 간직할 때가 있다(뒤로 가기 캐시) — 그래픽 메모리까지. 랜딩에서 게임을 다시 시작하면 두 벌이 되어
 * 느려지므로, 간직되는 순간(화면은 이미 다른 페이지다) 내놓고 되돌아오면 새로 연다.
 */
export function releaseOnLeave(win: Pick<EventTarget, 'addEventListener'>, release: () => void, reload: () => void): void {
  const kept = (e: Event): boolean => (e as PageTransitionEvent).persisted;
  win.addEventListener('pagehide', (e) => kept(e) && release());
  win.addEventListener('pageshow', (e) => kept(e) && reload());
}
