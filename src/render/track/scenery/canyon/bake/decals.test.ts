import { describe, expect, it } from 'vitest';
import { DecalField, placeDecals, type DecalKind, type WallPoint } from './decals';
import { pieceOf } from './photo';

/** 굽은 벽(길이 약 400m, 높이 60m)과 그 뒷면(두께 8m), 2m마다. */
const points: WallPoint[] = [];
for (let s = -200; s <= 200; s += 2) for (let y = 0; y <= 60; y += 2) {
  const z = 12 * Math.sin(s / 40);
  const slope = 0.3 * Math.cos(s / 40);
  const l = Math.hypot(slope, 1);
  points.push({ at: [s, y, z], n: [slope / l, 0, -1 / l], t: y / 60 });
  points.push({ at: [s, y, z + 8], n: [-slope / l, 0, 1 / l], t: y / 60 });
}
/** 값이 한 가지인 사진 열 장: 어느 조각이 덮는지 값으로 안다. */
const kinds: DecalKind[] = Array.from({ length: 10 }, (_, k) => ({
  piece: pieceOf(new Float32Array(32 * 32 * 3).fill(0.6 + k * 0.08), 32, 32, 40 + 3 * k, 30 + 2 * k),
  from: k === 0 ? 0.7 : 0,
  to: k === 1 ? 0.3 : 1,
}));
const decals = placeDecals(points, kinds, 7);
const field = new DecalField(decals, kinds);

describe('placeDecals(사진 조각 붙일 자리)', () => {
  it('벽의 어느 점도 비지 않고, 겹치는 조각은 몇 장뿐이다', () => {
    let most = 0;
    let sum = 0;
    for (const p of points) {
      const n = field.over(p.at, p.n);
      expect(n).toBeGreaterThan(0);
      most = Math.max(most, n);
      sum += n;
    }
    expect(sum / points.length).toBeLessThan(5);
    expect(most).toBeLessThan(12);
  });

  it('같은 사진이 나란히 붙지 않는다(사진 열 장의 너비는 40~67m)', () => {
    for (const a of decals) for (const b of decals) {
      if (a === b || a.kind !== b.kind || a.axis[2] * b.axis[2] < 0) continue;
      expect(Math.hypot(a.at[0] - b.at[0], a.at[1] - b.at[1], a.at[2] - b.at[2])).toBeGreaterThan(44);
    }
  });

  it('꼭대기 사진은 위에, 발치 사진은 아래에만 붙는다', () => {
    for (const d of decals) {
      if (d.kind === 0) expect(d.at[1] / 60).toBeGreaterThanOrEqual(0.69);
      if (d.kind === 1) expect(d.at[1] / 60).toBeLessThanOrEqual(0.31);
    }
  });
});

describe('placeDecals의 나중 점(late)', () => {
  /** 벽 위로 솟은 자리: 처음 점들이 덮지 않는 곳(위를 보는 면). */
  const late: WallPoint[] = [];
  for (let s = -30; s <= 30; s += 2) for (let d = -4; d <= 4; d += 2) late.push({ at: [s, 80, 4 + d], n: [0, 0.8, -0.6], t: 1 });
  const more = placeDecals(points, kinds, 7, late);

  it('먼저 놓인 조각은 번호까지 그대로이고(다른 벽의 무늬가 바뀌지 않는다), 나중 점의 빈 곳만 채운다', () => {
    expect(more.slice(0, decals.length)).toEqual(decals);
    expect(more.length).toBeGreaterThan(decals.length);
    const all = new DecalField(more, kinds);
    for (const p of late) expect(all.over(p.at, p.n)).toBeGreaterThan(0);
  });

  it('나중 조각은 달라는 자리에서만 보인다: 이웃한 벽의 무늬는 그대로다', () => {
    const [all, was] = [new DecalField(more, kinds), field];
    const [a, b, c] = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
    let changed = 0;
    for (const p of points.filter((q) => q.at[1] > 50)) {
      all.tint(p.at, p.n, 0.1, a);
      was.tint(p.at, p.n, 0.1, b);
      expect(a).toEqual(b);
      all.tint(p.at, p.n, 0.1, c, p.n, 1);
      if (Math.abs(c[0]! - b[0]!) > 1e-6) changed++;
    }
    expect(changed).toBeGreaterThan(0);
    // 처음 조각이 닿지 않는 자리에서는 나중 조각이 덮는다(무늬 없는 1이 아니다).
    all.tint(late[40]!.at, late[40]!.n, 0.1, c, late[40]!.n, 1);
    expect(c[0]).not.toBe(1);
  });

  it('이미 덮인 자리의 나중 점은 조각을 더하지 않는다', () => {
    expect(placeDecals(points, kinds, 7, points.slice(0, 200))).toEqual(decals);
  });
});

