import './challenge.css';
import type { Prompt } from '../kit/promptBar';
import { RANK_LATE_ROLL_MS, RankLine } from '../online/rankLine';
import { HiddenSlot, h } from './dom';
import { drawResultActions } from './resultActions';
import type { ChallengeOutcomeKind, ChallengeResultView, RankState } from './types';

/** 라틴 글자만으로 된 제목(NEW BEST 같은 순간 알림 낱말)은 넓은 글꼴, 한글 제목은 본문 글꼴. */
const LATIN = /^[\x20-\x7e]+$/;

/**
 * 기록 도전 결과 판(설계 2-4): 레이스 결과표 자리(화면 오른쪽)에 작게 — 제목(있으면) · 이름표 + 시각 줄들 · (순위 줄) · 안내 한 줄.
 * 차이 숫자는 앞서면 초록(--gain), 뒤지면 노랑(--caution), 같으면 흰 ±. 신기록(kind best)이면 제목이 보라 판, 이번 시각이 보라(--best),
 * 차이가 1.5초 크게 떴다가 제자리로 돌아온다. 상대를 이긴 판(rivalWin — 1-c)도 차이가 같이 크게 뜬다(제목은 판 없이 — 보라 판은 내 신기록만).
 * 상대에게 졌지만 내 신기록인 판(rivalLose + mine best — 제목 「내 최고 기록 경신」)도 제목이 같은 보라 판이다(노란 차이라 크게 뜨지는 않는다). 루트 data-mine에 mine을 단다.
 * 상대와 견준 판의 닉네임 줄은 이름 꼴(is-name — 흰 글자 600, 넘치면 말줄임).
 * 맨 아래에는 메뉴의 결과 화면이 정한 단추(resultActions.ts — 다시 시작 · 트랙·차 바꾸기 · 메뉴로). 「L 랭킹」은 메뉴의 조작 안내 줄에만 있다.
 *
 * 온라인 기록판 순위 줄(../online/rankLine — 확정 시안 그대로): 시각 줄들 바로 아래. 첫 상태는 view.online, 늦게 온 순위는 setRank가
 * 줄만 바꾼다(결과 판을 다시 그리지 않고 들어오는 연출도 다시 하지 않는다). 줄을 내는 판은 첫 기록·신기록·첫 기록인지 모르는 판뿐(rankLineModel.showsRankLine
 * — 상대와 견준 판은 내 기록 소식 view.mine으로).
 * 루트 data-rank에는 순위 상태 종류를 단다(시험·게임 전체 시험이 상태가 결과 판까지 왔는지 본다).
 *
 * 신기록(상대를 이긴 판도)이면 차이 숫자가 1.5초 크게 떴다가 돌아온다(바로 위 줄). 순위가 그 사이에 오면 둘이 겹친다 — 차이가 1.5배인 채로 큰 순위 숫자가
 * 올라오거나, 차이가 줄어드는 동안 순위가 올라와 눈이 두 곳으로 갈린다(프레임으로 확인 2026-12-13). 그래서 순위(숫자 줄)는 차이가 제자리로
 * 돌아오는 때에 오르기 시작하게 그때까지 빈 막대를 둔다(늦어 봐야 결과 판이 뜬 뒤 약 1.7초에 그린다). 움직임 줄이기면 크게 뜨기가 없어 바로.
 * 늦게 온 순위는 앞당긴 차례(RankLine late — 인원·이전 순위는 바로)로 그린다: 빈 막대가 사라진 뒤 숫자가 늦게 들어와 줄이 비는 틈이 없게(5.8 검토).
 * 다만 결과 판이 막 떠 순위 줄(빈 막대)이 아직 나타나기 전(줄의 들어오는 연출이 기다리는 중)에 온 순위는 빈 막대를 본 적이 없어
 * 결과 판 첫 등장의 차례 그대로 — 앞당기면 위 시각 줄들보다 먼저 든다.
 */
export class ChallengeResult {
  private readonly root: HTMLDivElement;
  private readonly hidden: HiddenSlot;
  /**
   * 지금 결과 판의 순위 줄(결과 판을 그릴 때마다 새로)과 줄을 내는 판인지 정하는 결과 종류 — 상대와 견준 판은 내 기록 소식(mine),
   * 아니면 결과 종류 그대로(올리기는 상대와 상관없다).
   */
  private rank: RankLine | undefined;
  private kind: ChallengeOutcomeKind | undefined;
  /** 차이 연출이 끝날 때까지 미룬 순위 그리기. */
  private held = 0;
  /** 지금 순위 상태(로그인 상태가 바뀌면 그 상태로 줄을 다시 쓴다)와 지금 로그인 상태인가(못 올림 문구만 가른다 — setSignedIn). */
  private state: RankState | undefined;
  private signedIn = true;

  constructor(parent: HTMLElement) {
    this.root = h('div', 'hud-cr hud-panel hud-frost', parent);
    this.root.hidden = true;
    this.hidden = new HiddenSlot(this.root);
    this.root.setAttribute('role', 'status');
  }

