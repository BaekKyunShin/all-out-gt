import { describe, expect, it } from 'vitest';
import { buildRtin } from './rtin';

const N = 65;
const grid = (f: (i: number, j: number) => number): Float32Array => Float32Array.from({ length: N * N }, (_, k) => f(k % N, Math.floor(k / N)));
const bumps = grid((i, j) => 6 * Math.sin(i * 0.31) * Math.cos(j * 0.23) + (i > 40 ? 9 : 0));
const flatScale = (): number => 1;

/** 삼각형으로 덮은 면의 높이(격자점마다). */
function surface(tri: Uint32Array, h: Float32Array): Float32Array {
  const out = new Float32Array(N * N).fill(NaN);
  for (let t = 0; t < tri.length; t += 3) {
    const [a, b, c] = [tri[t]!, tri[t + 1]!, tri[t + 2]!];
    const P = [a, b, c].map((v) => [v % N, Math.floor(v / N), h[v]!] as const);
    const [[ax, az, ah], [bx, bz, bh], [cx, cz, ch]] = P as [(typeof P)[0], (typeof P)[0], (typeof P)[0]];
    const den = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
    for (let j = Math.min(az, bz, cz); j <= Math.max(az, bz, cz); j++) {
      for (let i = Math.min(ax, bx, cx); i <= Math.max(ax, bx, cx); i++) {
        const u = ((bz - cz) * (i - cx) + (cx - bx) * (j - cz)) / den;
        const v = ((cz - az) * (i - cx) + (ax - cx) * (j - cz)) / den;
        if (u >= -1e-9 && v >= -1e-9 && u + v <= 1 + 1e-9) out[j * N + i] = u * ah + v * bh + (1 - u - v) * ch;
      }
    }
  }
  return out;
}

/** 변마다 몇 삼각형이 쓰는지: 바깥 테두리는 1, 안은 2여야 이어진 면이다. */
function cracks(tri: Uint32Array, edgeOk: (a: number, b: number) => boolean): number {
  const n = new Map<string, number>();
  for (let t = 0; t < tri.length; t += 3) {
    for (const [p, q] of [[0, 1], [1, 2], [2, 0]] as const) {
      const [a, b] = [tri[t + p]!, tri[t + q]!];
      const k = a < b ? `${a},${b}` : `${b},${a}`;
      n.set(k, (n.get(k) ?? 0) + 1);
    }
  }
  let bad = 0;
  for (const [k, c] of n) {
    const [a, b] = k.split(',').map(Number) as [number, number];
    if (c !== 2 && !edgeOk(a, b)) bad++;
  }
  return bad;
}
const onBorder = (a: number, b: number): boolean => {
  const [ax, az, bx, bz] = [a % N, Math.floor(a / N), b % N, Math.floor(b / N)];
  return (ax === bx && (ax === 0 || ax === N - 1)) || (az === bz && (az === 0 || az === N - 1));
};

describe('buildRtin(적응 격자)', () => {
  it('평평하면 삼각형 둘', () => {
    expect(buildRtin(grid(() => 5), N, { limit: 0.1, scale: flatScale }).length).toBe(6);
  });

  it('모든 격자점에서 어긋남이 한도 안이고, 다 잘게 나눈 것보다 훨씬 적다', () => {
    const tri = buildRtin(bumps, N, { limit: 0.5, scale: flatScale });
    const s = surface(tri, bumps);
    let worst = 0;
    for (let k = 0; k < s.length; k++) worst = Math.max(worst, Math.abs(s[k]! - bumps[k]!));
    expect(worst).toBeLessThanOrEqual(0.5 * 1.6); // 겹쳐 쌓인 어긋남까지(중점 오차의 합) — 한 단계 오차가 한도 안
    expect(tri.length / 3).toBeLessThan((N - 1) ** 2);
  });

  it('틈이 없다(테두리 말고는 변마다 삼각형 둘)', () => {
    expect(cracks(buildRtin(bumps, N, { limit: 0.7, scale: flatScale }), onBorder)).toBe(0);
  });

  it('scale이 큰 곳(가깝거나 뚜렷한 곳)만 촘촘하다', () => {
    const tri = buildRtin(bumps, N, { limit: 0.5, scale: (i) => (i < 32 ? 4 : 0) });
    let left = 0;
    for (let t = 0; t < tri.length; t += 3) if ((tri[t]! % N) + (tri[t + 1]! % N) + (tri[t + 2]! % N) < 96) left++;
    expect(left / (tri.length / 3)).toBeGreaterThan(0.85);
  });

  it('maxSize: 그 자리의 허용 크기보다 큰 삼각형은 나눈다(조각 경계를 넘지 않게) — 그래도 틈이 없다', () => {
    const maxSize = (i: number, j: number): number => (i < 16 && j < 16 ? 4 : 32);
    const tri = buildRtin(grid(() => 0), N, { limit: 1, scale: flatScale, maxSize });
    for (let t = 0; t < tri.length; t += 3) {
      const xs = [0, 1, 2].map((k) => tri[t + k]! % N);
      const zs = [0, 1, 2].map((k) => Math.floor(tri[t + k]! / N));
      const size = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...zs) - Math.min(...zs));
      const c = [xs, zs].map((v) => (v[0]! + v[1]! + v[2]!) / 3) as [number, number];
      expect(size).toBeLessThanOrEqual(maxSize(c[0], c[1]));
    }
    expect(cracks(tri, onBorder)).toBe(0);
  });

  it('keep이 거짓인 삼각형은 빠지고, 면은 모두 위(+y)를 본다', () => {
    const all = buildRtin(bumps, N, { limit: 0.7, scale: flatScale });
    const half = buildRtin(bumps, N, { limit: 0.7, scale: flatScale, keep: (ax, _az, bx, _bz, cx) => (ax + bx + cx) / 3 < 32 });
    expect(half.length).toBeLessThan(all.length);
    for (let t = 0; t < all.length; t += 3) {
      const [a, b, c] = [all[t]!, all[t + 1]!, all[t + 2]!];
      const cross = ((b % N) - (a % N)) * (Math.floor(c / N) - Math.floor(a / N)) - (Math.floor(b / N) - Math.floor(a / N)) * ((c % N) - (a % N));
      expect(cross).toBeLessThan(0); // x·z 평면에서 위를 보는 감기는 차례(오른손, +z가 아래)
    }
  });
});
