import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { calibrate } from '../sim/vehicle/calibrate';
import { skidpadLimitG } from '../sim/vehicle/skidpad';
import { CARS } from './cars';
import { HANDLING_META, handlingMetaFrom } from './handling';
import { HANDLING_FLOOR } from './handlingFloor';

/**
 * 차고 핸들링 스탯의 원본(`handlingMeta.json`)을 지금 물리로 다시 재서 맞는지 본다. 물리를 바꾸면 여기가 깨진다 → 아래 명령으로 다시 만든다.
 * 다시 만들 때도 같은 시험이 JSON을 쓴다(약 10초).
 */
const REGEN = 'UPDATE_HANDLING_META=1 npx vitest run --project slow src/data/handling.slow.test.ts';
const measure = (id: string): number => skidpadLimitG(calibrate(CARS.find((c) => c.id === id)!));

describe('핸들링 스탯 원본(게임 속 선회 한계)', () => {
  if (process.env.UPDATE_HANDLING_META === '1') {
    it('지금 물리로 12종을 재서 handlingMeta.json을 다시 쓴다', () => {
      const meta = handlingMetaFrom(CARS, (c) => measure(c.id));
      writeFileSync(fileURLToPath(new URL('./handlingMeta.json', import.meta.url)), `${JSON.stringify(meta, null, 2)}\n`);
    });
    return;
  }
  for (const car of CARS) {
    it(`${car.id}: 지금 물리로 잰 선회 한계가 handlingMeta.json과 ±1% 안`, () => {
      const saved = HANDLING_META.cars[car.id];
      expect(saved, `handlingMeta.json에 ${car.id}가 없다 — 다시 만든다: ${REGEN}`).toBeDefined();
      const ratio = measure(car.id) / saved!.gameG;
      expect(Math.abs(ratio - 1), `물리가 바뀌어 선회 한계가 ${((ratio - 1) * 100).toFixed(1)}% 달라졌다 — 다시 만든다: ${REGEN} · 물리가 바뀌었으면 src/sim/version.ts의 SIM_VERSION도 올린다`).toBeLessThan(0.01);
    });

    it(`${car.id}: 지금 물리로 재도 공개돼 있던 핸들링보다 낮지 않다`, () => {
      expect(Number(measure(car.id).toFixed(4)), '핸들링은 내리지 않는다 — 빠른 차는 제동 · 가속 · 최고 속도로 누른다(handlingFloor.ts)').toBeGreaterThanOrEqual(HANDLING_FLOOR[car.id]!.gameG);
    });
  }
});
