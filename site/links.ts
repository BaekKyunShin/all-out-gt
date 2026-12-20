/**
 * 게임으로 가는 링크에 지난번 차를 붙인다.
 * 주소에 옵션이 하나라도 붙은 게임 링크(`/play/?track=coast`)는 메뉴를 건너뛰고 바로 레이스를 시작하는데
 * (src/app/App.ts skipsMenu), 그때는 저장된 차가 아니라 주소의 차를 쓴다. 차가 없으면 게임 기본 차가 서므로
 * 다시 온 사람에게는 지난번 차를 붙여 준다. 옵션 없는 `/play/`는 메뉴가 지난 설정을 그대로 보여 주니 건드리지 않는다.
 */
export function withLastCar(href: string, carId: string | undefined): string {
  if (!carId) return href;
  const url = new URL(href);
  if (!url.pathname.startsWith('/play/') || !hasOptions(url) || url.searchParams.has('car')) return href;
  url.searchParams.set('car', carId);
  return url.href;
}

/** 메뉴 없이 바로 시작할 때 주소에 차가 없으면 게임이 세우는 차(src/app/Game.ts). */
const DIRECT_DEFAULT_CAR = 'porsche-911-gt3-rs';

/** 이 링크를 누르면 처음 화면에 서는 차(미리 받을 모델). 모르면 undefined — 받는 쪽이 메뉴 기본 차로 채운다. */
export function firstCar(href: string, lastCar: string | undefined): string | undefined {
  const url = new URL(withLastCar(href, lastCar));
  return url.searchParams.get('car') ?? (hasOptions(url) ? DIRECT_DEFAULT_CAR : lastCar);
}

/** 메뉴를 건너뛰게 하지 않는 키: 전체 화면 표시(fullscreen=1, 시작 버튼) · 처음 화면(screen=account — 스크립트가 없을 때 로그인 단추가 가는 곳). */
const MENU_KEYS: ReadonlySet<string> = new Set(['fullscreen', 'screen']);

/** 레이스 옵션이 붙었는가. MENU_KEYS는 옵션이 아니다 — 그것만 있으면 메뉴로 간다. */
function hasOptions(url: URL): boolean {
  return [...url.searchParams.keys()].some((k) => !MENU_KEYS.has(k));
}
