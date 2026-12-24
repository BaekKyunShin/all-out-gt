import { describe, expect, it } from 'vitest';
import { box3, build, frameOf, gradeTimber, packRects, roof, skirt, wall, type Face, type Vec3 } from './houseModel';

const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

describe('frameOf(면을 정면으로 보는 틀)', () => {
  it('앞벽은 +z에서 보고 오른쪽이 +x, 뒷벽은 오른쪽이 −x다', () => {
    const front = frameOf(wall('f', 'front', 3, [[-5, 0], [5, 0], [5, 4], [0, 7], [-5, 4]]));
    expect(front.n).toEqual([0, 0, 1]);
    expect(front.u).toEqual([1, 0, 0]);
    expect(front.v).toEqual([0, 1, 0]);
    expect(front.rect).toEqual([-5, 5, 0, 7]);
    expect(front.depth).toBeCloseTo(3, 9);
    const back = frameOf(wall('b', 'back', -3, [[-5, 0], [5, 0], [5, 4], [-5, 4]]));
    expect(back.n).toEqual([0, 0, -1]);
    expect(back.u[0]).toBeCloseTo(-1, 9);
  });

  it('지붕은 비탈에 직각으로 보고 위쪽이 용마루다', () => {
    const [top] = roof('r', { ridge: [0, 7], eave: [6, 4], z: [-5, 5], thick: 0.3 });
    const f = frameOf(top!);
    expect(f.n[1]).toBeGreaterThan(0.8);
    expect(f.n[0]).toBeGreaterThan(0);
    expect(f.v[1]).toBeGreaterThan(0);
    expect(f.rect[3] - f.rect[2]).toBeCloseTo(Math.hypot(6, 3), 6);
    expect(f.rect[1] - f.rect[0]).toBeCloseTo(10, 6);
  });
});

describe('packRects(그림 한 장에 채우기)', () => {
  it('겹치지 않고 너비를 넘지 않으며 사이를 띄운다', () => {
    const sizes: [number, number][] = [[300, 200], [120, 260], [500, 90], [64, 64], [200, 200], [350, 40], [90, 90]];
    const { at, height } = packRects(sizes, 640, 4);
    for (const [k, [x, y]] of at.entries()) {
      const [w, h] = sizes[k]!;
      expect(x + w).toBeLessThanOrEqual(640);
      expect(y + h).toBeLessThanOrEqual(height);
      for (let q = 0; q < k; q++) {
        const [a, b] = at[q]!;
        const [c, d] = sizes[q]!;
        expect(x >= a + c + 4 || a >= x + w + 4 || y >= b + d + 4 || b >= y + h + 4).toBe(true);
      }
    }
    expect(height).toBeLessThan(700);
  });
});

