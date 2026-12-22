/** 대기실 차 위 이름표의 규칙(순수 계산): 누구에게 달고 어디에 놓나. */

/** 이보다 사람이 많으면 내 차와 방금 바뀐 차에만 단다. */
const ALL_UP_TO = 4;
/** 방금 들어오거나 바뀐 차의 이름을 보이는 시간(초). */
export const CHANGED_FOR = 4;

interface TagCar {
  readonly human: boolean;
  readonly mine: boolean;
  /** 앞줄에서 앞으로(m, 앞줄 0). */
  readonly ahead: number;
  readonly shown: boolean;
  readonly changedAt: number;
}

/** 이 차에 이름표를 다는가(on) · 앞 범퍼 아래에 놓는가(under). humans = 방의 사람 수. */
export function tagged({ human, mine, ahead, shown, changedAt }: TagCar, humans: number, now: number): { on: boolean; under: boolean } {
  const on = mine || (shown && (humans <= ALL_UP_TO || now - changedAt < CHANGED_FOR));
  return { on, under: human && humans > ALL_UP_TO && ahead === 0 };
}

/** 이름표 하나의 재료와 답(px). 같은 객체를 두고 값만 고쳐 쓴다. */
export interface TagSlot {
  /** 차의 가운데 · 지붕 · 앞 범퍼 아래 노면. */
  x: number;
  roof: number;
  floor: number;
  /** 카메라에서의 거리(m). */
  depth: number;
  under: boolean;
  /** 글자의 크기. 아직 재지 못했으면 0. */
  w: number;
  h: number;
  /** 답: 왼쪽 위 자리와 다는가. */
  left: number;
  top: number;
  on: boolean;
}

/** 지붕 · 범퍼와의 사이, 이름표끼리의 여백(u). */
const RISE = 7, SINK = 9, GAP_X = 10, GAP_Y = 3;

/**
 * 가까운 차부터 제자리에 놓고, 겹치면 위로 올린다. left = 목록이 끝나는 곳: 폭의 1/4까지 걸리면 오른쪽으로 비키고, 더 걸리면 떼어 낸다
 * (좁은 창에서 차가 목록 뒤에 있다). slots의 차례가 바뀐다.
 */
export function layoutTags(slots: TagSlot[], { left, right, unit }: { left: number; right: number; unit: number }): void {
  slots.sort((a, b) => a.depth - b.depth);
  slots.forEach((s, n) => {
    const want = s.x - s.w / 2, shift = Math.max(0, left - want);
    s.on = s.w > 0 && s.depth > 0.1 && shift <= s.w / 4;
    if (!s.on) return;
    s.left = Math.min(want + shift, right - GAP_X * unit - s.w);
    s.top = s.under ? s.floor + SINK * unit : s.roof - RISE * unit - s.h;
    // 하나를 피해 올라가면 다른 것에 닿을 수 있다: 닿는 것이 없을 때까지
    for (let i = 0; i < n; i++) {
      const o = slots[i]!;
      if (!o.on || s.left >= o.left + o.w + GAP_X * unit || o.left >= s.left + s.w + GAP_X * unit) continue;
      if (s.top >= o.top + o.h + GAP_Y * unit || o.top >= s.top + s.h + GAP_Y * unit) continue;
      s.top = o.top - GAP_Y * unit - s.h;
      i = -1;
    }
  });
}