  show(view: ChallengeResultView): void {
    this.cancelHeld();
    this.root.replaceChildren();
    this.kind = view.mine ?? view.kind;
    if (view.kind) this.root.dataset.kind = view.kind;
    else delete this.root.dataset.kind;
    if (view.mine) this.root.dataset.mine = view.mine;
    else delete this.root.dataset.mine;
    if (view.title) h('div', `hud-cr__title${LATIN.test(view.title) ? ' hud-wide' : ''}`, this.root, view.title);
    if (view.subtitle) h('div', 'hud-cr__sub', this.root, view.subtitle);
    const rows = h('div', 'hud-cr__rows', this.root);
    view.rows.forEach((r, i) => {
      // 상대 닉네임 줄은 사람 이름 꼴(is-name — 닉네임이 「차이」여도 이름표와 갈린다). 닉네임은 글자(textContent)로만 넣는다.
      const row = h('div', `hud-cr__row${r.name ? ' is-name' : ''}`, rows);
      row.style.setProperty('--i', String(i));
      h('span', 'hud-cr__k', row, r.k);
      h('span', `hud-cr__v hud-num${r.tone ? ` is-${r.tone}` : ''}`, row, r.v);
    });
    // 순위 줄은 시각 줄들 바로 아래(안내 한 줄 위). 줄을 내지 않는 판·상태 없는 판이면 RankLine이 숨긴다.
    this.rank = new RankLine(this.root);
    if (view.note) h('div', 'hud-cr__note', this.root, view.note);
    // 첫 상태는 결과 판과 함께 바로(게임에서는 늘 확인 중, 달리는 사이 로그아웃했으면 못 올림 — 순위가 처음부터 실려 오는 것은 시안뿐이다).
    this.applyRank(view.online, false);
    // 다시 보일 때마다 들어오는 연출을 처음부터.
    this.hidden.set(true);
    void this.root.offsetWidth;
    this.hidden.set(false);
  }

  /** 순위 상태만 바꾼다: 결과 판을 다시 그리지 않고 순위 줄만 고친다(들어오는 연출도 다시 하지 않는다 — 늦게 온 순위). */
  setRank(state: RankState | undefined): void {
    this.applyRank(state, true);
  }

  /**
   * 지금 로그인 상태인가(App — 처음 한 번 + 바뀔 때마다): 못 올림 줄은 로그아웃 상태면 「다시 로그인하면 올립니다」. 결과 판이 떠 있으면 그 줄만 다시 쓴다
   * (결과 판·들어오는 연출은 그대로 — 같은 값이면 아무 일도 없다).
   */
  setSignedIn(signedIn: boolean): void {
    if (signedIn === this.signedIn) return;
    this.signedIn = signedIn;
    if (!this.held) this.rank?.set(this.state, this.kind, true, signedIn);
  }

  /** 떠 있는 결과 판의 맨 아래에 단추를 놓는다(Results.setActions와 같다). */
  setActions(actions: readonly Prompt[]): void {
    if (!this.root.hidden) drawResultActions(this.root, actions);
  }

  /** 이미 숨어 있으면 DOM을 건드리지 않는다. */
  hide(): void {
    this.cancelHeld();
    this.hidden.set(true);
  }

  /**
   * 순위 상태를 단다. hold(늦게 온 상태)면 앞당긴 차례로 그리고(순위 줄이 아직 나타나기 전이면 원래 차례), 순위(숫자 줄)는 신기록 차이
   * 연출이 끝나는 때에 오르기 시작하게 그때까지 지금 줄(빈 막대)을 둔다(머리 주석 — 그때는 줄이 이미 보인다).
   */
  private applyRank(state: RankState | undefined, hold: boolean): void {
    this.cancelHeld();
    this.state = state;
    if (state) this.root.dataset.rank = state.kind;
    else delete this.root.dataset.rank;
    const wait = hold && state?.kind === 'rank' ? this.popLeftMs() - RANK_LATE_ROLL_MS : 0;
    if (wait > 0) {
      this.held = window.setTimeout(() => {
        this.held = 0;
        this.rank?.set(state, this.kind, true, this.signedIn);
      }, wait);
    } else this.rank?.set(state, this.kind, hold && this.lineShown(), this.signedIn);
  }

  /** 순위 줄이 이미 나타나기 시작했나: 줄 자체의 들어오는 연출이 기다림(지연)을 지났거나 연출이 없다(움직임 줄이기도 같은 지연이 있다). */
  private lineShown(): boolean {
    const enter = this.rank?.el.getAnimations()[0];
    if (!enter?.effect || enter.currentTime === null) return true;
    return Number(enter.currentTime) >= Number(enter.effect.getTiming().delay ?? 0);
  }

  /** 신기록 차이 숫자의 크게 뜨기가 남은 시간(ms). 없거나(신기록 아님·움직임 줄이기·숨음) 끝났으면 0. */
  private popLeftMs(): number {
    const pop = this.root
      .querySelector('.hud-cr__v.is-gain')
      ?.getAnimations()
      .find((a) => (a as CSSAnimation).animationName === 'hud-cr-pop');
    if (!pop?.effect || pop.currentTime === null) return 0;
    return Math.max(0, Number(pop.effect.getComputedTiming().endTime) - Number(pop.currentTime));
  }

  private cancelHeld(): void {
    clearTimeout(this.held);
    this.held = 0;
  }
}
