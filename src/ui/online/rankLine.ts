import './rankLine.css';
import type { RankState } from '../../online/types';
import type { ChallengeOutcomeKind } from '../hud/types';
import { h } from '../kit/dom';
import { countText } from './boardModel';
import { rankLineView, rollingRank } from './rankLineModel';

/**
 * 오름 연출 두 안(시안 검토에서 고른다, 기본 short):
 * - short: 이전 순위에서 새 순위로 숫자가 굴러 내려온 뒤 「12위 ▲25」만 남는다(한 줄이 가장 짧다).
 * - full: 「37위 → 12위 ▲25」 — 이전 순위가 화살표와 함께 남는다.
 */
export type RankDelta = 'short' | 'full';

/** short 안: 숫자가 구르기 시작하는 때(줄이 들어온 뒤)와 걸리는 시간(ms). 오른 폭 딱지는 구르기가 끝날 때 톡 튄다(rankLine.css). */
const ROLL_DELAY_MS = 600;
const ROLL_MS = 900;

/**
 * 결과 판(기록 도전 HUD `.hud-cr`)의 순위 줄(설계 2-0 · 2-2): 시각 줄들 바로 아래, 안내 한 줄 위에 헤어라인으로 나뉘어 선다.
 * 왼쪽은 「전체 순위」 + 인원, 오른쪽은 큰 순위 숫자 — 위 시각 줄들과 같은 짜임(이름표 │ 값)이다.
 * 첫 기록·신기록 판에만 선다(rankLineModel.showsRankLine — 이 차로만 빠른 판은 전체 순위가 바뀌지 않는다).
 *
 * - 기다리는 동안(pending)은 숫자 자리에 빈 막대만: 줄 높이는 모든 상태가 같아 판이 출렁이지 않는다.
 * - 숫자가 들어오면 짧게 연출한다: 오름이면 숫자가 이전 순위에서 굴러 내려오고(short) 오른 폭 딱지(▲25)가 톡 튄다.
 *   처음이면 「12위로 등장」, 1위면 숫자가 보라(전체 최고). 움직임 줄이기 설정이면 구르기 없이 바로(투명도만 — challenge.css와 같은 규칙).
 * - 로그인 전은 이유 한 줄(키는 조작 안내 줄의 「L 로그인」), 못 올림·새 버전·확인 안 됨은 안내 한 줄.
 * 상태가 바뀔 때마다 안을 다시 지어 연출이 처음부터 돈다(같은 상태를 다시 넣으면 건드리지 않는다).
 */
export class RankLine {
  readonly el: HTMLDivElement;
  private readonly delta: RankDelta;
  private last = '';
  private timer = 0;
  private frame = 0;

  constructor(parent: Element, delta: RankDelta = 'short') {
    this.delta = delta;
    this.el = h('div', 'ol-rank', parent);
    this.el.dataset.delta = delta;
    this.el.setAttribute('aria-live', 'polite');
  }

  /** 상태를 그린다. 줄을 내지 않는 판(결과 종류)이거나 상태가 없으면 줄을 숨긴다. */
  set(state: RankState | undefined, outcome: ChallengeOutcomeKind | undefined): void {
    const sig = JSON.stringify([state ?? null, outcome ?? null]);
    if (sig === this.last) return;
    this.last = sig;
    this.stop();
    const v = rankLineView(state, outcome);
    this.el.replaceChildren();
    this.el.hidden = !v;
    if (!v) return;
    this.el.dataset.kind = v.kind;
    delete this.el.dataset.move;
    delete this.el.dataset.top;

    if (v.kind === 'login' || v.kind === 'note') {
      h('span', 'ol-rank__text', this.el, v.text);
      return;
    }

    const k = h('span', 'ol-rank__k', this.el);
    h('span', 'ol-rank__label', k, '전체 순위');
    const val = h('span', 'ol-rank__v', this.el);
    if (v.kind === 'pending') {
      h('span', 'ol-rank__total', k, ' ');
      h('span', 'ol-rank__skel', val).setAttribute('aria-label', '순위를 확인하는 중');
      return;
    }

    h('span', 'ol-rank__total', k, v.total);
    if (v.move) {
      this.el.dataset.move = 'up';
      if (this.delta === 'full') {
        h('span', 'ol-rank__from hud-num', val, `${v.move.from}위`);
        h('span', 'ol-rank__arrow', val, '→').setAttribute('aria-hidden', 'true');
      }
    }
    if (v.top) this.el.dataset.top = '';
    const now = h('span', 'ol-rank__now', val);
    now.setAttribute('aria-label', v.debut ? `${v.rank}위로 등장` : `${v.rank}위`);
    const n = h('span', 'ol-rank__n hud-num', now, v.rank);
    h('span', 'ol-rank__u', now, v.debut ? '위로 등장' : '위').setAttribute('aria-hidden', 'true');
    if (v.move) h('span', 'ol-rank__by hud-delta hud-num is-ahead', val, `▲${v.move.by}`);
    if (v.move && this.delta === 'short') this.roll(n, v.move.fromN, v.rankN);
  }

  /** short 안: 숫자를 이전 순위에서 새 순위로 굴린다(움직임 줄이기면 바로 새 순위). */
  private roll(n: HTMLElement, from: number, to: number): void {
    if (typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    n.textContent = countText(from);
    this.timer = window.setTimeout(() => {
      const t0 = performance.now();
      const tick = (now: number): void => {
        const t = (now - t0) / ROLL_MS;
        n.textContent = countText(rollingRank(from, to, t));
        if (t < 1) this.frame = requestAnimationFrame(tick);
      };
      this.frame = requestAnimationFrame(tick);
    }, ROLL_DELAY_MS);
  }

  private stop(): void {
    clearTimeout(this.timer);
    cancelAnimationFrame(this.frame);
  }

  dispose(): void {
    this.stop();
  }
}
