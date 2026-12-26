/** 이 모듈이 쓰는 document의 부분(시험에서 흉내 낸다). */
export interface FullscreenPage {
  readonly fullscreenEnabled: boolean;
  readonly fullscreenElement: Element | null;
  readonly documentElement: { requestFullscreen(options?: FullscreenOptions): Promise<void> };
}

/** navigator.keyboard(크롬·엣지만). */
export interface KeyboardLock {
  lock(keyCodes?: string[]): Promise<void>;
  unlock(): void;
}

/** 이 브라우저의 키보드 잠금(사파리·파이어폭스에는 없다). */
export const keyboardLock = (): KeyboardLock | undefined => (navigator as Navigator & { keyboard?: KeyboardLock }).keyboard;

/**
 * 문서 전체를 전체 화면으로 켜고 Esc를 페이지가 받게 한다(까닭은 fullscreen.ts). 랜딩의 「게임 시작」(site/main.ts)과 게임의 F가 같이 쓴다.
 * 사용자 입력 안에서 불러야 한다 — 요청은 부르는 그 순간에 나간다. 켜졌으면(이미 켜져 있었어도) 참, 지원하지 않거나 거절당했으면 거짓(던지지 않는다).
 */
export async function enterFullscreen(doc: FullscreenPage, keyboard?: KeyboardLock): Promise<boolean> {
  if (!doc.fullscreenEnabled) return false;
  if (doc.fullscreenElement !== null) return true;
  try {
    await doc.documentElement.requestFullscreen({ navigationUI: 'hide' });
  } catch {
    return false;
  }
  // 잠금을 거절하면 사파리처럼 Esc가 전체 화면부터 끈다.
  await keyboard?.lock(['Escape']).catch(() => {});
  return true;
}