describe('build(면들 → 꼭짓점·그림 좌표)', () => {
  const box: Face[] = [
    wall('front', 'front', 3, [[-5, 0], [5, 0], [5, 4], [0, 7], [-5, 4]]),
    { ...wall('back', 'back', -3, [[-5, 0], [5, 0], [5, 4], [0, 7], [-5, 4]]), like: 'front' },
    wall('right', 'right', 5, [[-3, 0], [3, 0], [3, 4], [-3, 4]]),
    { ...wall('left', 'left', -5, [[-3, 0], [3, 0], [3, 4], [-3, 4]]), like: 'right', flip: true },
    ...roof('roof', { ridge: [0, 7], eave: [6, 4], z: [-4, 4], thick: 0.3 }),
  ];
  const place = new Map(box.filter((f) => !f.like).map((f, k) => [f.name, { x: 8, y: 8 + k * 20, w: 100, h: 16 }]));
  const m = build(box, place, 256, { x: 0, y: 0, z: 0 });
  const p = (k: number): Vec3 => [m.position[k * 3]!, m.position[k * 3 + 1]!, m.position[k * 3 + 2]!];

  it('삼각형이 모두 노멀 쪽(바깥)을 본다', () => {
    expect(m.index.length % 3).toBe(0);
    for (let k = 0; k < m.index.length; k += 3) {
      const [a, b, c] = [p(m.index[k]!), p(m.index[k + 1]!), p(m.index[k + 2]!)];
      const g = cross([b[0] - a[0], b[1] - a[1], b[2] - a[2]], [c[0] - a[0], c[1] - a[1], c[2] - a[2]]);
      const n = m.index[k]! * 3;
      expect(g[0] * m.normal[n]! + g[1] * m.normal[n + 1]! + g[2] * m.normal[n + 2]!).toBeGreaterThan(0);
    }
  });

  it('그림 좌표는 그 면의 칸 안이고 위아래가 바르다(그림의 위 = 벽의 위)', () => {
    const top = m.position.findIndex((v, k) => k % 3 === 1 && v === 7) / 3;
    const k = Math.floor(top);
    const slot = place.get('front')!;
    expect(m.uv[k * 2 + 1]! * 256).toBeCloseTo(slot.y, 4);
    for (const v of m.uv) {
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1);
    }
  });

  it('like는 다른 면의 그림을 같이 쓰고, flip은 좌우를 뒤집는다', () => {
    const uvOf = (x: number, z: number, nx: number): number => {
      for (let k = 0; k < m.position.length / 3; k++) {
        const q = p(k);
        if (q[0] === x && q[2] === z && q[1] === 0 && Math.round(m.normal[k * 3]!) === nx) return m.uv[k * 2]!;
      }
      throw new Error('없음');
    };
    // 오른벽과 왼벽이 거울처럼 앞쪽 끝에서 같은 그림이다.
    expect(uvOf(5, 3, 1)).toBeCloseTo(uvOf(-5, 3, -1), 6);
  });

  it('원점을 옮기고, 어두운 면(shade)은 꼭짓점 밝기로 남긴다', () => {
    const g = build([{ ...box[0]!, shade: 0.4 }], place, 256, { x: 1, y: -2, z: 3 });
    expect([g.position[0], g.position[1], g.position[2]]).toEqual([-6, 2, 0]);
    expect(g.shade[0]).toBeCloseTo(0.4, 6);
    expect(m.shade[0]).toBe(1);
  });

  it('지붕 끝 판의 위쪽 꼭짓점에만 눈 덮개 표시가 있다', () => {
    const g = build(roof('r', { ridge: [0, 7], eave: [6, 4], z: [-4, 4], thick: 0.3, trim: 'front' }).slice(1), place, 256, { x: 0, y: 0, z: 0 });
    let marked = 0;
    for (let k = 0; k < g.cap.length; k++) {
      const [x, y] = [g.position[k * 3]!, g.position[k * 3 + 1]!];
      const top = Math.abs(y - (7 - x / 2)) < 1e-6;
      expect(g.cap[k]).toBe(top ? 1 : 0);
      marked += g.cap[k]!;
    }
    expect(marked).toBe(6);
    expect(Math.max(...m.cap.slice(0, 10))).toBe(0);
  });

  it('상자는 부르는 면만 만들고 모두 바깥을 본다', () => {
    const b = box3('chimney', [0, 0, 0], [1, 2, 3], { like: 'front', skip: ['bottom'] });
    expect(b.map((f) => f.name)).not.toContain('chimney-bottom');
    expect(b).toHaveLength(5);
    for (const f of b) {
      const { n, depth } = frameOf(f);
      expect(depth).toBeGreaterThan(n[0] * 0.5 + n[1] * 1 + n[2] * 1.5);
    }
  });

  it('치마(땅속으로 이어지는 벽)는 벽 그림의 맨 아랫줄만 읽는다', () => {
    const s = skirt(box[0]!, 2.5)!;
    expect(Math.min(...s.pts.map((q) => q[1]))).toBeCloseTo(-2.5, 9);
    const g = build([box[0]!, s], place, 256, { x: 0, y: 0, z: 0 });
    const slot = place.get('front')!;
    for (let k = 5; k < 9; k++) expect(g.uv[k * 2 + 1]! * 256).toBeCloseTo(slot.y + slot.h - 1, 4);
  });
});

describe('gradeTimber(햇볕에 검어진 나무)', () => {
  it('주황빛 나무만 어둡고 덜 붉게 하고, 회벽·유리·회색 지붕은 그대로 둔다', () => {
    const wood = gradeTimber([170, 95, 45], 1);
    expect(wood[0]).toBeLessThan(120);
    expect(wood[0] / wood[2]).toBeLessThan(170 / 45);
    for (const c of [[222, 221, 218], [40, 52, 58], [110, 113, 116]] as Vec3[]) for (const k of [0, 1, 2]) expect(Math.abs(gradeTimber(c, 1)[k]! - c[k]!)).toBeLessThan(3);
    expect(gradeTimber([170, 95, 45], 0)).toEqual([170, 95, 45]);
  });
});
