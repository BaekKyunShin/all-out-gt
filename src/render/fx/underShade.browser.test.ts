import { Color, HalfFloatType, Mesh, MeshBasicMaterial, Object3D, OrthographicCamera, PlaneGeometry, Scene, WebGLRenderTarget, WebGLRenderer, DataUtils } from 'three';
import { describe, expect, it } from 'vitest';
import { CARS } from '../../data/cars';
import { UnderShade } from './underShade';

const N = 200, SPAN = 8, spec = CARS[0]!;
/** 위에서 내려다본 회색(0.5 · 알파 −0.4) 노면의 밝기. at(x, z) = 차 원점에서 왼쪽 · 앞으로 m. */
function shoot(turn = 0, on = true) {
  const renderer = new WebGLRenderer({ canvas: document.createElement('canvas') }), target = new WebGLRenderTarget(N, N, { type: HalfFloatType });
  const scene = new Scene();
  scene.background = new Color(0, 0, 0);
  const road = new Mesh(new PlaneGeometry(40, 40).rotateX(-Math.PI / 2), new MeshBasicMaterial());
  road.material.onBeforeCompile = (s) => void (s.fragmentShader = s.fragmentShader.replace('#include <opaque_fragment>', 'gl_FragColor = vec4(vec3(0.5), -0.4);'));
  const shade = new UnderShade(8), car = new Object3D();
  car.rotation.y = turn;
  car.updateMatrixWorld();
  if (on) shade.set(2, car, spec);
  shade.update();
  scene.add(road, shade.root);
  // 위 = +z, 오른쪽 = −x
  const camera = new OrthographicCamera(-SPAN / 2, SPAN / 2, SPAN / 2, -SPAN / 2, 0.1, 50);
  camera.position.set(0, 10, 0);
  camera.up.set(0, 0, 1);
  camera.lookAt(0, 0, 0);
  renderer.setRenderTarget(target);
  renderer.render(scene, camera);
  const calls = renderer.info.render.calls, half = new Uint16Array(N * N * 4);
  renderer.readRenderTargetPixels(target, 0, 0, N, N, half);
  shade.dispose();
  renderer.dispose();
  const at = (x: number, z: number): number[] => {
    const i = (Math.floor((z / SPAN + 0.5) * N) * N + Math.floor((-x / SPAN + 0.5) * N)) * 4;
    return [...half.slice(i, i + 4)].map((v) => DataUtils.fromHalfFloat(v));
  };
  return { at, calls };
}

describe('차 밑 그늘', () => {
  it('차 밑은 거의 검고 차 밖으로 나오면 곧 사라진다. 반사 표시(알파)는 그대로다', () => {
    const { at } = shoot(), { width, length } = spec.dims;
    expect(at(0, 0)[0]).toBeLessThan(0.17);
    expect(at(width / 2 + 0.6, 0)[0]).toBeCloseTo(0.5, 1);
    expect(at(0, length / 2 + 1)[0]).toBeCloseTo(0.5, 1);
    expect(at(0, 0)[3]).toBeCloseTo(-0.4, 2);
    const line = Array.from({ length: 60 }, (_, i) => at(i * 0.05, 0)[0]!);
    line.slice(1).forEach((v, i) => expect(Math.abs(v - line[i]!)).toBeLessThan(0.12));
  });

  it('타이어가 닿은 자리가 가장 검다. 차가 돌면 함께 돈다', () => {
    const { wheelbase, width } = spec.dims, front = (1 - spec.weightFront) * wheelbase, side = width / 2 - 0.15;
    expect(shoot().at(side, front)[0]).toBeLessThan(0.08);
    expect(shoot(Math.PI / 2).at(front, -side)[0]).toBeLessThan(0.08);
  });

  it('차가 없으면 그리지 않고, 있으면 한 번에 그린다', () => {
    expect(shoot(0, false).calls).toBe(1);
    expect(shoot().calls).toBe(2);
  });
});
