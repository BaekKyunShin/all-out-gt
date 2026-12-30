import { CAR_THUMB, carThumbUrl, carTintUrl } from '../../data/carThumbs';
import { tintPixels, unpackTint } from '../../data/carTint';
import { fetchPacked } from '../../render/core/packed';
import { h } from '../kit/dom';

const { width: WIDTH, height: HEIGHT } = CAR_THUMB;

/** 차마다 한 번만 받는다. 받지 못한 것은 다음에 다시 받게 잊는다. */
function once<T>(load: (id: string) => Promise<T>): (id: string) => Promise<T> {
  const kept = new Map<string, Promise<T>>();
  return (id) => {
    let got = kept.get(id);
    if (!got) {
      kept.set(id, (got = load(id)));
      got.catch(() => kept.delete(id));
    }
    return got;
  };
}

const photo = once(async (id) => {
  const img = new Image();
  img.src = carThumbUrl(id);
  await img.decode();
  return img;
});

const layers = once(async (id) => unpackTint(new Uint8Array(await fetchPacked(carTintUrl(id))), WIDTH));

function board(width: number, height: number): CanvasRenderingContext2D {
  const canvas = document.createElement('canvas');
  [canvas.width, canvas.height] = [width, height];
  return canvas.getContext('2d')!;
}

/** 입힌 차체를 올려 두는 판(하나를 돌려쓴다). */
let body: CanvasRenderingContext2D | undefined;

/** 그 차 · 그 색의 원래 크기 그림. 색 층을 받지 못하면 구워 둔 그림이고 whole이 거짓이다. */
async function compose(id: string, paint: number | undefined): Promise<{ image: CanvasImageSource; whole: boolean }> {
  const tint = paint === undefined ? undefined : layers(id).catch((e: unknown) => void console.warn(`${id}: 차 그림의 색 층을 받지 못했다`, e));
  const [stock, light] = [await photo(id), await tint];
  if (!light) return { image: stock, whole: paint === undefined };
  body ??= board(WIDTH, HEIGHT);
  body.putImageData(new ImageData(tintPixels(light, paint!), WIDTH, HEIGHT), 0, 0);
  const out = board(WIDTH, HEIGHT);
  out.drawImage(stock, 0, 0, WIDTH, HEIGHT);
  out.globalCompositeOperation = 'source-atop'; // 가장자리의 비침은 구워 둔 그림의 것을 지킨다
  out.drawImage(body.canvas, 0, 0);
  return { image: out.canvas, whole: true };
}

/** 보이는 크기에 맞춰 그린다. 캔버스를 CSS로 크게 줄이면 거칠어지므로 반씩 줄여 가며 옮긴다. */
function fit(el: HTMLCanvasElement, source: CanvasImageSource): void {
  const width = Math.min(WIDTH, Math.round(el.clientWidth * devicePixelRatio));
  if (width === 0) return; // 감춰져 있다: 보이면 크기가 바뀌어 다시 온다
  let from = source, w: number = WIDTH, ht: number = HEIGHT;
  while (w >= width * 2) {
    const half = board((w /= 2), (ht /= 2));
    half.drawImage(from, 0, 0, w, ht);
    from = half.canvas;
  }
  [el.width, el.height] = [width, Math.round((width * HEIGHT) / WIDTH)];
  el.getContext('2d')!.drawImage(from, 0, 0, el.width, el.height);
}

/** 받다 끊긴 그림을 다시 받아 보기까지 쉬는 시간(ms)과 횟수. */
const RETRY_MS = 3000;
const RETRIES = 3;

/** 크기가 바뀐 그림을 다시 그린다. 화면에서 떼어 낸 것은 그만 본다. */
const redraws = new WeakMap<Element, () => void>();
let sizes: ResizeObserver | undefined;
function watchSize(el: Element, redraw: () => void): void {
  redraws.set(el, redraw);
  sizes ??= new ResizeObserver((entries) => {
    for (const { target } of entries) {
      if (target.isConnected) redraws.get(target)?.();
      else sizes!.unobserve(target);
    }
  });
  try {
    sizes.observe(el, { box: 'device-pixel-content-box' }); // 배율이 다른 모니터로 창을 옮겨도 알린다
  } catch {
    sizes.observe(el); // 사파리
  }
}

/** 그 차에 색을 입힐 자료를 미리 받는다 — 색을 고르는 순간 큰 차와 작은 그림이 같이 바뀌게. 받지 못해도 조용히 넘어간다(고를 때 다시 받는다). */
export const prepareTint = (carId: string): Promise<void> => layers(carId).then(() => {}, () => {});

export interface CarPicture {
  readonly el: HTMLCanvasElement;
  /** 그 차 · 그 색(undefined = 기본 색)으로. 다 될 때까지 앞 그림을 둔다. 같은 것이면 아무 일도 없다. */
  set(carId: string, paint: number | undefined): void;
}

/**
 * 작은 차 그림(레이스 설정 · 차 고르기의 띠 · 친구 방 대기실): 구워 둔 옆모습의 차체에만 고른 색을 입힌다(src/data/carTint.ts).
 * 크기는 CSS가 정한다(가로세로 비는 그림과 같게 — 3 : 1). 지금 보이는 것은 data-shown에 적는다(「차 id」 또는 「차 id:색」).
 * 받다 끊기면 구워 둔 그림을 보이고 잠시 뒤 다시 받는다.
 * 그림을 도로 읽어 내지 않는다(toBlob · getImageData): 사생활 보호를 켠 브라우저가 읽은 그림을 흐트러뜨린다.
 */
export function carPicture(parent: Element, cls: string): CarPicture {
  const el = h('canvas', cls, parent);
  let want: string | undefined;
  let source: CanvasImageSource | undefined;
  watchSize(el, () => source && fit(el, source));
  const draw = async (key: string, carId: string, paint: number | undefined, retries: number): Promise<void> => {
    const got = await compose(carId, paint).catch(() => undefined);
    if (want !== key) return; // 그사이 다른 것을 골랐다
    el.hidden = !got; // 그림이 없는 차
    if (got) {
      source = got.image;
      fit(el, source);
      el.dataset.shown = got.whole ? key : carId;
      if (got.whole) return;
    }
    if (retries > 0) setTimeout(() => want === key && el.isConnected && void draw(key, carId, paint, retries - 1), RETRY_MS);
    else want = undefined; // 다시 부르면 처음부터
  };
  return {
    el,
    set(carId, paint) {
      const key = paint === undefined ? carId : `${carId}:${paint.toString(16).padStart(6, '0')}`;
      if (key === want) return;
      want = key;
      void draw(key, carId, paint, RETRIES);
    },
  };
}
