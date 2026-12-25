import { beforeAll, describe, expect, it } from 'vitest';
import { MeshoptSimplifier } from 'meshoptimizer';
import { makeRaster } from '../../land/bake/raster';
import { isosurface } from './isosurface';
import { group, join, normalsOf, shrink, type Skin } from './reduce';

beforeAll(() => MeshoptSimplifier.ready);

const N = 241;
const h = makeRaster(N, N, 0.5, -60, -60);
for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
  const x = -60 + i * 0.5;
  const z = -60 + j * 0.5;
  h.data[j * N + i] = x > 3 ? 25 + Math.sin(z / 4) : x * 0.1 + Math.sin(x / 6) * Math.cos(z / 7);
}

const skin = (x0: number, z0: number, size: number): Skin => {
  const s = isosurface(h, { x0, z0, x1: x0 + size, z1: z0 + size }, 0.5);
  return { ...s, normal: normalsOf(s), need: new Float32Array(s.position.length / 3).fill(0.05) };
};
const parts = (size: number): Skin[] => [-32, -32 + size].flatMap((x) => [-32, -32 + size].map((z) => skin(x, z, size)));

/** 한 삼각형만 쓰는 변. */
function openEdges(m: Skin): [number, number][] {
  const seen = new Map<string, number>();
  for (let t = 0; t < m.index.length; t += 3) for (let e = 0; e < 3; e++) {
    const [a, b] = [m.index[t + e]!, m.index[t + ((e + 1) % 3)]!];
    const k = a < b ? `${a}_${b}` : `${b}_${a}`;
    seen.set(k, (seen.get(k) ?? 0) + 1);
  }
  return [...seen].filter(([, n]) => n === 1).map(([k]) => k.split('_').map(Number) as [number, number]);
}
const inner = (m: Skin, [a, b]: [number, number]): boolean => [a, b].some((v) => Math.max(Math.abs(m.position[v * 3]!), Math.abs(m.position[v * 3 + 2]!)) < 30.9);

describe('normalsOf', () => {
  it('바깥(위 · 벽 앞)을 보는 단위 벡터다', () => {
    const m = skin(-32, -32, 64);
    let wall = 0;
    for (let v = 0; v < m.position.length / 3; v++) {
      const [x, y, z] = [0, 1, 2].map((c) => m.normal[v * 3 + c]!) as [number, number, number];
      expect(Math.hypot(x, y, z)).toBeCloseTo(1, 4);
      if (m.position[v * 3 + 1]! > 5 && m.position[v * 3 + 1]! < 20) {
        wall++;
        expect(x).toBeLessThan(-0.7);
      }
    }
    expect(wall).toBeGreaterThan(500);
  });
});

describe('join · shrink · group(칸마다 줄이고 잇기)', () => {
  it('맞닿은 칸을 이으면 이음매의 꼭짓점이 하나로 합쳐져 틈이 없다', () => {
    const m = join(parts(32));
    expect(openEdges(m).filter((e) => inner(m, e))).toEqual([]);
  });

  it('칸마다 줄여도 테두리를 지키므로 이으면 여전히 틈이 없고, 어긋남은 허용한 만큼이다', () => {
    const small = join(parts(32).map((p) => shrink(p, 0.1)));
    expect(openEdges(small).filter((e) => inner(small, e))).toEqual([]);
    const whole = join(parts(32));
    expect(small.index.length).toBeLessThan(whole.index.length * 0.45);
    // 평지의 꼭짓점은 원래 면에서 0.25m 안에 있다.
    for (let v = 0; v < small.position.length / 3; v++) {
      const [x, y, z] = [0, 1, 2].map((c) => small.position[v * 3 + c]!) as [number, number, number];
      if (x < 0) expect(Math.abs(y - (x * 0.1 + Math.sin(x / 6) * Math.cos(z / 7)))).toBeLessThan(0.25);
    }
  });

  it('반 칸 비킨 칸으로 한 번 더 줄이면 첫 번째 테두리도 줄어든다', () => {
    const once = join(parts(32).map((p) => shrink(p, 0.1)));
    const twice = join(group(once, 32, 16).map((p) => shrink(p, 0.1)));
    expect(twice.index.length).toBeLessThan(once.index.length * 0.9);
    expect(openEdges(twice).filter((e) => inner(twice, e))).toEqual([]);
  });
});
