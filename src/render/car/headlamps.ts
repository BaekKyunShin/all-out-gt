import type { CarSpec } from '../../sim/vehicle/types';

/** 전조등 한 짝의 가운데(차 원점 기준 m, +z 앞 · y 위). 반대쪽은 x만 뒤집는다. */
export interface Headlamp {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

/**
 * 차마다의 전조등 자리: 받은 모델을 앞에서 찍어 알 하나(여럿이면 그 가운데)를 짚고 깊이를 잰 값(2026-12-23).
 * 램프 재질은 모델마다 이름도 덩어리도 달라(후드 위 깜빡이와 한 덩어리, 유리 속 조각 수백 개) 정점에서 어림하면 엉뚱한 데가 빛난다.
 * 차 모델을 바꾸면 headlamps.browser.test.ts가 깨진다.
 */
export const HEADLAMPS: Readonly<Record<string, Headlamp>> = {
  // 숨은 전조등이 접혀 있어 그 아래 앞 램프가 대신 켜진다
  'mazda-rx7': { x: 0.61, y: 0.51, z: 1.905 },
  'ford-mustang-gt500': { x: 0.746, y: 0.675, z: 1.777 },
  'bmw-m4-csl': { x: 0.65, y: 0.635, z: 1.963 },
  'porsche-taycan-turbo-gt': { x: 0.761, y: 0.667, z: 2.085 },
  'nissan-gtr-nismo': { x: 0.73, y: 0.71, z: 1.873 },
  'audi-r8-v10': { x: 0.7, y: 0.57, z: 2.178 },
  'porsche-911-gt3-rs': { x: 0.679, y: 0.694, z: 2.058 },
  'mercedes-amg-gt-black-series': { x: 0.71, y: 0.6, z: 1.948 },
  'ferrari-812-competizione': { x: 0.73, y: 0.66, z: 2.004 },
  'mclaren-720s': { x: 0.76, y: 0.6, z: 2.093 },
  'lamborghini-aventador-svj': { x: 0.716, y: 0.56, z: 2.252 },
  'bugatti-chiron-super-sport': { x: 0.68, y: 0.585, z: 2.023 },
};

/** 이 차의 전조등 자리. 잰 값이 없는 차는 치수로 어림한다. */
export function headlampOf(car: Pick<CarSpec, 'id' | 'dims'>): Headlamp {
  if (Object.hasOwn(HEADLAMPS, car.id)) return HEADLAMPS[car.id]!;
  const { length, width, height } = car.dims;
  return { x: width * 0.35, y: height * 0.48, z: length * 0.44 };
}
