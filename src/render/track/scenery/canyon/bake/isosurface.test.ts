import { describe, expect, it } from 'vitest';
import { makeRaster } from '../../land/bake/raster';
import { isosurface, type Shell } from './isosurface';

const N = 121;
/** 60m 사방, 0.5m 칸. */
const land = (f: (x: number, z: number) => number) => {
  const h = makeRaster(N, N, 0.5, -30, -30);
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) h.data[j * N + i] = f(-30 + i * 0.5, -30 + j * 0.5);
  return h;
};
const box = { x0: -20, z0: -20, x1: 20, z1: 20 };

/** 한 삼각형만 쓰는 변(열린 가장자리)의 수와, 셋 넘게 쓰는 변의 수. */
function edges({ index }: Shell): { open: [number, number][]; crowded: number } {
  const seen = new Map<string, number>();
  for (let t = 0; t < index.length; t += 3) for (let e = 0; e < 3; e++) {
    const a = index[t + e]!;
    const b = index[t + ((e + 1) % 3)]!;
    const k = a < b ? `${a}_${b}` : `${b}_${a}`;
    seen.set(k, (seen.get(k) ?? 0) + 1);
  }
  const open: [number, number][] = [];
  let crowded = 0;
  for (const [k, n] of seen) {
    if (n === 1) open.push(k.split('_').map(Number) as [number, number]);
    if (n > 2) crowded++;
  }
  return { open, crowded };
}

describe('isosurface(높이 격자 → 벽까지 고른 메시)', () => {
  it('기운 평면: 꼭짓점이 모두 그 면 위(2cm 안)에 있고 위를 본다', () => {
    const s = isosurface(land((x, z) => 3 + x * 0.3 - z * 0.1), box, 1);
    expect(s.position.length).toBeGreaterThan(3 * 38 * 38);
    for (let k = 0; k < s.position.length; k += 3) expect(Math.abs(s.position[k + 1]! - (3 + s.position[k]! * 0.3 - s.position[k + 2]! * 0.1))).toBeLessThan(0.02);
    let up = 0;
    for (let t = 0; t < s.index.length; t += 3) {
      const [a, b, c] = [0, 1, 2].map((q) => s.index[t + q]! * 3) as [number, number, number];
      const p = s.position;
      if ((p[b + 2]! - p[a + 2]!) * (p[c]! - p[a]!) - (p[b]! - p[a]!) * (p[c + 2]! - p[a + 2]!) > 0) up++;
    }
    expect(up).toBe(s.index.length / 3);
  });

  it('수직 벽(높이 40m)에도 1m마다 꼭짓점이 있고, 벽은 제자리(±0.3m)에 선다', () => {
    const s = isosurface(land((x) => (x > 2 ? 40 : 0)), box, 1);
    const levels = new Set<number>();
    for (let k = 0; k < s.position.length; k += 3) {
      const [x, y, z] = [s.position[k]!, s.position[k + 1]!, s.position[k + 2]!];
      if (y < 3 || y > 37 || Math.abs(z) > 15) continue;
      expect(Math.abs(x - 2.25)).toBeLessThan(0.3);
      levels.add(Math.round(y));
    }
    expect(levels.size).toBeGreaterThanOrEqual(34);
  });

  it('구멍이 없다: 열린 변은 상자 가장자리에만 있고, 한 변을 셋이 나눠 쓰지 않는다', () => {
    const s = isosurface(land((x, z) => (Math.hypot(x, z) < 6 ? 25 : Math.hypot(x - 9, z - 8) < 2 ? 12 : Math.sin(x) * 0.5)), box, 1);
    const { open, crowded } = edges(s);
    for (const [a, b] of open) for (const v of [a, b]) {
      const x = s.position[v * 3]!;
      const z = s.position[v * 3 + 2]!;
      expect(Math.max(Math.abs(x), Math.abs(z))).toBeGreaterThan(18.9);
    }
    expect(crowded).toBe(0);
  });

  it('맞닿은 두 상자를 이으면 한 번에 뽑은 것과 같은 삼각형이다(이음매에 틈도 겹침도 없다)', () => {
    const h = land((x, z) => (Math.hypot(x - 1, z) < 7 ? 22 : x * 0.2 + Math.sin(z)));
    const corner = (s: Shell, v: number): string => [0, 1, 2].map((q) => s.position[v * 3 + q]!).join();
    const triangles = (s: Shell): string[] => Array.from({ length: s.index.length / 3 }, (_, t) => [0, 1, 2].map((q) => corner(s, s.index[t * 3 + q]!)).sort().join('|'));
    const whole = triangles(isosurface(h, box, 0.5)).sort();
    const parts = [[-20, 0], [0, 20]].flatMap(([x0, x1]) => [[-20, 0], [0, 20]].flatMap(([z0, z1]) => triangles(isosurface(h, { x0: x0!, z0: z0!, x1: x1!, z1: z1! }, 0.5)))).sort();
    expect(parts).toEqual(whole);
  });

  it('성기게 뽑아도(4m) 평지의 높이가 0.3m 안에서 맞고 벽이 선다', () => {
    const n = 81;
    const r = makeRaster(n, n, 4, -160, -160);
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) r.data[j * n + i] = i > 50 ? 60 : 3.3 + (i - 40) * 0.1;
    const m = isosurface(r, { x0: -100, z0: -100, x1: 100, z1: 100 }, 4, 4);
    let floor = 0;
    let wall = 0;
    for (let v = 0; v < m.position.length; v += 3) {
      const [x, y] = [m.position[v]!, m.position[v + 1]!];
      if (x < 20) {
        floor++;
        expect(Math.abs(y - (3.3 + x * 0.025))).toBeLessThan(0.3);
      } else if (y > 15 && y < 45) wall++;
    }
    expect(Math.min(floor, wall)).toBeGreaterThan(100);
  });
});
