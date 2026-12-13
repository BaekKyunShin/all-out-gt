import './rankLine.css';
import type { RankState } from '../../online/types';
import type { ChallengeOutcomeKind } from '../hud/types';
import { h } from '../kit/dom';
import { rankLineView } from './rankLineModel';

/** 순위가 들어오고 나서 새 순위 숫자가 오르기 시작하기까지(rankLine.css `.ol-rank__now`의 지연 — 결과 판이 차이 연출과 겹치지 않게 늦출 때 쓴다). */
export const RANK_ROLL_DELAY_MS = 600;

/**
 * 결과 판(기록 도전 HUD `.hud-cr`)의 순위 줄(설계 2-0 · 2-2): 시각 줄들 바로 아래, 안내 한 줄 위에 헤어라인으로 나뉘어 선다.
 * 왼쪽은 「전체 순위」 + 인원, 오른쪽은 큰 순위 숫자 — 위 시각 줄들과 같은 짜임(이름표 │ 값)이다.
 * 첫 기록·신기록 판에만 선다(rankLineModel.showsRankLine — 이 차로만 빠른 판은 전체 순위가 바뀌지 않는다).
 *
 * - 기다리는 동안(pending)은 숫자 자리에 빈 막대만: 줄 높이는 모든 상태가 같아 판이 출렁이지 않는다.
 * - 오름은 「37위 → 12위 ▲25」(사용자 결정 2026-12-13): 이전 순위가 먼저, 새 순위가 아래에서 올라오고, 오른 폭 딱지(▲25)가 톡 튄다.
 *   처음이면 「12위로 등장」. 움직임 줄이기 설정이면 투명도만(challenge.css와 같은 규칙).
 * - 1~3위도 숫자만(메달은 전체 순위 화면에만 — 사용자 결정 2026-12-13). 1위도 숫자는 흰색: 전체 최고 보라는 위 「이번」 시각에 이미 있다.
 * - 로그인 전은 이유 한 줄(키는 조작 안내 줄의 「L 로그인」), 못 올림·새 버전·확인 안 됨은 안내 한 줄.
 * 상태가 바뀔 때마다 안을 다시 지어 연출이 처음부터 돈다(같은 상태를 다시 넣으면 건드리지 않는다).
 */
export class RankLine {
  readonly el: HTMLDivElement;
  private last = '';

  constructor(parent: Element) {
    this.el = h('div', 'ol-rank', parent);
    this.el.setAttribute('aria-live', 'polite');
  }

  /** 상태를 그린다. 줄을 내지 않는 판(결과 종류)이거나 상태가 없으면 줄을 숨긴다. */
  set(state: RankState | undefined, outcome: ChallengeOutcomeKind | undefined): void {
    const sig = JSON.stringify([state ?? null, outcome ?? null]);
    if (sig === this.last) return;
    this.last = sig;
    const v = rankLineView(state, outcome);
    this.el.replaceChildren();
    this.el.hidden = !v;
    if (!v) return;
    this.el.dataset.kind = v.kind;
    delete this.el.dataset.move;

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
      h('span', 'ol-rank__from hud-num', val, `${v.move.from}위`);
      h('span', 'ol-rank__arrow', val, '→').setAttribute('aria-hidden', 'true');
    }
    const now = h('span', 'ol-rank__now', val);
    now.setAttribute('aria-label', v.debut ? `${v.rank}위로 등장` : `${v.rank}위`);
    h('span', 'ol-rank__n hud-num', now, v.rank);
    h('span', 'ol-rank__u', now, v.debut ? '위로 등장' : '위').setAttribute('aria-hidden', 'true');
    if (v.move) h('span', 'ol-rank__by hud-delta hud-num is-ahead', val, `▲${v.move.by}`);
  }
}
