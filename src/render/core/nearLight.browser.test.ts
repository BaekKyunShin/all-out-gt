import { FloatType, Mesh, MeshStandardMaterial, OrthographicCamera, PlaneGeometry, Scene, SpotLight, WebGLRenderer, WebGLRenderTarget, type Material, type Object3D } from 'three';
import { afterAll, describe, expect, it } from 'vitest';
import { CARS } from '../../data/cars';
import { probeSettings, ReflectionProbe } from '../env/reflectionProbe';
import { buildCar } from '../car/buildCar';
import { CAR_MODEL_FITS } from '../car/carModels';
import { createAiCar, loadCarTemplate, loadModelCar } from '../car/modelCar';
import { headlightReach, isHeadlightSoft, softenHeadlight } from './nearLight';

const SIZE = 8;
const renderer = new WebGLRenderer({ canvas: document.createElement('canvas') });
const errors: string[] = [];
renderer.debug.onShaderError = (gl, _p, vs, fs) => errors.push(`${gl.getShaderInfoLog(vs) ?? ''}${gl.getShaderInfoLog(fs) ?? ''}`);
afterAll(() => renderer.dispose());

/** 게임과 같은 전조등이 d(m) 앞의 무광 판 가운데를 비춘 밝기(선형, 자르지 않은 값). */
function lit(material: MeshStandardMaterial, d: number): number {
  const scene = new Scene();
  const lamp = new SpotLight(0xffffff, 320, 140, 0.42, 0.5, 1.6);
  lamp.position.set(0, 0, d);
  scene.add(lamp, lamp.target, new Mesh(new PlaneGeometry(1, 1), material));
  const cam = new OrthographicCamera(-0.05, 0.05, 0.05, -0.05, 0.01, 300);
  cam.position.z = 200;
  const target = new WebGLRenderTarget(SIZE, SIZE, { type: FloatType });
  renderer.setRenderTarget(target);
  renderer.render(scene, cam);
  const px = new Float32Array(4);
  renderer.readRenderTargetPixels(target, SIZE / 2, SIZE / 2, 1, 1, px);
  renderer.setRenderTarget(null);
  target.dispose();
  return px[0]!;
}

const matte = (): MeshStandardMaterial => new MeshStandardMaterial({ color: 0xffffff, roughness: 1, metalness: 0 });

/** root 아래에서 전조등 빛을 그대로 받는(누르지 않은) 재질 이름. */
function raw(root: Object3D): string[] {
  const out: string[] = [];
  let seen = 0;
  root.traverse((o) => {
    const own = (o as Mesh).material as Material | Material[] | undefined;
    for (const m of own ? [own].flat() : []) {
      if (!(m as MeshStandardMaterial).isMeshStandardMaterial) continue;
      seen++;
      if (!isHeadlightSoft(m)) out.push(m.name || m.type);
    }
  });
  expect(seen).toBeGreaterThan(0);
  return out;
}

describe('전조등 셰이더', () => {
  it('차 재질: 먼 곳은 그대로, 가까운 곳은 정한 거리에서 비춘 만큼만 밝다', () => {
    const car = softenHeadlight(matte());
    const plain = matte();
    expect(lit(car, 40) / lit(plain, 40)).toBeCloseTo(1, 3);
    expect(lit(car, 1) / lit(plain, 1)).toBeLessThan(0.05);
    for (const d of [1, 3, 10]) expect(lit(car, d) / lit(plain, headlightReach(d))).toBeCloseTo(1, 2);
    expect(errors).toEqual([]);
  });

  it('도로·벽 같은 다른 재질은 가까워도 밝기가 그대로다', () => {
    softenHeadlight(matte());
    // 2m와 20m의 비 = 거리 감쇠 그대로(거리 끝 창 함수는 20m에서 0.1%)
    expect(lit(matte(), 2) / lit(matte(), 20) / 10 ** 1.6).toBeCloseTo(1, 2);
  });
});

describe('차에 쓰는 재질은 모두 가까운 전조등을 누른다', () => {
  const car = CARS.find((c) => c.id === 'mazda-rx7')!;
  const fit = CAR_MODEL_FITS[car.id]!;

  it('플레이어 실사 차', async () => {
    const model = await loadModelCar(car, fit, 0xffffff);
    expect(raw(model.root)).toEqual([]);
    model.dispose();
  });

  it('상대·친구 차(가까운 버전 · 가벼운 버전)', async () => {
    const model = createAiCar(await loadCarTemplate(car, fit), car, 0xffffff);
    expect(raw(model.root)).toEqual([]);
    // 점무늬로 지워지는 동안의 짝 재질도
    model.melt(0.5);
    expect(raw(model.root)).toEqual([]);
    model.dispose();
  });

  it('직접 만든 차체', () => {
    const model = buildCar(car);
    expect(raw(model.root)).toEqual([]);
    model.dispose();
  });

  it('내 차에 비치는 앞차(반사 프로브 대역)', () => {
    const scene = new Scene();
    const probe = new ReflectionProbe(renderer, scene, probeSettings('medium'));
    expect(raw(scene)).toEqual([]);
    probe.dispose();
  });
});
