import type { PerspectiveCamera } from 'three';
import type { CarSpec } from '../../sim/vehicle/types';
import type { CarModel } from './buildCar';

/** 보닛 시점의 눈(차 원점 기준 m, +z 앞 · y 위 — 좌우는 한가운데). */
export interface HoodEye {
  readonly y: number;
  readonly z: number;
}

/**
 * 차마다의 자리: 앞유리 밑동 앞, 보닛(엔진이 뒤에 있는 차는 앞유리)에서 한 뼘 위. 한 자리로는 앞유리가 앞까지 나온 차에서 눈이 실내에 들어가
 * 룸미러와 계기판이 길을 가렸다. 위에서 내려다본 높이를 재어 정했다(2026-12-29) — 차 모델을 바꾸면 hoodEye.browser.test.ts가 깨진다.
 */
export const HOOD_EYES: Readonly<Record<string, HoodEye>> = {
  'mazda-rx7': { y: 1.03, z: 0.85 },
  'ford-mustang-gt500': { y: 1.2, z: 0.65 },
  'bmw-m4-csl': { y: 1.16, z: 0.8 },
  'porsche-taycan-turbo-gt': { y: 1.13, z: 1.12 },
  'nissan-gtr-nismo': { y: 1.2, z: 0.85 },
  'audi-r8-v10': { y: 1.2, z: 1.2 },
  'porsche-911-gt3-rs': { y: 1.09, z: 1.18 },
  'mercedes-amg-gt-black-series': { y: 1.07, z: 0.85 },
  'ferrari-812-competizione': { y: 1.08, z: 0.7 },
  'mclaren-720s': { y: 1.15, z: 1.25 },
  'lamborghini-aventador-svj': { y: 1.09, z: 1.3 },
  'bugatti-chiron-super-sport': { y: 1.12, z: 1.15 },
};

/** 이 차의 자리. 잰 값이 없는 차는 치수로 어림한다. */
export function hoodEyeOf(car: Pick<CarSpec, 'id' | 'dims'>): HoodEye {
  if (Object.hasOwn(HOOD_EYES, car.id)) return HOOD_EYES[car.id]!;
  return { y: car.dims.height * 0.88, z: car.dims.length * 0.24 };
}

/**
 * 카메라를 그 자리에 놓는다. 자리는 차체에 붙어 있다: 비탈에서 차가 기울거나 급가속으로 앞이 들린 만큼 같이 옮기지 않으면 보닛이 눈에 닿아 잘려 보인다.
 * 보는 쪽은 흔들리지 않는다 — 차의 방향에서 살짝 아래다.
 */
export function lookFromHood(cam: PerspectiveCamera, { root, body }: Pick<CarModel, 'root' | 'body'>, eye: HoodEye, yaw: number): void {
  const at = cam.position.set(0, eye.y, eye.z).applyQuaternion(body.quaternion).applyQuaternion(root.quaternion).add(root.position);
  cam.lookAt(at.x + Math.sin(yaw) * 30, at.y - 0.25, at.z + Math.cos(yaw) * 30);
}
