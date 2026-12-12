import './rankLine.css';
import type { RankState } from '../../online/types';
import { h } from '../kit/dom';
import { keycap } from '../kit/promptBar';
import { rankLineView } from './rankLineModel';

/**
 * 결과 판(기록 도전 HUD `.hud-cr`)의 순위 줄(설계 2-0 · 2-2): 시각 줄들 바로 아래, 안내 한 줄 위에 헤어라인으로 나뉘어 선다.
 * 왼쪽은 「전체 순위」 + 인원, 오른쪽은 큰 순위 숫자 — 위 시각 줄들과 같은 짜임(이름표 │ 값)이다.
 *
 * - 기다리는 동안(pending)은 숫자 자리에 빈 막대만: 줄 높이는 모든 상태가 같아 판이 출렁이지 않는다.
 * - 숫자가 들어오면 짧게 연출한다: 오름이면 「37위 →」가 먼저, 새 순위가 아래에서 올라오고, 오른 폭 딱지(▲25)가 톡 튄다.
 *   처음이면 「12위로 등장」, 1위면 숫자가 보라(전체 최고). 움직임 줄이기 설정이면 투명도만(challenge.css와 같은 규칙).
 * - 로그인 전은 안내 한 줄 + 키캡, 못 올림·새 버전·확인 안 됨은 안내 한 줄.
 * 상태가 바뀔 때마다 안을 다시 지어 연출이 처음부터 돈다(같은 상태를 다시 넣으면 건드리지 않는다).
 */
export class RankLine {
  readonly el: HTMLDivElement;
  private last = '';

  constructor(parent: Element) {
    this.el = h('div', 'ol-rank', parent);
    this.el.setAttribute('aria-live', 'polite');
  }

  /** 상태를 그린다. 없으면 줄을 숨긴다. key = 로그인 키캡 글자. */
  set(state: RankState | undefined, key = 'L'): void {
    const sig = JSON.stringify(state ?? null) + key;
    if (sig === this.last) return;
    this.last = sig;
    const v = rankLineView(state, key);
    this.el.replaceChildren();
    this.el.hidden = !v;
    if (!v) return;
    this.el.dataset.kind = v.kind;
    delete this.el.dataset.move;
    delete this.el.dataset.top;

    if (v.kind === 'login' || v.kind === 'note') {
      h('span', 'ol-rank__text', this.el, v.text);
      if (v.kind === 'login') keycap(this.el, v.key).classList.add('ol-rank__key');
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
      this.el.dataset.move = v.move.dir;
      h('span', 'ol-rank__from hud-num', val, `${v.move.from}위`);
      h('span', 'ol-rank__arrow', val, '→').setAttribute('aria-hidden', 'true');
    }
    if (v.top) this.el.dataset.top = '';
    const now = h('span', 'ol-rank__now', val);
    h('span', 'ol-rank__n hud-num', now, v.rank);
    h('span', 'ol-rank__u', now, v.debut ? '위로 등장' : '위');
    if (v.move) {
      const up = v.move.dir === 'up';
      h('span', `ol-rank__by hud-delta hud-num${up ? ' is-ahead' : ''}`, val, `${up ? '▲' : '▼'}${v.move.by}`);
    }
  }
}
