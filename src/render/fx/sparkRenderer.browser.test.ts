import { PerspectiveCamera, Scene, WebGLRenderer } from 'three';
import { describe, expect, it } from 'vitest';
import { SparkRenderer } from './sparkRenderer';
import { Sparks } from './sparks';

const SIZE = 200;

/** 카메라 앞 z미터에 세운 불꽃 하나. v = 불꽃 속도, view = 카메라(내 차) 속도, spent = 산 몫(0~1). */
function shoot(v: [number, number, number] | null, view = { vx: 0, vz: 0 }, spent = 0.05, z = 5, width = 0.015) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = SIZE;
  const gl3 = new WebGLRenderer({ canvas, preserveDrawingBuffer: true });
  gl3.setSize(SIZE, SIZE, false);
  const scene = new Scene(), camera = new PerspectiveCamera(60, 1, 0.1, 100);
  camera.position.set(0, 1, 0);
  camera.lookAt(0, 1, 5);
  camera.updateMatrixWorld();
  const pool = new Sparks(8), sparks = new SparkRenderer(scene, 8);
  if (v) {
    pool.spawn({ x: 0, y: 1, z, vx: v[0], vy: v[1], vz: v[2], life: 1, width, heat: 1, drag: 0, bounce: 0 });
    pool.age[0] = spent;
  }
  sparks.sync(pool, view);
  gl3.render(scene, camera);
  const gl = gl3.getContext(), px = new Uint8Array(SIZE * SIZE * 4);
  gl.readPixels(0, 0, SIZE, SIZE, gl.RGBA, gl.UNSIGNED_BYTE, px);
  const calls = gl3.info.render.calls, error = gl.getError();
  let x0 = SIZE, x1 = -1, y0 = SIZE, y1 = -1, best = 0, color = [0, 0, 0];
  for (let i = 0; i < SIZE * SIZE; i++) {
    const [r, g, b] = [px[i * 4]!, px[i * 4 + 1]!, px[i * 4 + 2]!];
    if (r + g + b < 40) continue;
    const x = i % SIZE, y = Math.floor(i / SIZE);
    x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
    if (r + g + b > best) { best = r + g + b; color = [r, g, b]; }
  }
  sparks.dispose();
  gl3.dispose();
  return { calls, error, w: x1 - x0 + 1, h: y1 - y0 + 1, best, color };
}

describe('SparkRenderer', () => {
  it('불꽃이 없으면 아무것도 그리지 않는다', () => {
    const none = shoot(null);
    expect(none.error).toBe(0);
    expect(none.best).toBe(0);
  });

  it('가는 줄기를 움직이는 쪽으로 길게 그린다', () => {
    const up = shoot([0, 14, 0]);
    expect(up.error).toBe(0);
    expect(up.calls).toBe(1);
    expect(up.w).toBeLessThanOrEqual(4);
    expect(up.h).toBeGreaterThan(6);
    const side = shoot([14, 0, 0]);
    expect(side.h).toBeLessThanOrEqual(4);
    expect(side.w).toBeGreaterThan(6);
  });

  it('막 태어난 불꽃의 꼬리는 날아온 만큼만 뻗는다(닿은 곳보다 앞에서 시작하지 않는다)', () => {
    const born = shoot([0, 14, 0], undefined, 0.004), grown = shoot([0, 14, 0], undefined, 0.05); // 1m = 35픽셀
    expect(born.best).toBeGreaterThan(40);
    expect(born.h).toBeLessThanOrEqual(4);
    expect(grown.h).toBeGreaterThan(born.h * 2);
  });

  it('카메라 바로 앞을 스쳐도 널빤지처럼 굵어지지 않는다', () => {
    const near = shoot([0, 14, 0], undefined, 0.05, 1, 0.06); // 그대로 그리면 10픽셀
    expect(near.best).toBeGreaterThan(40);
    expect(near.w).toBeLessThanOrEqual(4);
    expect(near.h).toBeGreaterThan(20);
  });

  it('차와 나란히 나는 불꽃은 늘어나지 않는다(카메라에서 본 움직임만큼만 번진다)', () => {
    const along = shoot([30, 0, 0], { vx: 30, vz: 0 });
    expect(along.best).toBeGreaterThan(100);
    expect(along.w).toBeLessThanOrEqual(5);
  });

  it('식으면서 어둡고 붉어진다', () => {
    const hot = shoot([0, 14, 0], undefined, 0.05), cold = shoot([0, 14, 0], undefined, 0.6);
    expect(cold.best).toBeGreaterThan(40);
    expect(cold.best).toBeLessThan(hot.best);
    expect(cold.color[1]! / cold.color[0]!).toBeLessThan(hot.color[1]! / hot.color[0]!);
  });
});
