import { describe, expect, it } from 'vitest';
import { makeRaster } from '../../land/bake/raster';
import { cliffGrain, detailAt, pickRock, rockDetail, steepness, stretched, wallGrain, wander } from './rock';

/** 왼쪽 절반은 결 있는 회색 바위, 오른쪽 위는 풀밭, 오른쪽 아래는 밋밋한 눈. */
const photo = makeRaster(256, 256, 1, 0, 0, 3);
for (let j = 0; j < 256; j++) {
  for (let i = 0; i < 256; i++) {
    const wave = 1 + 0.35 * Math.sin(i * 1.3) * Math.sin(j * 0.9);
    const c = i < 128 ? [0.3 * wave, 0.3 * wave, 0.29 * wave] : j < 128 ? [0.09 * wave, 0.16 * wave, 0.04] : [0.8, 0.8, 0.8];
    photo.data.set(c, (j * 256 + i) * 3);
  }
}

describe('가파른 벽에 빌려 쓰는 실제 바위 결', () => {
  it('pickRock: 풀밭과 밋밋한 눈을 피해 결이 살아 있는 회색 바위 네모를 고른다', () => {
    const p = pickRock(photo, 64);
    expect(p.x + 64).toBeLessThanOrEqual(130);
  });

  it('rockDetail: 큰 명암은 빼고 결만 남긴다 — 평균은 1, 되풀이해도 이음매가 없다', () => {
    const d = rockDetail(photo, 20, 20, 64);
    let sum = 0;
    let jump = 0;
    for (let v = 0; v < 128; v++) for (let u = 0; u < 128; u++) sum += detailAt(d, u, v);
    expect(sum / 128 ** 2).toBeCloseTo(1, 1);
    const L = d.n * d.step;
    for (let v = 0; v < L; v++) jump = Math.max(jump, Math.abs(detailAt(d, L - 0.1, v) - detailAt(d, L + 0.1, v)), Math.abs(detailAt(d, v, -0.1) - detailAt(d, v, 0.1)));
    expect(jump).toBeLessThan(0.15);
    // 거울 대칭이 아니다(접어 되풀이하면 축 양쪽이 똑같다).
    let mirror = 0;
    for (let k = 1; k < 24; k++) mirror += Math.abs(detailAt(d, L + k, 10) - detailAt(d, L - k, 10));
    expect(mirror).toBeGreaterThan(0.5);
  });

  it('wallGrain: 한 무늬(64m)를 넘어가도 그대로 되풀이되지 않는다', () => {
    const d = rockDetail(photo, 20, 20, 64);
    let same = 0;
    let own = 0;
    for (let k = 0; k < 400; k++) {
      const u = (k * 7) % 90;
      const v = (k * 13) % 110;
      same += Math.abs(wallGrain(d, u, v) - wallGrain(d, u + d.n * d.step, v));
      own += Math.abs(wallGrain(d, u, v) - wallGrain(d, u + 5, v + 9));
    }
    expect(same).toBeGreaterThan(own * 0.4);
  });

  it('wallGrain: 옆으로도 아래로도 비슷하게 잘다 — 한쪽으로 늘이면 비스듬한 벽에서 붓 자국이 된다', () => {
    // 방향이 없는 결(칸마다 다른 밝기)을 준다.
    const n = 128;
    const even = { n, step: 0.5, data: Float32Array.from({ length: n * n }, (_, k) => 0.7 + 0.6 * ((Math.imul(k ^ (k >> 7), 2654435761) >>> 0) / 2 ** 32)) };
    let across = 0;
    let down = 0;
    for (let k = 0; k < 3000; k++) {
      const u = (k * 7.31) % 290;
      const v = (k * 3.17) % 310;
      across += Math.abs(wallGrain(even, u, v) - wallGrain(even, u + 0.4, v));
      down += Math.abs(wallGrain(even, u, v) - wallGrain(even, u, v + 0.4));
    }
    expect(across / down).toBeGreaterThan(0.85);
    expect(across / down).toBeLessThan(1.2);
  });

  it('cliffGrain: 세계 좌표로 입힌다 — 어느 쪽을 보는 벽이든 높이가 바뀌면 결이 바뀌고, 방향이 돌아도 튀지 않는다', () => {
    const d = rockDetail(photo, 20, 20, 64);
    for (const [nx, nz] of [[1, 0], [0, 1], [0.7, 0.7]] as const) {
      let vary = 0;
      for (let y = 0; y < 60; y += 2) vary += Math.abs(cliffGrain(d, 10, y, 20, nx, nz) - cliffGrain(d, 10, y + 2, 20, nx, nz));
      expect(vary / 30).toBeGreaterThan(0.03);
    }
    expect(cliffGrain(d, 10, 5, 20, 0.7, 0.71)).toBeCloseTo(cliffGrain(d, 10, 5, 20, 0.71, 0.7), 1);
  });

  it('steepness: 60°까지는 사진 그대로, 80°부터는 모두 빌린 결', () => {
    const at = (deg: number): number => steepness(Math.cos((deg * Math.PI) / 180));
    expect(at(60)).toBe(0);
    expect(at(72)).toBeGreaterThan(0.2);
    expect(at(80)).toBe(1);
  });

  it('wander: 벽을 따라 내려가도 이어지던 색 띠를 끊는다 — 비키는 거리는 17m 안', () => {
    let far = 0;
    let kept = 0;
    let n = 0;
    for (let u = 0; u < 200; u += 5) {
      for (let v = 0; v < 200; v += 5) {
        const stripe = (dv: number): number => Math.sin((u + wander(u, v + dv)) / 3);
        far = Math.max(far, Math.abs(wander(u, v)));
        kept += Math.abs(stripe(0) - stripe(15)) < 0.2 ? 1 : 0;
        n++;
      }
    }
    expect(far).toBeLessThan(17);
    expect(kept / n).toBeLessThan(0.3);
    expect(stretched(Math.cos((55 * Math.PI) / 180))).toBe(0);
    expect(stretched(Math.cos((72 * Math.PI) / 180))).toBeGreaterThan(0.98);
  });
});
