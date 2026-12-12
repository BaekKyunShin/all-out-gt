import './challenge.css';
import { HiddenSlot, h } from './dom';
import type { ChallengeResultView, RankState } from './types';

/** 라틴 글자만으로 된 제목(NEW BEST 같은 순간 알림 낱말)은 넓은 글꼴, 한글 제목은 본문 글꼴. */
const LATIN = /^[\x20-\x7e]+$/;

/**
 * 기록 도전 결과 판(설계 2-4): 레이스 결과표 자리(화면 오른쪽)에 작게 — 제목(있으면) · 이름표 + 시각 줄들 · 안내 한 줄.
 * 차이 숫자는 앞서면 초록(--gain), 뒤지면 노랑(--caution), 같으면 흰 ±. 신기록(kind best)이면 제목이 보라 판, 이번 시각이 보라(--best),
 * 차이가 1.5초 크게 떴다가 제자리로 돌아온다.
 * 아래 키 안내(⌫ 다시 시작 · M 트랙·차 바꾸기)는 메뉴 결과 화면의 조작 안내 줄이 그린다(여기 없음).
 * 온라인 기록판 순위 상태(view.online · setRank)는 들고 루트 data-rank에 종류만 단다 — 순위 줄 그리기는 5단계.
 */
export class ChallengeResult {
  private readonly root: HTMLDivElement;
  private readonly hidden: HiddenSlot;
  private rankState: RankState | undefined;

  constructor(parent: HTMLElement) {
    this.root = h('div', 'hud-cr hud-panel hud-frost', parent);
    this.root.hidden = true;
    this.hidden = new HiddenSlot(this.root);
    this.root.setAttribute('role', 'status');
  }

  show(view: ChallengeResultView): void {
    this.root.replaceChildren();
    if (view.kind) this.root.dataset.kind = view.kind;
    else delete this.root.dataset.kind;
    if (view.title) h('div', `hud-cr__title${LATIN.test(view.title) ? ' hud-wide' : ''}`, this.root, view.title);
    const rows = h('div', 'hud-cr__rows', this.root);
    view.rows.forEach((r, i) => {
      const row = h('div', 'hud-cr__row', rows);
      row.style.setProperty('--i', String(i));
      h('span', 'hud-cr__k', row, r.k);
      h('span', `hud-cr__v hud-num${r.tone ? ` is-${r.tone}` : ''}`, row, r.v);
    });
    if (view.note) h('div', 'hud-cr__note', this.root, view.note);
    this.setRank(view.online);
    // 다시 보일 때마다 들어오는 연출을 처음부터.
    this.hidden.set(true);
    void this.root.offsetWidth;
    this.hidden.set(false);
  }

  /** 지금 순위 상태(순위 줄이 없는 판이면 undefined). */
  get rank(): RankState | undefined {
    return this.rankState;
  }

  /** 순위 상태만 바꾼다: 결과 판을 다시 그리지 않고 들어오는 연출도 다시 하지 않는다(늦게 온 순위). */
  setRank(state: RankState | undefined): void {
    this.rankState = state;
    if (state) this.root.dataset.rank = state.kind;
    else delete this.root.dataset.rank;
  }

  /** 이미 숨어 있으면 DOM을 건드리지 않는다. */
  hide(): void {
    this.hidden.set(true);
  }
}
