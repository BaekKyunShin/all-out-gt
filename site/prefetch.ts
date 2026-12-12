import type { Device } from './device';

/** 처음 온 사람의 차(src/save/store.ts defaultSave와 같은 값). */
const DEFAULT_CAR = 'lamborghini-aventador-svj';

const done = new Set<string>();

function prefetch(href: string, as?: string): void {
  if (done.has(href)) return;
  done.add(href);
  const link = document.createElement('link');
  link.rel = 'prefetch';
  link.href = href;
  if (as) link.as = as;
  document.head.append(link);
}

/** 게임 첫 화면의 JS·CSS(빌드가 #game-assets에 적는다). 페이지가 다 뜨고 브라우저가 한가할 때 받는다. */
export function prefetchGame(device: Device): void {
  if (device.saveData) return;
  let list: string[] = [];
  try {
    list = JSON.parse(document.getElementById('game-assets')?.textContent ?? '[]') as string[];
  } catch {
    return;
  }
  if (!list.length) return;
  const go = (): void => {
    for (const href of list) prefetch(href, href.endsWith('.css') ? 'style' : 'script');
  };
  const idle = (): void => {
    if ('requestIdleCallback' in window) requestIdleCallback(go, { timeout: 4000 });
    else setTimeout(go, 1500);
  };
  if (document.readyState === 'complete') idle();
  else addEventListener('load', idle, { once: true });
}

/** 시작 버튼에 손이 갔을 때: 게임 페이지와 첫 화면에 서는 차 모델(지난번 차, 처음이면 기본 차)을 받아 둔다. */
export function warmGame(carId: string | undefined): void {
  prefetch('/play/', 'document');
  const id = carId && /^[a-z0-9-]+$/.test(carId) ? carId : DEFAULT_CAR;
  prefetch(`/assets/cars/${id}.glb`, 'fetch');
}
