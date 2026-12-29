import { assetUrl } from '../src/core/assetUrl';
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

/** 미리 받은 게임 HTML을 이만큼(ms)만 쓴다. 더 오래 두면 그사이 게임이 새로 배포됐을 때 없어진 파일을 가리킨다. */
export const HOLD_MS = 60_000;
/** 답이 이만큼(ms) 없으면 끊는다 — 멈춘 요청을 다음 누름이 다시 쓰지 않게. */
const PAGE_MS = 8000;

/** 게임 HTML(`/play/`) — 「게임 시작」이 이 문서에 세운다(site/handover.ts). 손을 올렸을 때 미리 받아 누를 때 쓴다. */
export class GamePages {
  private readonly fetchFn: typeof fetch;
  private readonly now: () => number;
  private held: { at: number; html: Promise<string> } | undefined;

  constructor(fetchFn: typeof fetch = (...a) => fetch(...a), now: () => number = () => performance.now()) {
    this.fetchFn = fetchFn;
    this.now = now;
  }

  get(): Promise<string> {
    if (this.held && this.now() - this.held.at < HOLD_MS) return this.held.html;
    const html = this.read();
    this.held = { at: this.now(), html };
    html.catch(() => {
      if (this.held?.html === html) this.held = undefined;
    });
    return html;
  }

  private async read(): Promise<string> {
    const answer = await this.fetchFn('/play/', { signal: AbortSignal.timeout(PAGE_MS) });
    if (!answer.ok) throw new Error(`게임 페이지를 받지 못했다: ${answer.status}`);
    return answer.text();
  }
}

export const gamePages = new GamePages();

/**
 * 데스크톱에서만 부른다(휴대폰은 게임을 열지 않으니 받을 까닭이 없다): 페이지가 다 뜨고 한가할 때 게임 첫 화면의 JS·CSS(빌드가 #game-assets에
 * 적는다)를 받아 둔다.
 */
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

/**
 * 시작 버튼에 손이 오래(200ms) 머물렀을 때: 게임 HTML과 첫 화면에 서는 차 모델(0.9~3.6MB)을 받아 둔다.
 * 링크에 차가 정해져 있으면 그 차, 아니면 지난번 차, 처음이면 기본 차. 게임이 아는 차만, 한 페이지에서 두 대까지.
 */
export function warmGame(carId: string | undefined, device: Device): void {
  if (device.saveData) return;
  gamePages.get().catch(() => {}); // 못 받았으면 누를 때 다시
  const id = carId && CAR_IDS.has(carId) ? carId : DEFAULT_CAR;
  // 차고 카드를 훑기만 해도 모델을 줄줄이 받지 않게, 한 페이지에서 두 대까지만.
  if (warmed.size >= MAX_WARM_CARS && !warmed.has(id)) return;
  warmed.add(id);
  prefetch(assetUrl(carModelFile(id)), 'fetch');
}
