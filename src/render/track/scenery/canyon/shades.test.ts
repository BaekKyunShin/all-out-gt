import { DataUtils } from 'three';
import { describe, expect, it } from 'vitest';
import type { Heights } from '../land/heightCodec';
import { shadeDesk, shadesOf, toHalf } from './shades';

const bumpy = (n: number, step: number): Heights => ({ w: n, h: n, step, x0: (-n * step) / 2, z0: (-n * step) / 2, data: Float32Array.from({ length: n * n }, (_, k) => 30 + 25 * Math.sin(k * 0.013) + 18 * Math.cos(Math.floor(k / n) * 0.2)) }) as Heights;

describe('shadesOf(그늘 한 벌)', () => {
  it('반정밀도 바꾸기가 three와 비트까지 같다', () => {
    const values = [0, -0, 1, -1, -1e4, 65504, 0.1, 1e-5, 6e-8, -6e-5, ...Array.from({ length: 4000 }, (_, k) => (k - 2000) * 0.37 + Math.sin(k) * 0.01)];
    expect([...toHalf(Float32Array.from(values))]).toEqual(values.map((v) => DataUtils.toHalfFloat(Math.fround(v))));
  });

  it('땅은 처음 한 번만 보내면 되고, 해의 자리마다 바로 셈한 것과 같다', async () => {
    const ground = { near: bumpy(80, 2), far: bumpy(64, 12) };
    const desk = shadeDesk();
    for (const [azimuth, elevation] of [[150, 48], [241, 7], [150, 48]] as const) {
      const got = await desk({ ground: azimuth === 150 && elevation === 48 ? ground : undefined, azimuth, elevation });
      expect(got).toEqual(shadesOf(ground, azimuth, elevation));
    }
  });
});
