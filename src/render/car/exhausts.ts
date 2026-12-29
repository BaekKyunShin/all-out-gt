import { Vector3 } from 'three';
import type { CarSpec } from '../../sim/vehicle/types';

type At = readonly [x: number, y: number, z: number];
const both = (x: number, y: number, z: number): readonly At[] => [[x, y, z], [-x, y, z]];

/**
 * 차마다의 배기구 끝(차체 기준 m, +x 왼쪽 · y 위 · +z 앞): 받은 모델을 뒤에서 곧게 본 깊이 그림에서 구멍의 가운데와 테두리를 잰 값(2026-12-29).
 * 전기차에는 배기구가 없고, 그래서 부스트 불길도 없다. 차 모델을 바꾸면 exhausts.browser.test.ts가 깨진다.
 */
export const EXHAUSTS: Readonly<Record<string, readonly At[]>> = {
  // 오른쪽에만 있는 두 줄 배기구
  'mazda-rx7': [[-0.467, 0.3, -2.13], [-0.537, 0.3, -2.13]],
  'ford-mustang-gt500': [...both(0.676, 0.277, -2.47), ...both(0.526, 0.278, -2.52)],
  'bmw-m4-csl': [...both(0.39, 0.295, -2.55), ...both(0.273, 0.295, -2.56)],
  'porsche-taycan-turbo-gt': [],
  'nissan-gtr-nismo': [...both(0.712, 0.35, -2.33), ...both(0.567, 0.343, -2.37)],
  'audi-r8-v10': both(0.677, 0.295, -1.81),
  'porsche-911-gt3-rs': both(0.06, 0.32, -2.01),
  'mercedes-amg-gt-black-series': [...both(0.72, 0.308, -2.09), ...both(0.611, 0.31, -2.14)],
  'ferrari-812-competizione': both(0.857, 0.227, -1.91),
  'mclaren-720s': both(0.293, 0.732, -1.83),
  'lamborghini-aventador-svj': both(0.28, 0.603, -2.06),
  'bugatti-chiron-super-sport': [...both(0.414, 0.39, -2.14), ...both(0.414, 0.288, -2.14)],
};

/** 이 차의 배기구. 잰 값이 없는 차는 뒤 범퍼 아래 양쪽으로 어림한다. */
export function exhaustsOf(car: Pick<CarSpec, 'id' | 'dims' | 'engine'>): Vector3[] {
  const { width, length } = car.dims;
  const at = Object.hasOwn(EXHAUSTS, car.id) ? EXHAUSTS[car.id]! : car.engine.electric ? [] : both(width * 0.3, 0.3, -length * 0.46);
  return at.map(([x, y, z]) => new Vector3(x, y, z));
}
