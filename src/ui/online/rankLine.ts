import './rankLine.css';
import type { RankState } from '../../online/types';
import type { ChallengeOutcomeKind } from '../hud/types';
import { BOARD_LABEL } from '../copy';
import { h } from '../kit/dom';
import { rankLineView } from './rankLineModel';

/**
 * 빈 막대 뒤에 늦게 온 순위(`late` — rankLine.css `[data-late] .ol-rank__now`의 지연): 줄을 그리고 나서 새 순위 숫자가 오르기 시작하기까지.
 * 결과 판이 신기록 차이 연출이 끝나는 때에 숫자가 오르기 시작하게 그리기를 늦출 때 쓴다(ChallengeResult).
 */
export const RANK_LATE_ROLL_MS = 150;

/**
 * 결과 판(기록 도전 HUD `.hud-cr`)의 순위 줄(설계 2-0 · 2-2): 시각 줄들 바로 아래, 안내 한 줄 위에 헤어라인으로 나뉘어 선다.
 * 왼쪽은 「랭킹」 + 인원, 오른쪽은 큰 순위 숫자 — 위 시각 줄들과 같은 짜임(이름표 │ 값)이다.
 * 첫 기록·신기록·첫 기록인지 모르는 판(목표를 모르고 출발)에만 선다(rankLineModel.showsRankLine — 이 차로만 빠른 판은 랭킹(등급 무관) 순위가 바뀌지 않는다).
 *
 * - 기다리는 동안(pending)은 숫자 자리에 빈 막대만: 줄 높이는 모든 상태가 같아 판이 출렁이지 않는다.
 * - 오름은 「37위 → 12위 ▲25」(사용자 결정 2026-12-13): 이전 순위가 먼저, 새 순위가 아래에서 올라오고, 오른 폭 딱지(▲25)가 톡 튄다.
 *   처음 오르면 「12위 NEW」 — ▲ 딱지 자리에 같은 모양의 초록 NEW 딱지(2026-12-20 「12위로 등장」 대신). 움직임 줄이기 설정이면 투명도만(challenge.css와 같은 규칙).
 * - 1~3위도 숫자만(메달은 랭킹 화면에만 — 사용자 결정 2026-12-13). 1위도 숫자는 흰색: 전체 최고 보라는 위 「이번」 시각에 이미 있다.
 * - 못 올림·새 버전·확인 안 됨은 안내 — 두 문장이면 문장마다 한 줄(못 올림은 지금 로그아웃 상태면 「다시 로그인하면 올립니다」).
 * 보이는 줄이 바뀔 때마다 안을 다시 지어 연출이 처음부터 돈다(같은 줄이 되는 상태를 다시 넣으면 건드리지 않는다).
 * 등장 차례는 결과 판 첫 등장에 맞춘 것(인원 0.4 · 새 순위 0.6초 …)과, 빈 막대 뒤에 늦게 온 순위의 앞당긴 꼴(late — 인원·이전 순위는 바로,
 * 새 순위는 RANK_LATE_ROLL_MS 뒤) 둘이다: 빈 막대가 그 순간까지 자리를 지켰으니 숫자가 늦게 들어오면 그사이 줄이 텅 빈다(5.8 검토).
 */
export class RankLine {
  readonly el: HTMLDivElement;
  private last = '';

  constructor(parent: Element) {
    this.el = h('div', 'ol-rank', parent);
    this.el.setAttribute('aria-live', 'polite');
  }

  /**
   * 상태를 그린다. 줄을 내지 않는 판(결과 종류)이거나 상태가 없으면 줄을 숨긴다.
   * late = 빈 막대 뒤에 늦게 온 상태(결과 판의 setRank): 순위 숫자 줄을 앞당긴 차례로 들인다.
   * signedIn = 지금 로그인 상태인가(못 올림 문구만 가른다 — rankLineView).
   */
  set(state: RankState | undefined, outcome: ChallengeOutcomeKind | undefined, late = false, signedIn = true): void {
    const v = rankLineView(state, outcome, signedIn);
    // 보이는 것(줄)이 같으면 건드리지 않는다 — 로그인 여부가 바뀌어도 순위 줄은 그대로(못 올림 문구만 바뀐다)
    const sig = JSON.stringify(v ?? null);
    if (sig === this.last) return;
    this.last = sig;
    this.el.replaceChildren();
    this.el.hidden = !v;
    if (!v) return;
    this.el.dataset.kind = v.kind;
    delete this.el.dataset.move;
    if (late) this.el.dataset.late = '';
    else delete this.el.dataset.late;

    if (v.kind === 'note') {
      // 두 문장이면 문장마다 한 줄(문구의 줄바꿈 그대로 — rankLine.css)
      h('span', 'ol-rank__text', this.el, v.text);
      return;
    }

    const k = h('span', 'ol-rank__k', this.el);
    h('span', 'ol-rank__label', k, BOARD_LABEL);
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
    now.setAttribute('aria-label', v.debut ? `${v.rank}위, 랭킹 처음 진입` : `${v.rank}위`);
    h('span', 'ol-rank__n hud-num', now, v.rank);
    h('span', 'ol-rank__u', now, '위').setAttribute('aria-hidden', 'true');
    if (v.move) h('span', 'ol-rank__by hud-delta hud-num is-ahead', val, `▲${v.move.by}`);
    // 처음 진입: ▲ 딱지가 서는 바로 그 자리에 같은 모양의 NEW(순간 알림 낱말 — 넓은 글꼴). 읽어 주는 글은 위 aria-label이 맡는다.
    else if (v.debut) h('span', 'ol-rank__new hud-delta hud-wide is-ahead', val, 'NEW').setAttribute('aria-hidden', 'true');
  }
}
