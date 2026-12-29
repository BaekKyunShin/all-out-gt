import '../kit/tokens.css';
import './controls.css';
import { FULLSCREEN_LABEL, RETRY_LABEL } from '../copy';
import { h } from './dom';

/** 조작 안내 배치: 끔 · 가운데에 크게(카운트다운) · 아래(달리는 중) · 아래에 지금 누를 키만(막혔을 때 · 거꾸로 달릴 때). */
export type HintLayout = 'off' | 'big' | 'normal' | 'stuck' | 'wrong';

export interface KeyHint {
  keys: readonly string[];
  label: string;
  /** 주행 안내에서 설명 위에 작게 얹을 label의 앞부분(한 줄로 쓰면 1280×720에서 줄이 넘친다). */
  lead?: string;
}

/** 주행 안내 위 줄: 운전에 쓰는 키(크게). 설명은 처음 하는 사람도 아는 말로. */
export const DRIVE_HINTS: readonly KeyHint[] = [
  { keys: ['↑'], label: '가속' },
  { keys: ['↓'], label: '브레이크·후진' },
  { keys: ['←', '→'], label: '방향 전환' },
  { keys: ['Space'], label: '누르는 동안 드리프트', lead: '누르는 동안' },
  { keys: ['Shift'], label: '드리프트로 채우는 부스트', lead: '드리프트로 채우는' },
];

/** Esc가 하는 일: 혼자면 일시정지, 친구 방은 멈출 수 없어 포기뿐이다. */
const PAUSE_LABEL = '일시정지', QUIT_LABEL = '레이스 포기';

/** 주행 안내 아래 줄: 나머지 키(작게). */
export const OTHER_HINTS: readonly KeyHint[] = [
  { keys: ['C'], label: '시점 바꾸기' },
  { keys: ['R'], label: '트랙으로 복귀' },
  { keys: ['Esc'], label: PAUSE_LABEL },
  { keys: ['H'], label: '안내 숨기기' },
];

/** 막혔거나 거꾸로 달릴 때 누를 키. */
const RECOVER: KeyHint = OTHER_HINTS.find((k) => k.keys[0] === 'R')!;
const HELP_HINTS: Readonly<Record<'stuck' | 'wrong', readonly KeyHint[]>> = { stuck: [RECOVER, { keys: ['↓'], label: '후진' }], wrong: [RECOVER] };

/** 전체 화면(F). 지원하는 브라우저에서만 주행 안내 아래 줄 끝에 붙인다(일시정지 화면은 조작 안내 줄 끝 칸에 따로 있다). */
export const FULLSCREEN_HINT: KeyHint = { keys: ['F'], label: FULLSCREEN_LABEL.off };

/** 일시정지 화면에만 더 보여 주는 키. */
export const EXTRA_HINTS: readonly KeyHint[] = [
  { keys: ['1', '2', '3'], label: '낮·노을·밤' },
  { keys: ['4', '5', '6', '7'], label: '맑음·비·안개·눈' },
  { keys: ['[', ']'], label: '차 바꾸기' },
  { keys: ['T'], label: '주행 보조' },
  { keys: ['H'], label: '주행 중 조작 안내' },
];

/** 일시정지 화면 전체 목록(주행 안내의 H 대신 EXTRA_HINTS의 H). */
export const PAUSE_HINTS: readonly KeyHint[] = [...DRIVE_HINTS, ...OTHER_HINTS.filter((k) => k.keys[0] !== 'H'), ...EXTRA_HINTS];

/** 키캡 하나(또는 여럿) + 짧은 설명 묶음 한 칸. */
function keycapItem(hint: KeyHint): HTMLElement {
  const item = h('span', 'keys__item');
  for (const k of hint.keys) h('kbd', `keys__cap${k.length > 2 ? ' is-wide' : ''}`, item, k);
  const label = h('span', 'keys__label', item);
  if (hint.lead) h('span', 'keys__lead', label, hint.lead);
  label.append(hint.label.slice(hint.lead?.length ?? 0));
  return item;
}

