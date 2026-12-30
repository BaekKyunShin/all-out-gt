import './kit/tokens.css';
import './kit/kit.css';
import './bootScreen.css';
import { keycap } from './kit/promptBar';

/**
 * 첫 화면 로딩(index.html의 #boot — 모양은 그 HTML과 <style>에 있다): JS가 돌기 전 첫 그림부터 그늘·로고·막대가 서서
 * 무거운 시작(장면 짓기·첫 프레임 — 주 스레드가 1~3초 멈춘다) 동안 빈 화면이 보이지 않는다. 막대는 transform 애니메이션이라 합성기가 돌린다.
 * 걷는 때는 이번 실행을 여는 길마다 다르다(App.ts bootEnd): 타이틀은 같은 자리에서 로고를 넘겨받고(handOffLogo) 막대는 장면이 밝아지기
 * 시작할 때까지 남는다. 다 걷으면 지우지 않고 숨겨 둔다 — 품질을 바꿔 다시 열기 직전에 다시 띄운다(다시 열린 페이지의 첫 그림과 같은 화면).
 * 상태는 요소의 class(is-bar 막대만 · is-out 걷는 중 · is-failed 시작하지 못했거나 멈췄다는 안내)와 hidden이다.
 *
 * 사진(#boot-art — 캔버스 바로 뒤·메뉴 아래)은 따로 걷는다: 메뉴로 시작하면 장면이 밝아지기 시작할 때(releaseArt — 그 전에 로딩 화면을
 * 걷어도 메뉴 뒤의 가림막으로 남는다), 바로 달리면 로딩 화면과 함께. 상태는 class(is-out 걷는 중 · is-late 서서히 나타남)와 hidden.
 */
export const BOOT_ID = 'boot';
/** 사진 자리(index.html — 없으면 건너뛴다). */
export const BOOT_ART_ID = 'boot-art';
/** 걷는 시간(ms) — index.html의 #boot·#boot-art transition과 같다. */
export const BOOT_FADE_MS = 300;
/** rAF가 돌지 않을 때(숨은 탭 · rAF를 쥔 캡처 스크립트) 이만큼(ms) 뒤에 시작한다. */
export const BOOT_FALLBACK_MS = 100;
/** 무거운 시작 전에 사진을 길어야 이만큼(ms) 기다린다(그 뒤에 오면 무거운 시작이 끝날 때 서서히 나타난다). */
export const ART_WAIT_MS = 250;

/** 안내의 한 줄: 글, 또는 누를 키(키캡과 그 키가 하는 일). */
export type BootLine = string | { keys: readonly string[]; label: string };

/** 안내에 붙는 단추 하나(권하지 않는 길). */
export interface BootAct {
  label: string;
  run(): void;
}

function bootLine(line: BootLine): HTMLElement {
  const el = document.createElement('span');
  el.className = typeof line === 'string' ? 'boot-sub' : 'boot-keys';
  if (typeof line === 'string') el.textContent = line;
  else {
    for (const k of line.keys) {
      keycap(el, k);
      el.append(' ');
    }
    el.append(line.label);
  }
  return el;
}

export class BootScreen {
  private readonly el: HTMLElement;
  private readonly art: HTMLElement | null;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private artTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(el: HTMLElement, art: HTMLElement | null = null) {
    this.el = el;
    this.art = art;
  }

  /**
   * 게임 스크립트가 돌기 시작했다: index.html의 오류 지킴이는 그 뒤의 오류를 보지 않는다(그 뒤는 main.ts가 fail로 알린다).
   * 지킴이가 이미 실패를 붙였으면 게임과 상관없는 창 오류였다(게임 스크립트는 돌았다) — 서 있는 로딩 화면으로 되돌린다.
   */
  running(): void {
    this.el.dataset.run = '1';
    if (!this.has('is-failed')) return;
    this.el.classList.remove('is-failed');
    this.idleStatus();
  }

  /**
   * 타이틀 로고가 같은 자리에 섰다: 로고와 배경판을 내주고 막대만 남긴다. 넘겨줬으면 true — 타이틀은 올라오는 연출 없이 바로 선다.
   * 이미 넘겨줬거나 걷는 중·숨었거나 시작하지 못했으면 false(타이틀은 평소 연출).
   */
  handOffLogo(): boolean {
    if (!this.standing || this.has('is-bar')) return false;
    this.el.classList.add('is-bar');
    return true;
  }

