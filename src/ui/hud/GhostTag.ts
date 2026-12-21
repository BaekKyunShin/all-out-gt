import { MY_BEST_LABEL } from '../copy';
import { HiddenSlot, TextSlot, h, n1 } from './dom';
import type { GhostTagPlacement } from './types';

/** 이보다 가까우면 이름표를 숨긴다(차가 화면을 크게 차지해 글자가 방해만 된다). */
export const TAG_NEAR_M = 15;
/** 이보다 멀면 숨긴다(점처럼 작은 차에 글자만 떠 있지 않게). */
export const TAG_FAR_M = 120;
/** TAG_FAR_M에서의 크기(TAG_NEAR_M에서 1). 멀어도 글자가 12px 안팎으로 읽히게 조금만 줄인다. */
export const TAG_FAR_SCALE = 0.92;

/**
 * 반투명한 차 이름표 자리. ndc = 차 지붕 위 한 점의 정규화 장치 좌표(Vector3.project 결과), distance = 카메라에서 그 차까지(m),
 * viewport = HUD 크기(px). 화면 밖(|x| > 1, |y| > 1, 깊이가 (−1, 1) 밖 — 카메라 뒤는 z > 1)·15 m 안·120 m 밖이면 null.
 * 15 → 120 m 사이 크기는 1 → 0.92로 고르게 줄어든다.
 */
export function tagPlacement(
  ndc: { x: number; y: number; z: number },
  distance: number,
  viewport: { w: number; h: number },
): GhostTagPlacement | null {
  const { x, y, z } = ndc;
  // NaN은 아래 비교를 모두 통과하지 못하게 부정형으로 쓴다.
  if (!(Math.abs(x) <= 1 && Math.abs(y) <= 1 && z > -1 && z < 1)) return null;
  if (!(distance >= TAG_NEAR_M && distance <= TAG_FAR_M)) return null;
  const t = (distance - TAG_NEAR_M) / (TAG_FAR_M - TAG_NEAR_M);
  return {
    x: ((x + 1) / 2) * viewport.w,
    y: ((1 - y) / 2) * viewport.h,
    scale: 1 - (1 - TAG_FAR_SCALE) * t,
  };
}

/**
 * 반투명한 차 위에 뜨는 이름표: 「내 최고 기록」(안내 카드 첫 줄과 같은 낱말), 상대와 겨루는 판이면 그 닉네임(setLabel). 시간은 쓰지 않는다 — 시간은 타워에.
 * 작은 흑연 딱지 + 가는 꼬리, 꼬리 끝이 받은 화면 좌표에 닿는다. 매 프레임 불러도 바뀐 값만 DOM에 쓴다.
 */
export class GhostTag {
  private readonly root: HTMLDivElement;
  private readonly hidden: HiddenSlot;
  private readonly label: TextSlot;
  private transform = '';

  constructor(parent: HTMLElement) {
    this.root = h('div', 'hud-ghost', parent);
    this.root.hidden = true;
    this.root.setAttribute('aria-hidden', 'true');
    this.hidden = new HiddenSlot(this.root);
    this.label = new TextSlot(h('span', 'hud-ghost__tag', this.root));
    this.label.set(MY_BEST_LABEL);
    h('i', 'hud-ghost__stem', this.root);
  }

  /** 이름표 글자: 상대 닉네임, undefined면 「내 최고 기록」(MY_BEST_LABEL). 같은 글이면 DOM을 건드리지 않는다. */
  setLabel(name: string | undefined): void {
    this.label.set(name ?? MY_BEST_LABEL);
  }

  set(p: GhostTagPlacement | null): void {
    this.hidden.set(p === null);
    if (p === null) return;
    // 꼬리 끝(판 아래 가운데)을 (x, y)에 두고 그 점을 중심으로 줄인다.
    const t = `translate(${n1(p.x)}px, ${n1(p.y)}px) scale(${Math.round(p.scale * 1000) / 1000}) translate(-50%, -100%)`;
    if (t === this.transform) return;
    this.transform = t;
    this.root.style.transform = t;
  }
}
