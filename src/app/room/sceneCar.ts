import type { Mesh, Object3D, Texture, WebGLRenderer } from 'three';
import type { CarModel } from '../../render/car/buildCar';
import { modelFitFor } from '../../render/car/carModels';
import { createAiCar, loadCarTemplate } from '../../render/car/modelCar';
import type { RoomCarsDeps } from './roomCars';

/** 숨은 탭에서는 rAF가 돌지 않는다: 그래도 받기가 멈추지 않게 이만큼(ms)만 기다린다. */
const FRAME_AT_MOST = 100;
const nextFrame = (): Promise<void> =>
  new Promise((done) => {
    const timer = setTimeout(done, FRAME_AT_MOST);
    requestAnimationFrame(() => {
      clearTimeout(timer);
      done();
    });
  });

/** 보이는 재질이 쓰는 텍스처 모두(한 번씩). */
function texturesOf(root: Object3D): Set<Texture> {
  const out = new Set<Texture>();
  root.traverseVisible((o) => {
    if ((o as Mesh).isMesh) for (const m of [(o as Mesh).material].flat()) for (const v of Object.values(m)) if ((v as Texture | null)?.isTexture) out.add(v as Texture);
  });
  return out;
}

/**
 * 대기실에 세울 차 한 대를 받는다: 원본(레이스의 친구 차와 같은 것을 나눠 쓴다) → 셰이더 → 텍스처를 한 프레임에 하나씩. 끼울 때 화면이 멈추지 않게
 * 다 올린 뒤에 준다. 못 받으면 거부한다. warm = 셰이더를 미리 짓기(Game의 다른 차와 같은 길 — 반사맵까지 입힌 채로). near = 텍스처까지 쓰는 가까운 버전(그리는 시간은 같고 그래픽 메모리를 더 쓴다 — 낮은 품질이면 false).
 */
export function sceneCar(renderer: WebGLRenderer, warm: (model: CarModel) => Promise<void>, { near = true, devModel = false } = {}): RoomCarsDeps['load'] {
  return async (spec, paint) => {
    const fit = modelFitFor(spec, devModel);
    if (!fit) throw new Error(`실사 모델이 없는 차: ${spec.id}`);
    const car = createAiCar(await loadCarTemplate(spec, fit), spec, paint);
    car.setNear(near);
    await warm(car);
    // 판으로 떠날 때 지우는 점무늬의 셰이더도: 텍스처를 올리는 동안 뒤에서 지어진다
    car.melt(0.5);
    const dotted = warm(car);
    car.melt(0);
    for (const t of texturesOf(car.root)) {
      await nextFrame();
      renderer.initTexture(t);
    }
    await dotted;
    await nextFrame();
    return car;
  };
}
