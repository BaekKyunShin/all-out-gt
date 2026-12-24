import { describe, expect, it } from 'vitest';
import { boxOutline, farthest, gapBetween, outlineFrom, type Placed } from './outline';

const at = (x: number, z: number, yaw: number, outline = boxOutline(2.2, 0.9)): Placed => ({ x, z, yaw, params: { outline } });
/** 앞뒤 모서리를 0.5m씩 깎은 차. */
const CUT = outlineFrom([[2.2, 0], [2.2, 0.4], [1.7, 0.9], [-1.7, 0.9], [-2.2, 0.4], [-2.2, 0]]);
const gap = (a: Placed, b: Placed) => ({ ...gapBetween(a, b) });

/** 네모끼리의 틈을 분리축 넷으로 따로 구한 값. */
function boxes(a: Placed, b: Placed): number {
  const L = 2.2, W = 0.9;
  let best = -Infinity;
  for (const yaw of [a.yaw, b.yaw]) for (const [x, z] of [[Math.sin(yaw), Math.cos(yaw)], [Math.cos(yaw), -Math.sin(yaw)]] as const) {
    const half = (o: Placed): number => Math.abs(L * (Math.sin(o.yaw) * x + Math.cos(o.yaw) * z)) + Math.abs(W * (Math.cos(o.yaw) * x - Math.sin(o.yaw) * z));
    best = Math.max(best, Math.abs((b.x - a.x) * x + (b.z - a.z) * z) - half(a) - half(b));
  }
  return best;
}

describe('gapBetween', () => {
  it('네모끼리는 분리축으로 구한 틈과 같다(어떤 자리와 각도에서도)', () => {
    let s = 7;
    const r = (k: number): number => ((s = (s * 16807) % 2147483647) / 2147483647 - 0.5) * k;
    for (let k = 0; k < 400; k++) {
      const a = at(r(400), r(400), r(6.28)), b = at(a.x + r(7), a.z + r(7), r(6.28));
      expect(gap(a, b).gap).toBeCloseTo(boxes(a, b), 9);
    }
  });

  it('방향은 a에서 b 쪽이고, 접점은 상대에게 가장 깊이 들어간 꼭짓점이다', () => {
    const g = gap(at(0, 0, 0), at(0.6, 4.3, 0)); // 앞차 뒤를 10cm 파고들었다
    expect(g.gap).toBeCloseTo(-0.1);
    expect([g.nx, g.nz]).toEqual([0, 1]);
    expect(g.z).toBeCloseTo(2.1);
    expect(gap(at(0.6, 4.3, 0), at(0, 0, 0))).toMatchObject({ nz: -1 });
  });

  it('둥근 모서리끼리는 네모가 겹쳐도 떨어져 있다', () => {
    const near = at(0, 0, 0), far = at(1.5, 4.2, 0), round = { params: { outline: CUT } };
    expect(gap(near, far).gap).toBeLessThan(0);
    expect(gap({ ...near, ...round }, { ...far, ...round }).gap).toBeGreaterThan(0.1);
    // 비스듬한 면끼리 닿으면 비스듬히 민다
    const g = gap({ ...near, ...round }, { ...far, x: 1.2, z: 3.8, ...round });
    expect(g.gap).toBeLessThan(0);
    expect(g.nx).toBeCloseTo(Math.SQRT1_2);
    expect(g.nz).toBeCloseTo(Math.SQRT1_2);
  });

  it('stop을 넘게 벌어진 것을 알면 거기서 그친다', () => {
    expect(gapBetween(at(0, 0, 0), at(0, 6, 0), 0).gap).toBeGreaterThan(0);
  });
});

describe('farthest', () => {
  it('한쪽으로 가장 멀리 나온 꼭짓점과 그 거리를 준다', () => {
    const tip = { x: 0, z: 0 }, me = at(5, 7, Math.PI / 2, CUT); // +X를 본다
    expect(farthest(me, 1, 0, tip)).toBeCloseTo(2.2);
    expect(tip.x).toBeCloseTo(7.2);
    expect(farthest(me, 0, -1, tip)).toBeCloseTo(0.9); // 왼쪽 = −Z
    expect(tip.z).toBeCloseTo(6.1);
  });
});
