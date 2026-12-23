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
  /** 굴러오는 차가 거의 다 섰다. */
  readonly arrived: boolean;
  readonly changedAt: number;
}

export interface TagRoom {
  /** 방의 사람 수. */
  readonly humans: number;
  /** 앞줄 뒤에 누가 서 있다(둘째 줄의 사람 · AI). */
  readonly rows: boolean;
  /** changedAt과 같은 시계(초). */
  readonly now: number;
}

/** 이 차에 이름표를 다는가(on) · 앞 범퍼 아래에 놓는가(under). */
export function tagged({ human, mine, ahead, shown, arrived, changedAt }: TagCar, { humans, rows, now }: TagRoom): { on: boolean; under: boolean } {
  const on = mine || (shown && arrived && (humans <= ALL_UP_TO || now - changedAt < CHANGED_FOR));
  return { on, under: human && rows && ahead === 0 };
}

/** 이름표 하나의 재료와 답(px). 같은 객체를 두고 값만 고쳐 쓴다. */
export interface TagSlot {
  /** 차의 가운데 · 반폭 · 지붕 · 앞 범퍼 아래 노면(그려진 칸의 앞 선까지). */
  x: number;
  half: number;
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
const RISE = 7, SINK = 4, GAP_X = 10, GAP_Y = 3;
/** 이만큼(m) 더 멀면 뒤의 줄에 선 차다: 그 차를 덮으면 그 차의 이름으로 읽힌다. */
const NEXT_ROW = 4;
/** 비키는 값: 한 뼘 비켜서 그 절반도 드러나지 않으면 비키지 않는다(제 차에서 멀수록 남의 이름으로 읽힌다). */
const STAY = 0.5;
/** 딱 붙여 비킨 자리는 닿은 것이 아니다(px): 소수점 끝자리에 따라 프레임마다 좌우로 튀지 않게. */
const TOUCH = 0.01;

/**
 * 가까운 차부터 제자리에 놓는다. 앞의 이름표나 뒤의 줄에 선 차에 닿으면 옆으로 비키고(제 차의 가운데를 벗어나지 않는 만큼만), 이름표끼리 그래도 겹치면
 * 위로 올린다. left = 목록이 끝나는 곳: 폭의 1/4까지 걸리면 오른쪽으로 비키고, 더 걸리면 떼어 낸다(좁은 창에서 차가 목록 뒤에 있다).
 * slots의 차례가 바뀐다.
 */
export function layoutTags(slots: TagSlot[], { left, right, unit }: { left: number; right: number; unit: number }): void {
  const gapX = GAP_X * unit, gapY = GAP_Y * unit, nearX = gapX - TOUCH, nearY = gapY - TOUCH;
  slots.sort((a, b) => a.depth - b.depth);
  slots.forEach((s, n) => {
    const want = s.x - s.w / 2, shift = Math.max(0, left - want), end = right - gapX - s.w;
    s.on = s.w > 0 && s.depth > 0.1 && shift <= s.w / 4;
    if (!s.on) return;
    const home = Math.min(want + shift, end), tags = slots.slice(0, n).filter((o) => o.on);
    const cars = s.under ? [] : slots.slice(n + 1).filter((o) => o.depth > s.depth + NEXT_ROW);
    const onTag = (at: number) => (o: TagSlot): boolean => at < o.left + o.w + nearX && o.left < at + s.w + nearX && s.top < o.top + o.h + nearY && o.top < s.top + s.h + nearY;
    /** 그 자리에서 뒤의 차들을 덮는 넓이(px²). */
    const covers = (at: number): number =>
      cars.reduce((sum, o) => sum + Math.max(0, Math.min(at + s.w, o.x + o.half) - Math.max(at, o.x - o.half)) * Math.max(0, Math.min(s.top + s.h, o.floor) - Math.max(s.top, o.roof)), 0);
    const cost = (at: number): number => covers(at) + STAY * s.h * Math.abs(at - home);
    s.top = s.under ? s.floor + SINK * unit : s.roof - RISE * unit - s.h;
    // 하나를 피해 올라가면 다른 것에 닿을 수 있다: 닿는 것이 없을 때까지
    for (;;) {
      const beside = [...tags.flatMap((o) => [o.left + o.w + gapX, o.left - gapX - s.w]), ...cars.flatMap((o) => [o.x + o.half + gapY, o.x - o.half - gapY - s.w])];
      const open = [home, ...beside.filter((at) => at >= Math.max(left, s.x - s.w) && at <= Math.min(end, s.x))].filter((at) => !tags.some(onTag(at)));
      const at = open.sort((p, q) => cost(p) - cost(q))[0];
      if (at !== undefined) {
        s.left = at;
        return;
      }
      s.top = Math.min(...tags.filter(onTag(home)).map((o) => o.top)) - gapY - s.h;
    }
  });
}