  /** 서서히 걷는다(남은 것 모두 — 로고·막대). 걷는 중·숨은 뒤·시작하지 못했으면 그대로. */
  finish(): void {
    if (!this.standing) return;
    this.el.classList.add('is-out');
    this.timer = setTimeout(() => this.hide(), BOOT_FADE_MS);
  }

  /**
   * 사진을 서서히 걷는다(장면이 밝아지기 시작할 때 — 길게 겹치면 구도가 다른 빨간 차 두 대가 이중 노출처럼 보인다). 로딩 화면은 그대로.
   * 걷는 중·숨은 뒤·시작하지 못했으면 그대로.
   */
  releaseArt(): void {
    const art = this.art;
    if (!art || art.hidden || art.classList.contains('is-out') || this.has('is-failed')) return;
    art.classList.add('is-out');
    this.artTimer = setTimeout(() => this.hideArt(), BOOT_FADE_MS);
  }

  /** 곧바로 숨긴다(hud=0 — 소개용 캡처에 남지 않게). 사진도. */
  drop(): void {
    this.hide();
    this.hideArt();
  }

  /** 처음 모습(그늘·로고·막대 + 사진)으로 다시 띄운다(품질을 바꿔 다시 열기 직전). */
  show(): void {
    this.stopTimer();
    this.el.classList.remove('is-bar', 'is-out', 'is-failed');
    this.el.hidden = false;
    this.idleStatus();
    this.showArt();
  }

  /**
   * 시작하지 못했다: 막대를 멈추고 그 자리에 안내. 숨었어도 다시 보인다. 문구는 HTML(상태 문구의 data-fail — 인라인 오류 지킴이와 같은 문구,
   * 까닭이 WebGL2를 못 쓰는 브라우저면 data-fail-webgl — 랜딩의 안내 시트와 같은 뜻: 새로 고침으로는 풀리지 않는다).
   */
  fail(reason?: 'webgl'): void {
    const { dataset } = this.status ?? {};
    this.tell((reason === 'webgl' ? dataset?.failWebgl : dataset?.fail)?.split('\n') ?? []);
  }

  /**
   * 막대 자리에 안내를 띄운다. 숨었어도 다시 보인다: 첫 줄은 무슨 일인가, 나머지 줄(.boot-sub · 누를 키면 .boot-keys)은 어떻게 하나 — 읽어 주는 글은 줄바꿈 그대로다.
   * act가 있으면 그 아래 단추 하나(한 번만 듣는다). 권하지 않는 길이라 포커스해 두지 않는다 — 글을 읽지 않고 친 Enter로 열리지 않게. 되돌리는 것은 show.
   */
  tell([lead, ...rest]: readonly BootLine[], act?: BootAct): void {
    this.stopTimer();
    // 사진은 둔다(안내는 그늘이 가장 진한 막대 자리).
    this.showArt();
    this.el.classList.remove('is-bar', 'is-out');
    this.el.classList.add('is-failed');
    this.el.hidden = false;
    const status = this.status;
    if (!status || typeof lead !== 'string') return;
    status.dataset.idle ??= status.textContent ?? '';
    status.replaceChildren(
      lead,
      ...rest.flatMap((line) => ['\n', bootLine(line)]),
    );
    if (!act) return;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'boot-act';
    button.textContent = act.label;
    button.addEventListener('click', () => act.run(), { once: true });
    status.append(button);
  }

  private get status(): HTMLElement | null {
    return this.el.querySelector<HTMLElement>('.boot-status');
  }

  /** 상태 문구를 처음 문구(HTML에 있던 것 — 바꾼 쪽이 data-idle에 남겼다)로. */
  private idleStatus(): void {
    const status = this.status;
    if (status?.dataset.idle !== undefined) status.textContent = status.dataset.idle;
  }

  /** 서 있다(걷는 중·숨음·시작 못 함이 아니다). */
  private get standing(): boolean {
    return !this.el.hidden && !this.has('is-out') && !this.has('is-failed');
  }

  private has(name: string): boolean {
    return this.el.classList.contains(name);
  }

  private hide(): void {
    this.stopTimer();
    this.el.classList.remove('is-bar', 'is-out');
    this.el.hidden = true;
  }

  private stopTimer(): void {
    if (this.timer !== undefined) clearTimeout(this.timer);
    this.timer = undefined;
  }

