import './controls.css';
import './challenge.css';
import { HiddenSlot, TextSlot, h } from './dom';

/** 예시 차이 둘(타워의 차이 딱지와 같은 모양·색으로 보여 준다): 앞섬 · 뒤짐. */
const SAMPLES = [
  { v: '−0.42', cls: 'is-ahead', label: '앞서는 중' },
  { v: '+0.31', cls: 'is-behind', label: '뒤지는 중' },
] as const;

/**
 * 기록 도전 처음 안내 카드(설계 2-2): 반투명한 차가 처음 나오는 판에서 카운트다운 전에 화면 가운데에 뜬다.
 * 네 줄(반투명한 차가 무엇인지 · 어떻게 이기는지 · 왼쪽 위 숫자 예시 둘 · 다시 시작 키) + 아래 「Enter 시작」.
 *
 * Enter는 Game이 듣는다(KeyboardInput의 confirm) — 이 판은 키를 가로채지 않는다(일시정지 메뉴의 Enter를 빼앗지 않게).
 * 마우스로 카드를 누르면 onClose를 한 번 부르고 닫힌다. hide()는 onClose 없이 숨기기만 한다.
 */
export class ChallengeIntro {
  private readonly root: HTMLDivElement;
  private readonly hidden: HiddenSlot;
  private readonly retryCap: TextSlot;
  private onClose: (() => void) | null = null;

  constructor(parent: HTMLElement) {
    // 뒤 흐림 없음(흐림은 늘 떠 있는 큰 판 넷에만) — 짙은 바탕으로 대비를 낸다(challenge.css).
    this.root = h('div', 'hud-ci hud-panel', parent);
    this.root.hidden = true;
    this.hidden = new HiddenSlot(this.root);
    this.root.setAttribute('role', 'dialog');
    this.root.setAttribute('aria-label', '기록 도전 안내');
    // 뜻 단위로 꺾는다(사용자 결정 4.2 문구 — 저절로 감기면 「주행 / 그대로」나 「내가 / 가장」으로 갈린다).
    const lead = h('p', 'hud-ci__line hud-ci__lead', this.root, '앞에 보이는 반투명한 차는 ');
    lead.append(document.createElement('br'), '내가 가장 빨랐던 주행 그대로 달립니다');
    h('p', 'hud-ci__line hud-ci__body', this.root, '이 차보다 먼저 들어오면 새 기록이 됩니다');
    // 왼쪽 위(타워) 숫자를 읽는 법: 색 이름 대신 실제 모양 그대로 둘.
    const samples = h('p', 'hud-ci__line hud-ci__row hud-ci__samples', this.root);
    h('span', 'hud-ci__where', samples, '왼쪽 위 숫자');
    for (const x of SAMPLES) {
      h('span', `hud-delta hud-num ${x.cls}`, samples, x.v);
      h('span', 'hud-ci__label', samples, x.label);
    }
    const retry = h('p', 'hud-ci__line hud-ci__row', this.root);
    this.retryCap = new TextSlot(h('kbd', 'keys__cap', retry));
    h('span', 'hud-ci__label', retry, '언제든 다시 시작');
    const foot = h('div', 'hud-ci__foot', this.root);
    h('kbd', 'keys__cap', foot, 'Enter');
    h('span', 'hud-ci__label', foot, '시작');
    this.root.addEventListener('click', () => {
      const close = this.onClose;
      if (!close) return;
      this.hide();
      close();
    });
  }

  /** retryKey = 다시 시작 키캡 글자(`retryKeyLabel()`: 맥 'delete' · 그 밖 'Backspace'). */
  show(retryKey: string, onClose: () => void): void {
    this.retryCap.set(retryKey);
    this.onClose = onClose;
    this.hidden.set(false);
  }

  /** 숨긴다(onClose는 부르지 않는다). 이미 숨어 있으면 DOM을 건드리지 않는다. */
  hide(): void {
    this.onClose = null;
    this.hidden.set(true);
  }
}
