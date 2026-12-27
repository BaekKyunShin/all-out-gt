import { afterEach, expect, it, vi } from 'vitest';
import type { Heights } from '../land/heightCodec';
import { ShadePool, shadesOf } from './shades';

const bumpy = (n: number, step: number): Heights => ({ w: n, h: n, step, x0: (-n * step) / 2, z0: (-n * step) / 2, data: Float32Array.from({ length: n * n }, (_, k) => 30 + 25 * Math.sin(k * 0.013) + 18 * Math.cos(Math.floor(k / n) * 0.2)) }) as Heights;

afterEach(() => vi.restoreAllMocks());

it('ShadePool: 워커의 답이 이 스레드의 셈과 비트까지 같고, 땅은 처음 한 번만 보내면 된다', async () => {
  const post = vi.spyOn(Worker.prototype, 'postMessage');
  const ground = { near: bumpy(80, 2), far: bumpy(64, 12) };
  const pool = new ShadePool();
  expect(await pool.run({ ground, azimuth: 150, elevation: 48 })).toEqual(shadesOf(ground, 150, 48));
  expect(await pool.run({ azimuth: 241, elevation: 7 })).toEqual(shadesOf(ground, 241, 7));
  expect(post).toHaveBeenCalledTimes(2);
  pool.close();
});
