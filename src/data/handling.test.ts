import { describe, expect, it } from 'vitest';
import type { CarSpec } from '../sim/vehicle/types';
import { CARS } from './cars';
import { HANDLING_META, handlingMetaFrom, shownHandlingG } from './handling';
import { HANDLING_FLOOR } from './handlingFloor';

const mean = (xs: number[]): number => xs.reduce((a, b) => a + b, 0) / xs.length;

// 사용자 결정(2026-12-02): 차고의 핸들링 스탯은 실차 제원이 아니라 게임 안 실제 선회 한계 순서를 보여 준다.
describe('핸들링 스탯(게임 속 선회 한계를 실차 수준으로 환산)', () => {
  it('12종 모두 게임 선회 한계 G와 표시 g가 있고, 표시 g = 게임 G ÷ k', () => {
    expect(HANDLING_META.k).toBeGreaterThan(1);
    for (const c of CARS) {
      const m = HANDLING_META.cars[c.id]!;
      expect(m, c.id).toBeDefined();
      expect(m.shownG).toBeCloseTo(m.gameG / HANDLING_META.k, 3);
      expect(shownHandlingG(c)).toBe(m.shownG);
    }
  });

  it('표시 g의 12종 평균은 실차 제원 평균과 같다(숫자가 1.0~1.5g 근처로 자연스럽다)', () => {
    expect(mean(CARS.map(shownHandlingG))).toBeCloseTo(mean(CARS.map((c) => c.targets.lateralG)), 2);
    for (const c of CARS) {
      expect(shownHandlingG(c)).toBeGreaterThan(0.8);
      expect(shownHandlingG(c)).toBeLessThan(1.7);
    }
  });

  it('표시 g 순서 = 게임 선회 한계 순서', () => {
    const byGame = [...CARS].sort((a, b) => HANDLING_META.cars[b.id]!.gameG - HANDLING_META.cars[a.id]!.gameG).map((c) => c.id);
    const byShown = [...CARS].sort((a, b) => shownHandlingG(b) - shownHandlingG(a)).map((c) => c.id);
    expect(byShown).toEqual(byGame);
  });

  // 사용자 결정(2026-12-30): 차를 다시 맞출 때 핸들링은 내리지 않는다. 제동 · 가속 · 최고 속도로 맞춘다.
  it.each(CARS.map((c) => [c.id, c.shortName] as const))('%s: 핸들링이 2026-12-29까지 공개돼 있던 값보다 낮지 않다', (id) => {
    const floor = HANDLING_FLOOR[id];
    expect(floor, '새 차는 처음 공개하는 값을 handlingFloor.ts에 적는다').toBeDefined();
    expect(HANDLING_META.cars[id]!.gameG, '게임 속 선회 한계').toBeGreaterThanOrEqual(floor!.gameG);
    expect(Number(HANDLING_META.cars[id]!.shownG.toFixed(2)), '차 고르기 화면의 숫자').toBeGreaterThanOrEqual(floor!.shown);
  });

  it('handlingMetaFrom: k = 게임 G 평균 ÷ 실차 평균, 소수 넷째 자리로 저장', () => {
    const specs = [
      { id: 'a', targets: { lateralG: 1.0 } },
      { id: 'b', targets: { lateralG: 1.2 } },
    ] as unknown as CarSpec[];
    const game: Record<string, number> = { a: 2.6, b: 2.2 };
    const meta = handlingMetaFrom(specs, (s) => game[s.id]!);
    expect(meta.k).toBeCloseTo(2.4 / 1.1, 4);
    expect(meta.cars.a).toEqual({ gameG: 2.6, shownG: Number((2.6 / meta.k).toFixed(4)) });
    expect(meta.cars.b!.shownG).toBeLessThan(meta.cars.a!.shownG);
    expect(mean([meta.cars.a!.shownG, meta.cars.b!.shownG])).toBeCloseTo(1.1, 3);
  });
});
