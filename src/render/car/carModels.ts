import { assetUrl } from '../../core/assetUrl';
import { carModelFile } from '../../data/carFiles';
import type { CarSpec } from '../../sim/vehicle/types';
import type { ModelFit } from './modelCar';

/**
 * 받은 모델은 두 계열의 재질 이름 규칙을 쓴다.
 * - 'Max' 계열: CarPaint(트림 제외)·LightGlass…Red·TireBlur
 * - 'Reward' 계열: …Paint_Material·RED_GLASS·…3DWheel…(타이어+림 한 재질)
 * 바퀴는 타이어(바퀴) 재질·노드 이름으로 자동으로 찾고, 앞뒤는 빨간 불빛 쪽을 뒤로 본다.
 */
const TIRE = 'tire|tyre|3dwheel|wheel1a_3d';
const BRAKE = 'red_glass|light.*red|tail';
const urlOf = (id: string): string => assetUrl(carModelFile(id));

function maxFamily(id: string, extra: Partial<ModelFit> = {}): ModelFit {
  return { url: urlOf(id), paint: 'carpaint(?!.*trim)', brake: BRAKE, head: 'light.*clear|headl', tire: TIRE, ...extra };
}

function rewardFamily(id: string, extra: Partial<ModelFit> = {}): ModelFit {
  return { url: urlOf(id), paint: 'paint_material', brake: BRAKE, head: '^$', tire: TIRE, ...extra };
}

/** 실사 모델 목록(차 id → 맞춤 설정). scripts/assets/cars.mjs로 받아 optimize-car.mjs로 줄이고 담아 public/assets/cars/에 둔다. */
export const CAR_MODEL_FITS: Partial<Record<string, ModelFit>> = {
  // 범퍼 아래 빨간 렌즈는 반사판(가운데 투명 칸은 후진등) — 미등과 같은 재질이라 메시 이름으로 가린다. 이름은 GLTFLoader가 노드 이름
  // `mazda:BumperR6_…`에서 `:`를 지운 것(노드 하나에 프리미티브 하나라 메시 이름 = 노드 이름).
  'mazda-rx7': maxFamily('mazda-rx7', { reflector: '^mazdaBumperR' }),
  'audi-r8-v10': maxFamily('audi-r8-v10'),
  'mercedes-amg-gt-black-series': maxFamily('mercedes-amg-gt-black-series', { tail: { height: [0.6, 0.85], lit: [0.04, 0.08], gain: 4.5 } }),
  'ford-mustang-gt500': rewardFamily('ford-mustang-gt500'),
  'bmw-m4-csl': rewardFamily('bmw-m4-csl'),
  'porsche-taycan-turbo-gt': rewardFamily('porsche-taycan-turbo-gt', { tail: { height: [0.6, 1], lit: [0.08, 0.18], gain: 2 } }),
  'nissan-gtr-nismo': rewardFamily('nissan-gtr-nismo'),
  'porsche-911-gt3-rs': rewardFamily('porsche-911-gt3-rs'),
  'ferrari-812-competizione': rewardFamily('ferrari-812-competizione', { tail: { height: [0.7, 1], lit: [0.06, 0.2], gain: 2 } }),
  'mclaren-720s': rewardFamily('mclaren-720s', { tail: { height: [0.64, 0.9], lit: [0.08, 0.17], gain: 2 } }),
  // 이 모델만 차체 도장 재질 이름이 RED_PAINT다(다른 차의 RED_PAINT는 색을 바꾸지 않는 강조색이라 계열 규칙에는 넣지 않는다).
  'lamborghini-aventador-svj': rewardFamily('lamborghini-aventador-svj', { paint: '^red_paint$' }),
  'bugatti-chiron-super-sport': rewardFamily('bugatti-chiron-super-sport'),
};

/** 개발 확인용 실사 모델(three.js 예제 페라리 458, 배포 안 함). 먼저 node scripts/assets/dev-model.mjs */
export const DEV_MODEL_FIT: ModelFit = {
  url: '/dev-assets/ferrari.opt.glb',
  wheels: ['wheel_fl', 'wheel_fr', 'wheel_rl', 'wheel_rr'],
  paint: 'Body_Color',
  brake: 'Taillight',
  head: 'Projector',
};

export function modelFitFor(car: CarSpec, dev: boolean): ModelFit | undefined {
  return dev ? DEV_MODEL_FIT : CAR_MODEL_FITS[car.id];
}
