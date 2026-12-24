import { describe, expect, it } from 'vitest';
import { CAR_OUTLINES } from '../../data/carOutlines';
import { CARS } from '../../data/cars';
import { bodyOutline } from './bodyOutline';
import { CAR_MODEL_FITS } from './carModels';
import { createAiCar, loadCarTemplate, loadModelCar } from './modelCar';

describe('차끼리 부딪히는 모양은 화면의 차와 같다', () => {
  it.each(CARS.map((c) => [c.id, c] as const))('%s', async (id, car) => {
    const fit = CAR_MODEL_FITS[id]!, near = await loadModelCar(car, fit);
    expect(bodyOutline(near.root), '차 모델이 바뀌었다 — 다시 잰다: node scripts/assets/car-outlines.mjs').toEqual(CAR_OUTLINES[id]);
    // 상대 차로 그리는 가벼운 모델도 2cm 안에서 같다
    const ai = createAiCar(await loadCarTemplate(car, fit), car), size = (half: readonly (readonly number[])[]): number[] => [half[0]![0]!, half.at(-1)![0]!, Math.max(...half.map((p) => p[1]!))];
    size(bodyOutline(ai.root)).forEach((v, i) => expect(Math.abs(v - size(CAR_OUTLINES[id]!)[i]!)).toBeLessThan(0.02));
    ai.dispose();
  }, 30_000);
});
