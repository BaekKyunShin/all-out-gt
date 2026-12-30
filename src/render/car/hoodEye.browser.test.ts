import { MathUtils, Raycaster, Vector3, type Mesh, type Object3D } from 'three';
import { describe, expect, it } from 'vitest';
import { CARS } from '../../data/cars';
import { isCarGlass } from './carMaterials';
import { CAR_MODEL_FITS } from './carModels';
import { HOOD_EYES, hoodEyeOf } from './hoodEye';
import { loadModelCar } from './modelCar';

describe('보닛 시점의 눈 자리', () => {
  it('차 열두 종에 모두 있고, 모르는 차는 치수로 어림한다', () => {
    expect(Object.keys(HOOD_EYES).sort()).toEqual(CARS.map((c) => c.id).sort());
    const { dims } = CARS[0]!, eye = hoodEyeOf({ id: 'constructor', dims });
    expect(eye.y).toBeGreaterThan(dims.height * 0.7);
    expect(eye.z).toBeGreaterThan(0.5);
    expect(eye.z).toBeLessThan(dims.length / 2);
  });

  it.each(CARS.map((c) => c.id))('%s: 룸미러도 계기판도 길을 가리지 않고, 화면 아래에 제 보닛이 보인다', async (id) => {
    const car = CARS.find((c) => c.id === id)!, eye = hoodEyeOf(car), model = await loadModelCar(car, CAR_MODEL_FITS[id]!);
    model.root.updateMatrixWorld(true);
    const parts: Object3D[] = [];
    model.root.traverse((o) => void ((o as Mesh).isMesh && parts.push(o)));
    /** 눈에서 이 쪽(도)을 볼 때 처음 닿는 내 차의 부품. back = 눈을 뒤로 뺀 거리(출발 순간의 밀림). */
    const seen = (pitch: number, yaw: number, back = 0) => {
      const [p, a] = [pitch, yaw].map(MathUtils.degToRad) as [number, number];
      const way = new Vector3(Math.sin(a) * Math.cos(p), Math.sin(p), Math.cos(a) * Math.cos(p));
      return new Raycaster(new Vector3(0, eye.y, eye.z - back), way).intersectObjects(parts, false)[0];
    };
    for (const back of [0, 0.06]) for (let yaw = -50; yaw <= 50; yaw += 10) for (let pitch = -9; pitch <= 21; pitch += 5) {
      const hit = seen(pitch, yaw, back);
      expect(hit && (hit.object as Mesh & { material: { name: string } }).material.name, `위아래 ${pitch}° 옆 ${yaw}°`).toBeUndefined();
    }
    const hood = seen(-31, 0)!;
    expect(hood, '보닛').toBeDefined();
    expect(hood.distance).toBeLessThan(1.6);
    expect(isCarGlass((hood.object as Mesh<never, never>).material)).toBe(false);
    // 카메라의 가까운 면(0.2m)이 넓은 시야(82°)에서도 차체를 자르지 않는다
    expect(seen(-90, 0)!.distance).toBeGreaterThan(0.18);
    model.dispose();
  }, 60_000);
});
