import { carModelFile } from '../src/data/carFiles';
import { CARS } from '../src/data/cars';
import type { Device } from './device';

/** 처음 온 사람의 차(src/save/store.ts defaultSave와 같은 값). */
const DEFAULT_CAR = 'lamborghini-aventador-svj';
const CAR_IDS = new Set(CARS.map((c) => c.id));

const done = new Set<string>();
/** 미리 받은 차 모델(한 대에 0.9~3.6MB). */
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

/**
 * 게임 페이지 미리 받기 규칙(speculation rules)은 https에서만 붙인다: WebKit(Playwright)은 http 주소(로컬 미리보기·개발 서버)의 미리 받기를
 * 거절하며 콘솔 오류를 남겨, 랜딩의 「오류 없이 열린다」 E2E가 누르는 때에 따라 깨졌다(2026-12-20). 배포는 https라 그대로다.
 */
export function speculationAllowed(supports: boolean, protocol: string): boolean {
  return supports && protocol === 'https:';
}

const speculation =
  typeof HTMLScriptElement !== 'undefined' && speculationAllowed(!!HTMLScriptElement.supports?.('speculationrules'), location.protocol);

/**
 * 데스크톱에서만 부른다(휴대폰은 게임을 열지 않으니 받을 까닭이 없다).
 * - 규칙을 아는 브라우저(크롬·엣지 등) + https: 게임 링크(/play/…)에 손이 가면 브라우저가 게임 페이지를 미리 받는다(speculation rules, moderate).
 *   그 밖에는 시작 버튼에 손이 머물 때 <link rel=prefetch>로 받는다(warmGame).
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
 * 시작 버튼에 손이 오래(200ms) 머물렀을 때: 첫 화면에 서는 차 모델(0.9~3.6MB)을 받아 둔다.
 * 링크에 차가 정해져 있으면 그 차, 아니면 지난번 차, 처음이면 기본 차. 게임이 아는 차만, 한 페이지에서 두 대까지.
 */
export function warmGame(carId: string | undefined, device: Device): void {
  if (device.saveData) return;
  if (!speculation) prefetch('/play/', 'document');
  const id = carId && CAR_IDS.has(carId) ? carId : DEFAULT_CAR;
  // 차고 카드를 훑기만 해도 모델을 줄줄이 받지 않게, 한 페이지에서 두 대까지만.
  if (warmed.size >= MAX_WARM_CARS && !warmed.has(id)) return;
  warmed.add(id);
  prefetch(`/${carModelFile(id)}`, 'fetch');
}
