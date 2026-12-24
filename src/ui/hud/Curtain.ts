import '../kit/tokens.css';
import './curtain.css';
import { h } from './dom';

/**
 * 메뉴 배경 가림막: 레이스 설정에서 트랙을 바꿀 때 3D 장면만 짧게 어둡게 덮었다 걷는다(app/trackPreview.ts가 세기를 정한다).
 * 메뉴보다 먼저 붙어 메뉴 글자는 그 위에 그대로 보이고, 누르기는 통과시킨다.
 * 친구 방의 판을 드나들 때는 레이스 화면(계기판 · 이름표 · 조작 안내 · 자막 · 결과표)까지 덮는다 — 장면만 까매지고 글자가 남으면 뒤이어 뜨는 대기실과 겹친다.
 */
export class Curtain {
  readonly el: HTMLDivElement;
  /** 덮은 채로 받는 중이라는 막대(가림막 위. 금방 끝나면 나오지 않는다 — 늦게 뜨는 것은 CSS가). */
  private readonly bar: HTMLDivElement;
  private loading = false;
  private shown = -1;
  private over = false;

  constructor(parent: HTMLElement) {
    this.el = h('div', 'curtain', parent);
    this.el.setAttribute('aria-hidden', 'true');
    this.bar = h('div', 'curtain-load', parent);
    h('span', 'curtain-load__k', this.bar, '불러오는 중');
    h('span', 'curtain-load__bar', this.bar);
    this.set(0);
  }

  setLoading(on: boolean): void {
    if (on === this.loading) return;
    this.loading = on;
    this.bar.classList.toggle('is-on', on);
  }

  /** 세기(0~1). 0이면 숨긴다. over = 레이스 화면까지 덮는다. 바뀐 때만 DOM에 쓴다. */
  set(opacity: number, over = false): void {
    if (over !== this.over) this.el.classList.toggle('is-over', (this.over = over));
    const o = Math.round(Math.max(0, Math.min(1, opacity)) * 100) / 100;
    if (o === this.shown) return;
    this.shown = o;
    this.el.hidden = o === 0;
    this.el.style.opacity = String(o);
  }
}
