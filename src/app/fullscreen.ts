import { isTyping } from '../ui/kit/focusNav';

/**
 * 전체 화면(F 키 · 메뉴 조작 안내 줄). 문서 전체(캔버스 + HUD·메뉴)를 전체 화면으로 띄운다.
 *
 * Esc는 게임의 일시정지 키인데 브라우저도 Esc로 전체 화면을 끈다. 그래서:
 * - 크롬·엣지: 켤 때 키보드 잠금(Keyboard Lock)으로 Esc를 게임이 받는다 → Esc는 그대로 일시정지.
 *   전체 화면을 나가려면 F 또는 Esc를 길게(브라우저가 화면 위에 직접 안내한다).
 * - 사파리·파이어폭스(잠금 없음): Esc를 누르면 브라우저가 먼저 끈다 → 'browserexit'를 알리고(pageGuard가 레이스를
 *   멈춘다), 바로 뒤따라 오는 같은 Esc는 삼킨다(멈추자마자 일시정지 화면의 Esc = 계속하기로 풀리지 않게).
 * 브라우저 규칙상 사용자 입력(키·클릭) 안에서만 켤 수 있다. 아이폰 사파리처럼 지원하지 않으면 켜지 않는다(안내도 숨긴다).
 */

/** 이 모듈이 쓰는 document의 부분(시험에서 흉내 낸다). */
export interface FullscreenDoc extends Pick<EventTarget, 'addEventListener' | 'removeEventListener'> {
  readonly fullscreenEnabled: boolean;
  readonly fullscreenElement: Element | null;
  readonly documentElement: { requestFullscreen(options?: FullscreenOptions): Promise<void> };
  exitFullscreen(): Promise<void>;
}

/** navigator.keyboard(크롬·엣지만). */
export interface KeyboardLock {
  lock(keyCodes?: string[]): Promise<void>;
  unlock(): void;
}

/** 브라우저가 Esc로 전체 화면을 끈 뒤 이 시간(ms) 안에 오는 Esc는 같은 누름으로 보고 삼킨다. */
export const ESC_SWALLOW_MS = 400;

export class FullscreenControl extends EventTarget {
  private readonly doc: FullscreenDoc;
  private readonly keyboard: KeyboardLock | undefined;
  private readonly now: () => number;
  /** 우리가 exitFullscreen을 불러 끄는 중(그 해제는 브라우저 해제가 아니다). */
  private exiting = false;
  /** 브라우저가 스스로 전체 화면을 끈 시각(없으면 -Infinity). */
  private browserLeftAt = Number.NEGATIVE_INFINITY;

  constructor(doc: FullscreenDoc, keyboard?: KeyboardLock, now: () => number = () => performance.now()) {
    super();
    this.doc = doc;
    this.keyboard = keyboard;
    this.now = now;
    doc.addEventListener('fullscreenchange', () => this.onChange());
  }

  get supported(): boolean {
    return this.doc.fullscreenEnabled === true;
  }

  get active(): boolean {
    return this.doc.fullscreenElement !== null;
  }

  /** 켜져 있으면 끄고, 꺼져 있으면 켠다. 거절·실패는 조용히 넘긴다(화면은 그대로). */
  async toggle(): Promise<void> {
    if (!this.supported) return;
    if (!this.active) return this.enter();
    try {
      this.exiting = true;
      await this.doc.exitFullscreen();
    } catch {
      this.exiting = false;
    }
  }

  /** 꺼져 있으면 켠다(이미 켜져 있으면 그대로). 사용자 입력 안에서 불러야 한다 — 거절·실패는 조용히 넘긴다. */
  async enter(): Promise<void> {
    if (!this.supported || this.active) return;
    try {
      await this.doc.documentElement.requestFullscreen({ navigationUI: 'hide' });
      await this.keyboard?.lock(['Escape']);
    } catch {
      // 사용자 입력 없이 부름·이미 바뀜·잠금 거절: 화면은 그대로 두고 다음 누름에 다시 시도한다.
    }
  }

  /** 브라우저가 Esc로 전체 화면을 끈 직후 뒤따라 온 그 Esc인가(일시정지·뒤로로 치지 않는다). */
  swallowsEsc(e: { code: string; timeStamp: number }): boolean {
    return e.code === 'Escape' && e.timeStamp - this.browserLeftAt <= ESC_SWALLOW_MS;
  }

  private onChange(): void {
    if (this.active) return;
    this.keyboard?.unlock();
    const byBrowser = !this.exiting;
    this.exiting = false;
    if (!byBrowser) return;
    this.browserLeftAt = this.now();
    this.dispatchEvent(new Event('browserexit'));
  }
}

/**
 * 랜딩의 게임 시작 버튼으로 온 사람(주소 fullscreen=1): 타이틀에서 처음 시작할 때(그 키·클릭 안에서) 전체 화면을 켠다.
 * 페이지가 바뀌면 전체 화면이 풀리고 사용자 입력 없이는 켤 수 없어서, 랜딩의 클릭을 그대로 넘겨받지 못한다.
 * 한 번만 — 뒤에 꺼서 타이틀로 돌아와 다시 시작해도 켜지 않는다. 그 전에 F로 직접 켜고 껐으면 그 뜻을 따른다.
 */
export class StartFullscreen {
  private readonly control: Pick<FullscreenControl, 'enter'>;
  private pending: boolean;

  constructor(control: Pick<FullscreenControl, 'enter'>, wanted: boolean) {
    this.control = control;
    this.pending = wanted;
  }

  /** 타이틀에서 시작했다(사용자 입력 안에서 부른다). */
  onStart(): void {
    if (!this.pending) return;
    this.pending = false;
    void this.control.enter();
  }

  /** 사람이 F로 직접 켜고 껐다. */
  cancel(): void {
    this.pending = false;
  }
}

/** keydown이 전체 화면 키(F)인가: 꾹 누른 반복·조합키(⌘F 찾기 등)·글을 쓰는 칸(메뉴와 같은 기준 isTyping)은 아니다. */
export function isFullscreenKey(e: {
  code: string;
  repeat: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  target: unknown;
}): boolean {
  return e.code === 'KeyF' && !e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey && !isTyping(e);
}

/**
 * F(메뉴·레이스 어디서나): 전체 화면 켜고 끄기. 창의 캡처 단계에서 먼저 받아 다른 키 처리(시네마틱 건너뛰기 등)로 넘기지 않는다.
 * 브라우저가 Esc로 전체 화면을 끈 직후 뒤따라 온 그 Esc도 여기서 삼킨다(방금 멈춘 레이스가 일시정지 화면의 Esc로 바로 풀리지 않게).
 * 글을 쓰는 칸의 F는 글자라 넘긴다(isFullscreenKey). F를 받으면 toggle을 부른다(App은 StartFullscreen도 거둔다).
 * 돌려주는 함수를 부르면 그만 듣는다(시험).
 */
export function listenFullscreenKeys(
  win: Pick<EventTarget, 'addEventListener' | 'removeEventListener'>,
  control: FullscreenControl,
  toggle: () => void = () => void control.toggle(),
): () => void {
  const onKey = (ev: Event): void => {
    const e = ev as KeyboardEvent;
    if (control.swallowsEsc(e)) {
      e.preventDefault();
      e.stopImmediatePropagation();
      return;
    }
    if (!control.supported || !isFullscreenKey(e)) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    toggle();
  };
  win.addEventListener('keydown', onKey, { capture: true });
  return () => win.removeEventListener('keydown', onKey, { capture: true });
}
