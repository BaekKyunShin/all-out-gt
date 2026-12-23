import { describe, expect, it } from 'vitest';
import { CHANGED_FOR, layoutTags, tagged, type TagSlot } from './carTagLayout';

const slot = (more: Partial<TagSlot> = {}): TagSlot => ({ x: 1000, half: 60, roof: 500, floor: 640, depth: 12, under: false, w: 100, h: 20, left: 0, top: 0, on: false, ...more });
const VIEW = { left: 700, right: 1920, unit: 1 };
const hits = (a: TagSlot, b: TagSlot): boolean => a.left < b.left + b.w && b.left < a.left + a.w && a.top < b.top + b.h && b.top < a.top + a.h;

describe('이름표를 다는 차', () => {
  const car = (more: object = {}) => ({ human: true, mine: false, ahead: 0, shown: true, arrived: true, changedAt: -Infinity, ...more });

  it('사람이 넷까지면 모두 단다(AI도). 자리에 없는 차에는 달지 않는다', () => {
    const cars = [car({ mine: true, shown: false }), car(), car({ human: false }), car({ shown: false })];
    expect(cars.map((c) => tagged(c, { humans: 4, rows: true, now: 100 }).on)).toEqual([true, true, true, false]);
  });

  it('다섯부터는 내 차와 방금 들어오거나 바뀐 차에만, 잠깐 단다', () => {
    const on = (more: object, now: number) => tagged(car(more), { humans: 5, rows: true, now }).on;
    expect(on({ mine: true, shown: false }, 100)).toBe(true);
    expect(on({}, 100)).toBe(false);
    expect(on({ changedAt: 100 }, 100.5)).toBe(true);
    expect(on({ changedAt: 100 }, 100 + CHANGED_FOR + 0.1)).toBe(false);
    expect(on({ changedAt: 100, human: false }, 100.5)).toBe(true);
  });

  it('굴러오는 동안에는 달지 않는다: 거의 다 왔을 때 뜬다. 내 이름은 늘 있다', () => {
    const on = (more: object, humans: number) => tagged(car({ arrived: false, ...more }), { humans, rows: false, now: 100 }).on;
    expect(on({}, 2)).toBe(false);
    expect(on({ human: false }, 2)).toBe(false);
    expect(on({ changedAt: 100 }, 6)).toBe(false);
    expect(on({ mine: true }, 2)).toBe(true);
  });

  it('뒤에 줄이 있으면(사람이든 AI든) 앞줄의 이름은 앞 범퍼 아래로 내린다(뒤차의 이름으로 읽히지 않게)', () => {
    const under = (more: object, humans: number, rows: boolean) => tagged(car(more), { humans, rows, now: 0 }).under;
    expect(under({}, 4, false)).toBe(false);
    expect(under({}, 1, true)).toBe(true);
    expect(under({}, 5, true)).toBe(true);
    expect(under({ ahead: -8 }, 5, true)).toBe(false);
    expect(under({ ahead: -8, human: false }, 2, true)).toBe(false);
  });
});

