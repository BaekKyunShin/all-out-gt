import { beforeAll, describe, expect, it } from 'vitest';
import { MeshoptSimplifier } from 'meshoptimizer';
import { makeRaster } from '../../land/bake/raster';
import { isosurface } from './isosurface';
import { group, join, normalsOf, pick, rim, settle, shrink, solid, type Skin } from './reduce';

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

  it('안 보여 잘라 낸 들쭉날쭉한 변은 줄이고, 이웃 칸과 맞닿은 변만 지킨다', () => {
    const cut = parts(32).map((p) => {
      const edge = rim(p);
      const seen: number[] = [];
      for (let t = 0; t < p.index.length; t += 3) {
        const [x, z] = [0, 2].map((c) => p.position[p.index[t]! * 3 + c]!) as [number, number];
        if (Math.hypot(x + 6, z) < 22) seen.push(p.index[t]!, p.index[t + 1]!, p.index[t + 2]!);
      }
      return { p, edge, seen };
    });
    const small = join(cut.map(({ p, edge, seen }) => shrink(pick({ ...p, lock: edge }, seen), 0.1)));
    const locked = join(cut.map(({ p, seen }) => shrink(pick(p, seen), 0.1)));
    expect(small.index.length).toBeLessThan(locked.index.length * 0.85);
    // 칸이 맞닿은 줄(x = 0, z = 0)에는 틈이 없다.
    const seam = openEdges(small).filter(([a, b]) => [0, 2].some((c) => [a, b].every((v) => Math.abs(small.position[v * 3 + c]!) < 0.6)) && Math.hypot(small.position[a * 3]! + 6, small.position[a * 3 + 2]!) < 19);
    expect(seam).toEqual([]);
  });

  it('반 칸 비킨 칸으로 한 번 더 줄이면 첫 번째 테두리도 줄어든다', () => {
    const once = join(parts(32).map((p) => shrink(p, 0.1)));
    const twice = join(group(once, 32, 16).map((p) => shrink(p, 0.1)));
    expect(twice.index.length).toBeLessThan(once.index.length * 0.9);
    expect(openEdges(twice).filter((e) => inner(twice, e))).toEqual([]);
  });
});

describe('group(종류로도 나누기)', () => {
  it('벽과 땅을 따로 줄여도 만나는 줄에 틈이 없다', () => {
    const m = join(parts(32));
    const wall = (t: number): number => (m.normal[m.index[t * 3]! * 3 + 1]! < 0.6 ? 1 : 0);
    const small = join(group(m, 1000, 0, wall).map((p) => shrink(p, p.normal[1]! < 0.6 ? 0.05 : 0.6)));
    expect(openEdges(small).filter((e) => inner(small, e))).toEqual([]);
    expect(small.index.length).toBeLessThan(m.index.length * 0.5);
  });
});

describe('solid(넓이 없는 삼각형 빼기)', () => {
  it('한 줄로 눌린 삼각형과 그 꼭짓점만 뺀다', () => {
    const m: Skin = { position: Float32Array.from([0, 0, 0, 4, 0, 0, 0, 0, 4, 2, 0, 0, 8, 0, 0]), normal: new Float32Array(15), need: new Float32Array(5).fill(1), index: Uint32Array.from([0, 2, 1, 0, 3, 4, 1, 1, 2]) };
    const out = solid(m);
    expect([...out.index]).toEqual([0, 1, 2]);
    expect(out.need.length).toBe(3);
  });
});

describe('settle(필요한 촘촘함 고르기)', () => {
  it('안 보이는 꼭짓점은 가까운 보이는 값을 이어받고, 작은 값이 둘레로 번진다', () => {
    const m = skin(-32, -32, 64);
    const need = Float32Array.from({ length: m.need.length }, (_, v) => (m.position[v * 3]! < -10 ? 0.1 : m.position[v * 3]! < 10 ? Infinity : 0.4));
    const out = settle({ ...m, need }, 6);
    expect(Math.max(...out)).toBeLessThanOrEqual(0.4001);
    expect(Math.min(...out)).toBeCloseTo(0.1, 5);
    for (let v = 0; v < out.length; v++) expect(out[v]!).toBeLessThanOrEqual(need[v]! + 1e-6);
    // 이웃한 꼭짓점끼리는 크게 다르지 않다.
    for (let t = 0; t < m.index.length; t += 3) {
      const [a, b] = [out[m.index[t]!]!, out[m.index[t + 1]!]!];
      expect(Math.max(a, b) / Math.min(a, b)).toBeLessThan(1.5);
    }
  });
});
