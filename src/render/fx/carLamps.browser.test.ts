import { Color, DataTexture, FloatType, HalfFloatType, Mesh, MeshBasicMaterial, Object3D, PerspectiveCamera, PlaneGeometry, RGBAFormat, Scene, Vector3, WebGLRenderTarget, WebGLRenderer } from 'three';
import { describe, expect, it } from 'vitest';
import { resolveConditions } from '../../data/conditions';
import { CarLamps } from './carLamps';

const W = 192, H = 108;
const LAMP = { x: 0.7, y: 0.6, z: 2 };

/** 회색 노면(알파 −0.4 = 젖은 노면의 반사 표시) 위에 차 한 대의 전조등만 켠 장면. */
function shoot(power: number, view: 'front' | 'rear' | 'top' = 'front', tod: 'day' | 'night' = 'night', row = false) {
  const renderer = new WebGLRenderer({ canvas: document.createElement('canvas') });
  const target = new WebGLRenderTarget(W, H, { type: HalfFloatType });
  const scene = new Scene();
  scene.background = new Color(0.02, 0.02, 0.02);
  const flag = new DataTexture(new Float32Array([0.05, 0.05, 0.05, -0.4]), 1, 1, RGBAFormat, FloatType);
  flag.needsUpdate = true;
  const road = new Mesh(new PlaneGeometry(80, 80).rotateX(-Math.PI / 2), new MeshBasicMaterial({ map: flag, transparent: false }));
  // 불투명 재질은 알파를 1로 적는다 → 표시가 남게 그대로 쓴다
  road.material.onBeforeCompile = (s) => void (s.fragmentShader = s.fragmentShader.replace('#include <opaque_fragment>', 'gl_FragColor = vec4(outgoingLight, -0.4);'));
  scene.add(road);
  const camera = new PerspectiveCamera(40, W / H, 0.1, 200);
  const at = { front: [3, 1.2, 12], rear: [3, 1.2, -12], top: [0, 26, 6.001] }[view] as [number, number, number];
  camera.position.set(...at);
  camera.lookAt(view === 'top' ? new Vector3(0, 0, 6) : new Vector3(0, 0.5, 2));
  camera.updateMatrixWorld();
  const lamps = new CarLamps(8);
  scene.add(lamps.root);
  lamps.apply(resolveConditions(tod, 'clear'));
  const car = new Object3D();
  car.updateMatrixWorld();
  lamps.set(3, car, LAMP, power);
  if (row)
    for (const [i, x, z] of [[0, 3.2, 0], [1, -3.2, 0], [2, 6.4, 0], [4, 3.2, -8], [5, 0, -8], [6, -3.2, -8], [7, 6.4, -8]] as const) {
      const next = new Object3D();
      next.position.set(x, 0, z);
      next.updateMatrixWorld();
      lamps.set(i, next, LAMP, power);
    }
  lamps.update();
  renderer.setRenderTarget(target);
  renderer.render(scene, camera);
  const calls = renderer.info.render.calls, px = new Float32Array(W * H * 4);
  const half = new Uint16Array(W * H * 4);
  renderer.readRenderTargetPixels(target, 0, 0, W, H, half);
  for (let i = 0; i < half.length; i++) px[i] = fromHalf(half[i]!);
  const glError = renderer.getContext().getError();
  /** 세계의 한 점이 찍힌 픽셀(rgba). */
  const pixel = (x: number, y: number, z: number): number[] => {
    const p = new Vector3(x, y, z).project(camera), i = (Math.floor((p.y / 2 + 0.5) * H) * W + Math.floor((p.x / 2 + 0.5) * W)) * 4;
    return [...px.slice(i, i + 4)];
  };
  lamps.dispose();
  renderer.dispose();
  return { px, calls, glError, pixel };
}
function fromHalf(h: number): number {
  const s = h & 0x8000 ? -1 : 1, e = (h >> 10) & 31, f = h & 1023;
  return e === 0 ? (s * f) / 2 ** 24 : e === 31 ? NaN : s * 2 ** (e - 15) * (1 + f / 1024);
}

describe('줄지어 선 차들의 전조등', () => {
  it('모두 꺼져 있으면 그리지 않는다', () => {
    const off = shoot(0);
    expect(off.glError).toBe(0);
    expect(off.calls).toBe(1);
  });

  it('켜면 앞에서 알이 희게 타고 둘레로 번진다. 두 짝을 합쳐도 그리기는 두 번(번짐 · 노면)만 는다', () => {
    const off = shoot(0), on = shoot(1);
    expect(on.glError).toBe(0);
    expect(on.calls).toBe(3);
    for (const side of [1, -1]) {
      expect(on.pixel(side * LAMP.x, LAMP.y, LAMP.z)[0]).toBeGreaterThan(1.5);
      const halo = on.pixel(side * (LAMP.x + 0.35), LAMP.y + 0.1, LAMP.z)[0]!, dark = off.pixel(side * (LAMP.x + 0.35), LAMP.y + 0.1, LAMP.z)[0]!;
      expect(halo).toBeGreaterThan(dark * 1.2);
      expect(halo).toBeLessThan(0.6);
    }
    expect([...on.px].every(Number.isFinite)).toBe(true);
  });

  it('뒤에서 보면 알이 보이지 않는다', () => {
    // 차체가 없는 장면이라 그 너머 밝아진 노면은 비친다
    expect(shoot(1, 'rear').pixel(LAMP.x, LAMP.y, LAMP.z)[0]).toBeLessThan(0.2);
  });

  it('차 앞 노면이 밝아지고 가장자리는 서서히 사라진다. 젖은 노면의 반사 표시(알파)는 그대로다', () => {
    const on = shoot(1, 'top'), off = shoot(0, 'top');
    expect(on.pixel(0, 0, 5)[0]).toBeGreaterThan(off.pixel(0, 0, 5)[0]! * 2);
    for (const [x, z] of [[0, 5], [3, 8], [-2, 3]] as const) expect(on.pixel(x, 0, z)[3]).toBeCloseTo(off.pixel(x, 0, z)[3]!, 3);
    // 앞뒤 · 좌우로 훑어 이웃한 칸끼리 뚝 끊기는 데가 없다
    const across = Array.from({ length: 81 }, (_, i) => on.pixel(-8 + i * 0.2, 0, 6)[0]!), along = Array.from({ length: 71 }, (_, i) => on.pixel(0, 0, 2.4 + i * 0.2)[0]!);
    for (const line of [across, along]) {
      const peak = Math.max(...line);
      line.slice(1).forEach((v, i) => expect(Math.abs(v - line[i]!), `${i}`).toBeLessThan(peak * 0.2));
      expect(line.at(-1)).toBeCloseTo(0.05, 2);
    }
  });

  it('여덟 대가 모두 켜도 노면이 하얗게 날아가지 않는다', () => {
    const one = shoot(1, 'top'), all = shoot(1, 'top', 'night', true);
    const peak = (s: typeof one): number => Math.max(...Array.from({ length: 60 }, (_, i) => s.pixel(0, 0, 2.4 + i * 0.1)[0]!));
    expect(peak(all)).toBeLessThan(peak(one) * 1.6);
  });

  it('낮에는 노면을 조금만 밝힌다', () => {
    const night = shoot(1, 'top', 'night'), day = shoot(1, 'top', 'day');
    expect(day.pixel(0, 0, 5)[0]).toBeGreaterThan(0.05);
    expect(day.pixel(0, 0, 5)[0]).toBeLessThan(night.pixel(0, 0, 5)[0]!);
  });
});
