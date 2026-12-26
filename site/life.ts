/**
 * 랜딩의 수명. 「게임 시작」을 누르면 이 문서가 그대로 게임이 되므로(site/handover.ts), 랜딩이 이 문서에 건 것과 도는 것을 모두 거두어야 게임이 혼자 돈다.
 * - 창 · 문서에 거는 리스너: 누가 걸든(랜딩 코드 · GSAP · Lenis) 저절로 거둔다(아래). GSAP는 스스로 다 거두지 않는다(3.15.1 — 휠 둘 · 스크롤 하나).
 * - 관찰자 · 타이머 · GSAP의 시계: `onEnd(정리하는 함수)`. matchMedia에 거는 것: `{ signal: alive }`.
 * 랜딩의 요소에 건 것은 요소와 함께 사라지므로 그대로 둔다. 빠뜨린 것은 e2e/site.spec.ts가 잡는다(`/play/`를 바로 연 것과 견준다).
 *
 * GSAP는 불러올 때부터 리스너를 건다 → 이 모듈은 site/main.ts의 첫 import여야 한다.
 */
const life = new AbortController();

export const alive: AbortSignal = life.signal;

/** 랜딩이 끝날 때 한 번 부른다(건 차례대로). */
export function onEnd(fn: () => void): void {
  alive.addEventListener('abort', fn, { once: true });
}

export function endLanding(): void {
  life.abort();
}

/** 여기에 거는 리스너에 랜딩의 수명을 붙인다(따로 준 signal이 있으면 그것을 따른다). 랜딩이 끝나면 원래대로. */
export function tieListeners(on: EventTarget): void {
  const add = on.addEventListener;
  on.addEventListener = (type, fn, options): void => {
    add.call(on, type, fn, { signal: alive, ...(typeof options === 'object' ? options : { capture: options }) });
  };
  onEnd(() => delete (on as Partial<EventTarget>).addEventListener);
}

if (typeof document !== 'undefined') for (const on of [window, document, document.documentElement, document.body]) tieListeners(on);
