import { Color, FloatType, PerspectiveCamera, Scene, Vector3, WebGLRenderer, WebGLRenderTarget } from 'three';
import { describe, expect, it } from 'vitest';
import { SHARP } from '../core/motionBlur';
import { SnowRenderer } from './snowRenderer';
import { SNOW_BIGGEST, SNOW_LOOK, SnowSpray } from './snowSpray';

/** 카메라 앞 dist(m)에 눈 입자 n개를 놓고 그려, 바탕과 달라진 픽셀의 비율 · 가장 밝은 값 · 가운데에서 가장 멀리 칠한 거리(화면 높이 비율)를 돌려준다. */
function shoot(dist: number, { n = 1, size = SNOW_BIGGEST, look = SNOW_LOOK.plume as number, y = 1.5, seed = 0.3, side: SIZE = 200 } = {}): { shades: number; covered: number; brightest: number; reach: number; calls: number; glError: number; mark: number } {
  const canvas = document.createElement('canvas');
  const gl = new WebGLRenderer({ canvas, preserveDrawingBuffer: true });
  gl.setSize(SIZE, SIZE, false);
  const scene = new Scene();
  scene.background = new Color(0x202020);
  const camera = new PerspectiveCamera(70, 1, 0.1, 500);
  camera.position.set(0, 1.7, 0);
  camera.lookAt(0, 1.7, 10);
  camera.updateMatrixWorld();
  const snow = new SnowSpray(100), view = new SnowRenderer(scene, 100);
  for (let k = 0; k < n; k++) snow.pool.spawn({ x: 0, y, z: dist, vx: 0, vy: 0, vz: 0, life: 1, size0: size, size1: size, r: seed, g: 0, b: look, a: 0.9, drag: 0, gravity: 0, glow: false });
  snow.update(0.2);
  view.sync(snow, { vx: 0, vz: 0 });
  gl.render(scene, camera);
  const calls = gl.info.render.calls;
  const c = gl.getContext(), px = new Uint8Array(SIZE * SIZE * 4);
  c.readPixels(0, 0, SIZE, SIZE, c.RGBA, c.UNSIGNED_BYTE, px);
  const mid = new Vector3(0, y, dist).project(camera), at = { x: (mid.x + 1) * SIZE / 2, y: (mid.y + 1) * SIZE / 2 };
  let covered = 0, brightest = 0, reach = 0;
  for (let i = 0; i < px.length; i += 4) {
    if (Math.abs(px[i]! - 0x20) > 4) {
      covered++;
      reach = Math.max(reach, Math.hypot(((i / 4) % SIZE) + 0.5 - at.x, Math.floor(i / 4 / SIZE) + 0.5 - at.y));
    }
    brightest = Math.max(brightest, px[i]!);
  }
  // 모션 블러가 읽는 알파(실수 버퍼에 그려 본다)
  const target = new WebGLRenderTarget(SIZE, SIZE, { type: FloatType }), raw = new Float32Array(SIZE * SIZE * 4);
  gl.setRenderTarget(target);
  gl.render(scene, camera);
  gl.readRenderTargetPixels(target, 0, 0, SIZE, SIZE, raw);
  let mark = 0;
  for (let i = 3; i < raw.length; i += 4) mark = Math.max(mark, raw[i]!);
  target.dispose();
  const shades = new Set(px.filter((_, i) => i % 4 === 0)).size;
  const out = { shades, covered: covered / (SIZE * SIZE), brightest, reach: reach / SIZE, calls, glError: c.getError(), mark };
  view.dispose();
  gl.dispose();
  return out;
}

describe('SnowRenderer', () => {
  it('눈이 없으면 그리지 않고, 있으면 몇 개든 한 번에 그린다', () => {
    const none = shoot(8, { n: 0 }), many = shoot(8, { n: 20 });
    expect(none.glError).toBe(0);
    expect(none.calls).toBe(0);
    expect(many.glError).toBe(0);
    expect(many.calls).toBe(1);
    expect(many.brightest).toBeGreaterThan(150);
  });

  it('카메라 코앞의 눈구름은 사라져 앞을 가리지 않는다', () => {
    expect(shoot(1).covered).toBe(0);
    expect(shoot(8).covered).toBeGreaterThan(0.01);
  });

  it('가까워도 화면 높이의 3분의 1을 넘게 차지하지 않는다(그리는 넓이 상한)', () => {
    for (const dist of [2.5, 3.5, 5]) expect(shoot(dist, { n: 5 }).covered).toBeLessThan(0.12);
  });

  it('어느 쪽으로 돌린 무늬든 둥근 테두리 안에 있다(네모로 잘린 선이 드러나지 않는다)', () => {
    const radius = (SNOW_BIGGEST / 2) * (0.5 / Math.tan((35 * Math.PI) / 180)) / 9;
    for (let k = 0; k < 16; k++) expect(shoot(9, { seed: (k + 0.5) / 16 }).reach, `무늬 ${k}`).toBeLessThan(radius);
  });

  it('눈덩이는 모션 블러가 줄로 번지게 하지 않는다(눈구름은 배경과 함께 번진다)', () => {
    expect(shoot(6, { size: 0.2, look: SNOW_LOOK.grain }).mark).toBeGreaterThan(SHARP.opacity / 2);
    expect(shoot(6).mark).toBeLessThan(SHARP.opacity / 100);
  });

  it('눈덩이는 속이 찬 흰 덩이다(가장자리만 흐린 점이 아니라)', () => {
    const chunk = shoot(3, { size: 0.2, look: SNOW_LOOK.grain, y: 1.7, side: 1000 });
    expect(chunk.covered).toBeGreaterThan(0.000015); // 울퉁불퉁한 덩이라 화면 높이 0.85% 원(약 0.00006)의 3분의 1쯤
    expect(chunk.brightest).toBeGreaterThan(200);
  });

  it('눈덩이의 가장자리는 부드럽다(오려 붙인 종잇조각처럼 딱 잘리지 않게)', () => {
    const { shades } = shoot(3, { size: 0.2, look: SNOW_LOOK.grain, y: 1.7, side: 1000 });
    expect(shades).toBeGreaterThan(12);
  });

  it('코앞의 눈덩이도 커다란 공이 되지 않는다', () => {
    expect(shoot(1.8, { size: 0.2, look: SNOW_LOOK.grain, y: 1.7 }).covered).toBeLessThan(0.001);
  });

  it('먼 알갱이도 점으로 보인다', () => {
    const far = shoot(25, { size: 0.05, look: SNOW_LOOK.grain, n: 3 });
    expect(far.covered).toBeGreaterThan(0);
    expect(far.brightest).toBeGreaterThan(60);
  });
});
