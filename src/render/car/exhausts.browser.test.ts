import { Raycaster, Vector3, type Mesh, type Object3D } from 'three';
import { describe, expect, it } from 'vitest';
import { CARS } from '../../data/cars';
import { CAR_MODEL_FITS } from './carModels';
import { EXHAUSTS, exhaustsOf } from './exhausts';
import { createAiCar, loadCarTemplate, loadModelCar } from './modelCar';

const byId = (id: string) => CARS.find((c) => c.id === id)!;

describe('배기구 자리', () => {
  it('차 열두 종에 모두 있고, 전기차에는 배기구가 없다', () => {
    expect(Object.keys(EXHAUSTS).sort()).toEqual(CARS.map((c) => c.id).sort());
    for (const car of CARS) expect(exhaustsOf(car).length > 0, car.id).toBe(!car.engine.electric);
    // 넷이면 앞의 둘이 양쪽이다(팡팡의 큰 불덩이가 거기서 나온다 — carFx.ts)
    for (const pipes of CARS.map(exhaustsOf)) if (pipes.length > 2) expect(Math.sign(pipes[0]!.x)).toBe(-Math.sign(pipes[1]!.x));
  });

  it('잰 값이 없는 차는 뒤 범퍼 아래 양쪽으로 어림하고, 전기차면 없다', () => {
    const { dims, engine } = CARS[0]!;
    const guess = exhaustsOf({ id: 'constructor', dims, engine });
    expect(guess).toHaveLength(2);
    expect(guess[0]!.x).toBeCloseTo(-guess[1]!.x);
    for (const e of guess) expect(e.z).toBeLessThan(-dims.length * 0.4);
    expect(exhaustsOf({ id: 'constructor', dims, engine: { ...engine, electric: true } })).toHaveLength(0);
  });

  it.each(CARS.filter((c) => !c.engine.electric).map((c) => c.id))('%s: 뒤에서 보면 그 자리마다 구멍이 있고 테두리가 둘러 있다', async (id) => {
    const car = byId(id), template = await loadCarTemplate(car, CAR_MODEL_FITS[id]!), model = createAiCar(template, car);
    model.setNear(true);
    model.root.updateMatrixWorld(true);
    const seen: Object3D[] = [];
    model.root.traverseVisible((o) => void ((o as Mesh).isMesh && seen.push(o)));
    /** 뒤에서 앞으로 본 첫 표면의 z. */
    const depth = (x: number, y: number): number =>
      new Raycaster(new Vector3(x, y, -10), new Vector3(0, 0, 1)).intersectObjects(seen, false)[0]?.point.z ?? Infinity;
    for (const e of model.exhausts) {
      const at = model.body.localToWorld(e.clone());
      expect(depth(at.x, at.y) - at.z, '구멍의 깊이').toBeGreaterThan(0.08);
      let rim = 0;
      for (let k = 0; k < 16; k++) {
        const [s, c] = [Math.sin((k * Math.PI) / 8), Math.cos((k * Math.PI) / 8)];
        for (let r = 0.02; r <= 0.09; r += 0.005) if (Math.abs(depth(at.x + s * r, at.y + c * r) - at.z) < 0.06) {
          rim++;
          break;
        }
      }
      expect(rim, '테두리가 있는 방향 수').toBeGreaterThanOrEqual(12);
    }
    model.dispose();
  }, 30_000);

  it('플레이어 차와 상대 차의 자리가 같다', async () => {
    const car = byId('nissan-gtr-nismo'), fit = CAR_MODEL_FITS[car.id]!;
    const [mine, template] = [await loadModelCar(car, fit), await loadCarTemplate(car, fit)];
    const theirs = createAiCar(template, car);
    expect(mine.exhausts.map((e) => e.toArray())).toEqual(exhaustsOf(car).map((e) => e.toArray()));
    expect(theirs.exhausts.map((e) => e.toArray())).toEqual(mine.exhausts.map((e) => e.toArray()));
    mine.dispose();
    theirs.dispose();
  }, 30_000);
});
