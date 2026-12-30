import { DefaultLoadingManager, ImageLoader, Texture } from 'three';
import { askAgain } from '../../core/askAgain';

let pending = false;
DefaultLoadingManager.onStart = () => {
  pending = true;
};
DefaultLoadingManager.onLoad = () => {
  pending = false;
};

/** three의 로더로 받는 중인 그림·모델이 있다(워커가 받는 알프스 자료는 세지 않는다 — 장면의 loaded가 알린다). */
export const loadsPending = (): boolean => pending;

const late = new Set<Promise<unknown>>();

/**
 * 서킷 배경에 늦게 붙는 것(나무·관중·소품·사진 외벽…)을 센다: 다 붙어야 장면이 다 선 것이다(TrackScene.loaded).
 * 세지 않으면 이미 열린 화면에서 나무가 튀어나오거나 벽이 사진으로 바뀐다. 받아서 붙이는 데까지의 약속을 넘긴다. 그대로 돌려준다.
 */
export function sceneLoad<T>(work: Promise<T>): Promise<T> {
  late.add(work);
  const drop = (): void => void late.delete(work);
  work.then(drop, drop);
  return work;
}

/** 끝내 받지 못한 사진과 그 주소. */
const lost = new WeakMap<Texture, string>();

function fill(t: Texture, url: string): void {
  lost.delete(t);
  const work = askAgain(() => new ImageLoader().loadAsync(url)).then((image) => {
    t.image = image;
    t.needsUpdate = true;
  });
  sceneLoad(work).catch(() => lost.set(t, url));
}

/** 사진 한 장을 바로 쓸 수 있는 텍스처로 돌려주고(그림은 오는 대로 들어간다) 장면에 늦게 붙는 것으로 센다. */
export function sceneTexture(url: string): Texture {
  const t = new Texture();
  fill(t, url);
  return t;
}

/** 담아 두고 나눠 쓰는 사진을 다시 꺼낼 때: 끝내 받지 못했던 것이면 같은 텍스처에 다시 받는다 — 그것을 쥔 재질이 모두 되살아난다. */
export function refill(t: Texture): Texture {
  const url = lost.get(t);
  if (url !== undefined) fill(t, url);
  return t;
}

export const sceneLoadsPending = (): boolean => late.size > 0;

/** 지금 받는 것과 그사이 새로 받기 시작한 것까지 모두 끝나면 풀린다(실패한 것도 끝난 것이다 — 던지지 않는다). */
export async function sceneLoadsDone(): Promise<void> {
  while (late.size > 0) await Promise.allSettled([...late]);
}