/** 키캡(메뉴 조작 안내 줄의 .k-key와 같은 모양) + 짧은 설명 묶음을 parent에 붙인다. */
export function keycaps(parent: HTMLElement, hints: readonly KeyHint[], cls = ''): HTMLElement {
  const row = h('div', `keys ${cls}`.trim(), parent);
  for (const hint of hints) row.appendChild(keycapItem(hint));
  return row;
}

/** 주행 조작 안내: 아래 가운데 흑연 판 위 키캡 두 줄(운전 키는 크게, 나머지는 작게). 보일지는 Game이 정한다(매 레이스 출발 무렵·H). */
export class ControlsHint {
  private readonly root: HTMLElement;
  private readonly sub: HTMLElement;
  private retry: HTMLElement | null = null;
  private retryKey: string | undefined;
  private readonly esc: Element;
  /** F의 이름(전체 화면을 지원하지 않으면 없다). */
  private readonly full: Element | undefined;
  /** 지금 누를 키만 놓는 줄(처음 막혔을 때 만든다). */
  private help: { layout: HintLayout; row: HTMLElement } | undefined;
  private shown = false;

  /** fullscreen: 이 브라우저가 전체 화면을 지원하는가(아니면 F 안내를 넣지 않는다). */
  constructor(parent: HTMLElement, opts: { fullscreen?: boolean } = {}) {
    this.root = h('div', 'ctl-hint', parent);
    this.root.setAttribute('aria-label', '조작 안내');
    keycaps(this.root, DRIVE_HINTS, 'keys--main');
    this.sub = keycaps(this.root, opts.fullscreen ? [...OTHER_HINTS, FULLSCREEN_HINT] : OTHER_HINTS, 'keys--sub');
    this.esc = this.sub.children[OTHER_HINTS.findIndex((k) => k.keys[0] === 'Esc')]!.querySelector('.keys__label')!;
    if (opts.fullscreen) this.full = this.sub.lastElementChild!.querySelector('.keys__label')!;
  }

  /** 전체 화면이 켜져 있는가. */
  setFullscreen(on: boolean): void {
    if (this.full) this.full.textContent = FULLSCREEN_LABEL[on ? 'on' : 'off'];
  }

  /** 친구 방의 판인가. */
  setRoom(on: boolean): void {
    this.esc.textContent = on ? QUIT_LABEL : PAUSE_LABEL;
  }

  /**
   * 기록 도전: 아래 줄 「트랙으로 복귀」 다음에 「[label] 다시 시작」을 넣는다(label = 키캡 글자 — retryKeyLabel).
   * undefined면 뺀다(레이스).
   */
  setRetryKey(label: string | undefined): void {
    if (label === this.retryKey) return;
    this.retryKey = label;
    this.retry?.remove();
    this.retry = null;
    // 아래 줄이 한 칸 늘어 작은 창에서 칸 사이를 좁힌다(controls.css).
    this.root.classList.toggle('is-retry', label !== undefined);
    if (label === undefined) return;
    this.retry = keycapItem({ keys: [label], label: RETRY_LABEL });
    // 「트랙으로 복귀」(R) 바로 뒤 — 되돌리는 키끼리 붙여 둔다.
    const r = OTHER_HINTS.findIndex((k) => k.keys[0] === 'R');
    this.sub.children[r]!.after(this.retry);
  }

  get visible(): boolean {
    return this.shown;
  }

  setVisible(v: boolean): void {
    if (v === this.shown) return;
    this.shown = v;
    this.root.classList.toggle('is-on', v);
  }

  /** 크게 → 아래로 바뀌면 미끄러지며 줄어든다. 매 프레임 불러도 된다. */
  setLayout(layout: HintLayout): void {
    this.root.classList.toggle('is-big', layout === 'big');
    if (layout === 'stuck' || layout === 'wrong') this.showHelp(layout);
    // 걷히는 동안에는 있던 줄 그대로 옅어진다(두 줄짜리 안내가 비치지 않게)
    else if (layout !== 'off') this.root.classList.remove('is-help');
    this.setVisible(layout !== 'off');
  }

  private showHelp(layout: 'stuck' | 'wrong'): void {
    this.root.classList.add('is-help');
    if (this.help?.layout === layout) return;
    this.help?.row.remove();
    this.help = { layout, row: keycaps(this.root, HELP_HINTS[layout], 'keys--main keys--help') };
  }
}
