import { CARS } from '../src/data/cars';
import type { Device } from './device';

/** 처음 온 사람의 차(src/save/store.ts defaultSave와 같은 값). */
const DEFAULT_CAR = 'lamborghini-aventador-svj';
const CAR_IDS = new Set(CARS.map((c) => c.id));

const done = new Set<string>();
/** 미리 받은 차 모델(한 대에 1.5~6.7MB). */
const warmed = new Set<string>();
const MAX_WARM_CARS = 2;

function prefetch(href: string, as?: string): void {
  if (done.has(href)) return;
  done.add(href);
  const link = document.createElement('link');
  link.rel = 'prefetch';
  link.href = href;
  if (as) link.as = as;
  document.head.append(link);
}

const speculation = typeof HTMLScriptElement !== 'undefined' && HTMLScriptElement.supports?.('speculationrules');

/**
 * 데스크톱에서만 부른다(휴대폰은 게임을 열지 않으니 받을 까닭이 없다).
 * - 크롬·엣지: 게임 링크(/play/…)에 손이 가면 브라우저가 게임 페이지를 미리 받는다(speculation rules, moderate).
 * - 모두: 페이지가 다 뜨고 한가할 때 게임 첫 화면의 JS·CSS(빌드가 #game-assets에 적는다)를 받아 둔다.
 */
export function prefetchGame(device: Device): void {
  if (device.saveData) return;
  if (speculation) {
    const s = document.createElement('script');
    s.type = 'speculationrules';
    s.textContent = JSON.stringify({ prefetch: [{ where: { href_matches: '/play/*' }, eagerness: 'moderate' }] });
    document.head.append(s);
  }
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

/**
 * 시작 버튼에 손이 오래(200ms) 머물렀을 때: 첫 화면에 서는 차 모델(1.5~6.7MB)을 받아 둔다.
 * 링크에 차가 정해져 있으면 그 차, 아니면 지난번 차, 처음이면 기본 차. 게임이 아는 차만, 한 페이지에서 두 대까지.
 */
export function warmGame(carId: string | undefined, device: Device): void {
  if (device.saveData) return;
  if (!speculation) prefetch('/play/', 'document');
  const id = carId && CAR_IDS.has(carId) ? carId : DEFAULT_CAR;
  // 차고 카드를 훑기만 해도 모델을 줄줄이 받지 않게, 한 페이지에서 두 대까지만.
  if (warmed.size >= MAX_WARM_CARS && !warmed.has(id)) return;
  warmed.add(id);
  prefetch(`/assets/cars/${id}.glb`, 'fetch');
}