  /** 사진을 다시 세운다: 숨었으면 0.2초에 서서히(다시 보이면 CSS 애니메이션이 처음부터 돈다), 빠지던 중이면 멈춘다. 서 있었으면 그대로. */
  private showArt(): void {
    const art = this.art;
    if (!art) return;
    this.stopArtTimer();
    art.classList.remove('is-out');
    if (!art.hidden) return;
    art.classList.add('is-late');
    art.hidden = false;
  }

  private hideArt(): void {
    const art = this.art;
    if (!art) return;
    this.stopArtTimer();
    art.classList.remove('is-out');
    art.hidden = true;
  }

  private stopArtTimer(): void {
    if (this.artTimer !== undefined) clearTimeout(this.artTimer);
    this.artTimer = undefined;
  }
}

const screens = new WeakMap<HTMLElement, BootScreen>();

/** 이 문서의 로딩 화면(없으면 — 개발용 lab 페이지·시험 — undefined). 같은 요소면 늘 같은 것. */
export function bootScreen(doc: Document = document): BootScreen | undefined {
  const el = doc.getElementById(BOOT_ID);
  if (!el) return undefined;
  let s = screens.get(el);
  if (!s) screens.set(el, (s = new BootScreen(el, doc.getElementById(BOOT_ART_ID))));
  return s;
}

/**
 * 게임 CSS(styles/global.css)가 이 문서에 입혀졌는가. 게임 스크립트는 CSS를 받거나 받지 못한 뒤에야 돌므로 그때 물으면 정확하다.
 * 받지 못했다는 오류를 기다리지 않는 까닭: 사파리는 그 오류보다 스크립트를 먼저 돌린다.
 */
export const gameStyled = (doc: Document = document): boolean => (doc.defaultView ?? window).getComputedStyle(doc.documentElement).getPropertyValue('--panel-strong') !== '';

export interface PaintClock {
  raf(cb: () => void): unknown;
  timeout(cb: () => void, ms: number): unknown;
}

const browserClock: PaintClock = {
  raf: (cb) => requestAnimationFrame(cb),
  timeout: (cb, ms) => setTimeout(cb, ms),
};

export interface AfterPaintOptions {
  /** 시계(시험은 흉내). 기본은 브라우저의 rAF·setTimeout. */
  clock?: PaintClock;
  /** rAF가 돌지 않을 때 이만큼(ms) 뒤에. 기본 BOOT_FALLBACK_MS. */
  fallbackMs?: number;
  /** 이것이 끝난(풀리거나 거절된) 뒤의 다음 그림을 기다린다(예: artReady). */
  gate?: PromiseLike<unknown>;
}

/**
 * fn을 다음 그림 뒤에 한 번 부른다: 그 그림에 로딩 화면이 먼저 서고 막대 애니메이션이 합성기에 올라간 뒤에 무거운 시작을 한다
 * (같은 프레임의 rAF 다음 작업 — 그 프레임을 그린 뒤). rAF가 돌지 않으면(숨은 탭 · rAF를 쥔 캡처 스크립트) fallbackMs 뒤에. 먼저 온 쪽 한 번.
 * gate가 있으면 그것이 끝난(풀리거나 거절된) 뒤의 다음 그림을 기다린다 — 사진(artReady)이 무거운 시작 전에 그려진다
 * (그 동안 도착하면 주 스레드가 멈춰 그려지지 않는다).
 */
export function afterFirstPaint(fn: () => void, { clock = browserClock, fallbackMs = BOOT_FALLBACK_MS, gate }: AfterPaintOptions = {}): void {
  let done = false;
  const run = (): void => {
    if (done) return;
    done = true;
    fn();
  };
  const afterPaint = (): void => {
    clock.raf(() => clock.timeout(run, 0));
    clock.timeout(run, fallbackMs);
  };
  if (gate) gate.then(afterPaint, afterPaint);
  else afterPaint();
}

/**
 * 사진을 그릴 준비가 되면(decode) 풀리는 약속 — 길어야 ms까지. 못 받거나 깨졌어도 풀린다(거절하지 않는다).
 * 사진 자리가 없거나(개발용 lab 페이지) decode가 없는 브라우저면 곧바로.
 */
export function artReady(img: { decode?(): Promise<void> } | null | undefined, ms = ART_WAIT_MS, clock: Pick<PaintClock, 'timeout'> = browserClock): Promise<void> {
  if (typeof img?.decode !== 'function') return Promise.resolve();
  const decoding = img.decode();
  return new Promise<void>((resolve) => {
    const done = (): void => resolve();
    clock.timeout(done, ms);
    decoding.then(done, done);
  });
}
