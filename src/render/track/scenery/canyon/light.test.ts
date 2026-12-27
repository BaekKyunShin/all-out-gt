import { describe, expect, it } from 'vitest';
import { resolveConditions } from '../../../../data/conditions';
import { CANYON_CIRCUIT } from '../../../../data/tracks/canyon';
import type { Heights } from '../land/heightCodec';
import { CanyonLight } from './light';
import { toHalf } from './shades';

/** 평지에 남북으로 뻗은 높이 60m의 벽(x = 0). */
const plain = (n: number, step: number): Heights => {
  const x0 = (-n * step) / 2;
  const data = Float32Array.from({ length: n * n }, (_, k) => (Math.abs(x0 + (k % n) * step) < step * 1.5 ? 60 : 0));
  return { w: n, h: n, step, x0, z0: x0, data } as Heights;
};

describe('CanyonLight(그 자리에 해가 닿는가)', () => {
  const light = new CanyonLight();
  light.setHeights(plain(200, 4), plain(200, 16));

  it('노을의 낮은 해는 벽 너머에 긴 그늘을 드리우고, 해 쪽은 볕이다', () => {
    const c = resolveConditions('sunset', 'clear', CANYON_CIRCUIT.look);
    light.apply(c);
    const toSun = Math.sign(Math.sin((c.sunAzimuthDeg * Math.PI) / 180));
    expect(light.sunAt(toSun * 60, 0)).toBeGreaterThan(0.95);
    expect(light.sunAt(-toSun * 60, 0)).toBeLessThan(0.05);
  });

  it('prepare: 미리 셈해 둔 그늘을 그대로 끼운다. 그사이 다른 시간대를 물었으면 마지막 것만 남고, release 뒤에는 그 자리에서 셈한다', async () => {
    const at = (time: 'day' | 'sunset' | 'night') => resolveConditions(time, 'clear', CANYON_CIRCUIT.look);
    /** 셈한 때를 알 수 있게: prepare 뒤에 땅을 다른 모양으로 바꾼다. */
    const made = async (before: () => Promise<unknown>, time: 'day' | 'sunset' | 'night'): Promise<{ early: boolean }> => {
      const [near, far] = [plain(200, 4), plain(200, 16)];
      const own = new CanyonLight();
      own.setHeights(near, far);
      ready = own;
      own.apply(at('night'));
      const base = own.uniforms.canyonShade.value;
      await before();
      expect(own.uniforms.canyonShade.value, '끼우지는 않는다').toBe(base);
      near.data.fill(500);
      own.apply(at(time));
      const { data } = own.uniforms.canyonShade.value.image as { data: Uint16Array };
      return { early: data.every((v) => v < toHalf(Float32Array.of(100))[0]! || v >= 0x8000) };
    };
    let ready!: CanyonLight;
    expect(await made(() => ready.prepare(at('sunset')), 'sunset')).toEqual({ early: true });
    expect(await made(() => Promise.all([ready.prepare(at('day')), ready.prepare(at('sunset'))]), 'sunset')).toEqual({ early: true });
    expect(await made(() => Promise.all([ready.prepare(at('day')), ready.prepare(at('sunset'))]), 'day')).toEqual({ early: false });
    expect(await made(async () => {
      await ready.prepare(at('sunset'));
      ready.release();
    }, 'sunset')).toEqual({ early: false });
  });

  it('흐린 날과 코스 밖은 볕으로 친다(그늘이 없다)', () => {
    light.apply(resolveConditions('day', 'fog', CANYON_CIRCUIT.look));
    expect(light.sunAt(-60, 0)).toBe(1);
    light.apply(resolveConditions('sunset', 'clear', CANYON_CIRCUIT.look));
    expect(light.sunAt(5000, 0)).toBe(1);
  });
});