describe('이름표 자리', () => {
  it('지붕 위 가운데, under면 앞 범퍼 아래에 선다', () => {
    const [a, b] = [slot(), slot({ x: 1300, under: true })];
    layoutTags([a, b], VIEW);
    expect(a.on && b.on).toBe(true);
    expect(a.left + a.w / 2).toBe(1000);
    expect(a.top + a.h).toBeLessThan(500);
    expect(a.top + a.h).toBeGreaterThan(480);
    expect(b.top).toBeGreaterThan(640);
    expect(b.top).toBeLessThan(660);
  });

  it('겹치면 먼 차의 이름이 비킨다: 조금 옆으로 옮겨 풀리면 옆으로(제 차 위를 벗어나지 않게), 아니면 위로', () => {
    const near = slot({ depth: 10 }), beside = slot({ depth: 11, x: 1080, roof: 495 }), left = slot({ depth: 12, x: 915, roof: 492 }), over = slot({ depth: 13, x: 1005, roof: 490 });
    const all = [over, left, beside, near];
    layoutTags(all, VIEW);
    expect(near.left + near.w / 2).toBe(1000);
    for (const [s, side] of [[beside, 1], [left, -1]] as const) {
      expect(s.top + s.h, '높이는 제 지붕 위 그대로').toBeCloseTo(s.roof - 7, 6);
      expect((s.left + s.w / 2 - s.x) * side).toBeGreaterThan(0);
      expect(s.left).toBeLessThanOrEqual(s.x);
      expect(s.left + s.w).toBeGreaterThanOrEqual(s.x);
    }
    expect(over.top + over.h).toBeLessThan(near.top);
    for (const a of all) for (const b of all) if (a !== b) expect(hits(a, b)).toBe(false);
  });

  it('뒤의 줄에 선 차를 덮지 않게 옆으로 비킨다. 비킬 데가 없으면 그대로 둔다', () => {
    const near = slot({ depth: 12 }), behind = slot({ depth: 20, x: 1090, half: 50, roof: 465, floor: 500 });
    layoutTags([near, behind], VIEW);
    expect(near.left + near.w).toBeLessThanOrEqual(1040);
    expect(near.left + near.w).toBeGreaterThanOrEqual(1000);
    expect(near.top + near.h).toBeCloseTo(493, 6);
    const wide = slot({ depth: 12 }), wall = slot({ depth: 20, half: 300, roof: 465, floor: 500 }), next = slot({ depth: 13, x: 1130, half: 60, roof: 470 });
    layoutTags([wide, wall, next], VIEW);
    expect(wide.left + wide.w / 2, '옆자리의 차(같은 줄)는 피하지 않는다').toBe(1000);
  });

  it('양쪽 모두 뒤차를 비슷하게 덮으면 제 차에 가까운 쪽에 선다: 멀리 비키면 남의 이름으로 읽힌다', () => {
    const near = slot({ depth: 12 }), right = slot({ depth: 20, x: 1100, half: 70, roof: 465, floor: 500 }), left = slot({ depth: 21, x: 868, half: 70, roof: 480, floor: 510 });
    layoutTags([near, right, left], VIEW);
    expect(Math.abs(near.left + near.w / 2 - 1000)).toBeLessThan(10);
  });

  it('카메라가 숨 쉬듯 움직여도 비킨 자리가 좌우로 튀지 않는다', () => {
    const offsets: number[] = [];
    for (let t = 0; t < 3; t += 0.013) {
      const near = slot({ depth: 10, x: 1000 + t, w: 98.43 }), beside = slot({ depth: 11, x: 915 + t, w: 98.43, roof: 495 });
      layoutTags([near, beside], VIEW);
      offsets.push(beside.left - beside.x);
      expect(beside.top + beside.h, '높이도 제 지붕 위 그대로').toBeCloseTo(488, 6);
    }
    expect(Math.max(...offsets) - Math.min(...offsets)).toBeLessThan(0.1);
  });

  it('목록에 조금 걸리면 오른쪽으로 비키고, 많이 걸리면 달지 않는다. 오른쪽 끝은 넘지 않는다', () => {
    const little = slot({ x: 740 }), much = slot({ x: 700 }), end = slot({ x: 1900 });
    layoutTags([little, much, end], VIEW);
    expect(little.on).toBe(true);
    expect(little.left).toBeGreaterThanOrEqual(700);
    expect(much.on).toBe(false);
    expect(end.left + end.w).toBeLessThanOrEqual(1920);
  });

  it('아직 재지 못했거나 카메라 뒤면 달지 않는다', () => {
    const raw = slot({ w: 0 }), behind = slot({ depth: 0.001 });
    layoutTags([raw, behind], VIEW);
    expect(raw.on || behind.on).toBe(false);
  });
});