describe('DecalField.tint(겹친 조각 잇기)', () => {
  it('가까운 두 점의 값이 튀지 않는다: 경계가 칼로 자른 줄이 되지 않는다', () => {
    const a = [0, 0, 0];
    const b = [0, 0, 0];
    let worst = 0;
    for (let s = -190; s < 190; s += 0.1) {
      const at = (v: number): readonly [number, number, number] => [v, 31.3, 12 * Math.sin(v / 40)];
      field.tint(at(s), [0, 0, -1], 0.1, a);
      field.tint(at(s + 0.1), [0, 0, -1], 0.1, b);
      worst = Math.max(worst, Math.abs(a[0]! - b[0]!));
      expect(a[0]!).toBeGreaterThan(0.55);
      expect(a[0]!).toBeLessThan(1.4);
    }
    expect(worst).toBeLessThan(0.12);
  });

  it('앞면과 뒷면은 서로 다른 조각을 쓴다', () => {
    let same = 0;
    let all = 0;
    const a = [0, 0, 0];
    const b = [0, 0, 0];
    for (let s = -180; s < 180; s += 7) {
      const z = 12 * Math.sin(s / 40);
      field.tint([s, 30, z], [0, 0, -1], 0.1, a);
      field.tint([s, 30, z + 8], [0, 0, 1], 0.1, b);
      all++;
      if (Math.abs(a[0]! - b[0]!) < 0.01) same++;
    }
    expect(same / all).toBeLessThan(0.4);
  });
});

describe('DecalField.tint(턱의 디딤과 옆면)', () => {
  /** 잡음 사진 한 장을 넓은 벽에. */
  const w = 256;
  const noise = new Float32Array(w * w * 3);
  for (let k = 0; k < w * w; k++) noise.fill(0.6 + 0.8 * (((Math.imul(k + 7, 2654435761) >>> 8) % 1000) / 1000), k * 3, k * 3 + 3);
  const one: DecalKind[] = [{ piece: pieceOf(noise, w, w, 12, 12), from: 0, to: 1 }];
  const wall = new DecalField([{ id: 0, kind: 0, at: [0, 30, 0], axis: [0, 0, -1], u: [-1, 0, 0], v: [0, 1, 0], wide: 12, tall: 12, flip: false }], one);
  /** from에서 dir로 1.6m 가는 동안 값이 오르내린 정도(한 걸음 5cm). */
  const rough = (from: readonly [number, number, number], dir: readonly [number, number, number], fine: readonly [number, number, number]): number => {
    const v = [0, 0, 0];
    let sum = 0;
    let last = NaN;
    for (let k = 0; k <= 32; k++) {
      const at = [0, 1, 2].map((c) => from[c]! + dir[c]! * k * 0.05) as unknown as readonly [number, number, number];
      wall.tint(at, [0, 0, -1], 0.05, v, fine);
      if (k > 0) sum += Math.abs(v[0]! - last);
      last = v[0]!;
    }
    return sum / 32;
  };

  it('디딤과 턱 밑에서도 무늬가 앞뒤로 길게 늘어지지 않는다', () => {
    for (const up of [1, -1]) {
      const along = rough([1, 31, 0.4], [1, 0, 0], [0, up, 0]);
      const deep = rough([1, 31, 0.8], [0, 0, -1], [0, up, 0]);
      expect(along).toBeGreaterThan(0.03);
      expect(deep / along).toBeGreaterThan(0.6);
    }
  });

  it('옆으로 돌아선 면에서도 늘어지지 않고, 앞면의 무늬는 그대로다', () => {
    expect(rough([1, 31, 0.8], [0, 0, -1], [1, 0, 0]) / rough([1, 31, 0.4], [0, 1, 0], [1, 0, 0])).toBeGreaterThan(0.6);
    const a = [0, 0, 0];
    const b = [0, 0, 0];
    for (const x of [-2, 0.3, 3.1]) {
      wall.tint([x, 31, 0], [0, 0, -1], 0.05, a);
      wall.tint([x, 31, 0.5], [0, 0, -1], 0.05, b, [0, 0, -1]);
      expect(b[0]!).toBeCloseTo(a[0]!, 6);
    }
  });
});
