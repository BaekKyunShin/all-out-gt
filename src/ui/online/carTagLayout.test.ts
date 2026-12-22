import { describe, expect, it } from 'vitest';
import { CHANGED_FOR, layoutTags, tagged, type TagSlot } from './carTagLayout';

const slot = (more: Partial<TagSlot> = {}): TagSlot => ({ x: 1000, roof: 500, floor: 640, depth: 12, under: false, w: 100, h: 20, left: 0, top: 0, on: false, ...more });
const VIEW = { left: 700, right: 1920, unit: 1 };
const hits = (a: TagSlot, b: TagSlot): boolean => a.left < b.left + b.w && b.left < a.left + a.w && a.top < b.top + b.h && b.top < a.top + a.h;

describe('이름표를 다는 차', () => {
  const car = (more: object = {}) => ({ human: true, mine: false, ahead: 0, shown: true, changedAt: -Infinity, ...more });

  it('사람이 넷까지면 모두 단다(AI도). 자리에 없는 차에는 달지 않는다', () => {
    const cars = [car({ mine: true, shown: false }), car(), car({ human: false }), car({ shown: false })];
    expect(cars.map((c) => tagged(c, 4, 100).on)).toEqual([true, true, true, false]);
  });

  it('다섯부터는 내 차와 방금 들어오거나 바뀐 차에만, 잠깐 단다', () => {
    const on = (more: object, now: number) => tagged(car(more), 5, now).on;
    expect(on({ mine: true, shown: false }, 100)).toBe(true);
    expect(on({}, 100)).toBe(false);
    expect(on({ changedAt: 100 }, 100.5)).toBe(true);
    expect(on({ changedAt: 100 }, 100 + CHANGED_FOR + 0.1)).toBe(false);
    expect(on({ changedAt: 100, human: false }, 100.5)).toBe(true);
  });

  it('뒤에 사람의 차가 서면 앞줄의 이름은 앞 범퍼 아래로 내린다(뒤차의 이름으로 읽히지 않게)', () => {
    expect(tagged(car(), 4, 0).under).toBe(false);
    expect(tagged(car(), 5, 0).under).toBe(true);
    expect(tagged(car({ ahead: -8 }), 5, 0).under).toBe(false);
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

  it('겹치면 먼 차의 이름을 위로 올린다', () => {
    const near = slot({ depth: 10 }), far = slot({ depth: 20, x: 1040, roof: 495 }), further = slot({ depth: 30, x: 1020, roof: 490 });
    layoutTags([further, far, near], VIEW);
    expect(near.top + near.h).toBeGreaterThan(480);
    expect(far.top).toBeLessThan(near.top);
    expect(further.top).toBeLessThan(far.top);
    for (const [a, b] of [[near, far], [near, further], [far, further]] as const) expect(hits(a, b)).toBe(false);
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
