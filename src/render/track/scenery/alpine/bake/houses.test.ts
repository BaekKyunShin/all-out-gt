import { describe, expect, it } from 'vitest';
import { houseOf, minRect, packHouses, parseBuildings, placeHouses, roomTo, sees, type Building, type HouseSite, type RealHouse } from './houses';
import { makeRaster } from '../../land/bake/raster';
import { ORIGIN } from './origin';
import { HOUSE_BYTES, standOn, unpackHouses } from '../houses';

/** 박공집 하나를 swissBUILDINGS3D 꼴(LV95 · 해발)로: 용마루는 yaw 방향(남에서 동으로 도는 각), 처마는 벽에서 0.5m 나온다. */
function gable(o: { x: number; z: number; yaw: number; length: number; width: number; base?: number; eave?: number; ridge?: number }): Building {
  const { base = 1250, eave = 1255, ridge = 1258 } = o;
  const verts: [number, number, number][] = [];
  const faces: number[][] = [];
  const at = (u: number, v: number, y: number): number => {
    // u = 용마루 방향, v = 옆.
    const x = o.x + u * Math.sin(o.yaw) + v * Math.cos(o.yaw);
    const z = o.z + u * Math.cos(o.yaw) - v * Math.sin(o.yaw);
    verts.push([ORIGIN.e + x, ORIGIN.n - z, y]);
    return verts.length - 1;
  };
  const l = o.length / 2;
  const w = o.width / 2;
  const slope = (ridge - eave) / w;
  const wall = (u0: number, v0: number, u1: number, v1: number): void => {
    faces.push([at(u0, v0, base), at(u1, v1, base), at(u1, v1, eave), at(u0, v0, eave)]);
  };
  wall(-l, -w, l, -w);
  wall(l, -w, l, w);
  wall(l, w, -l, w);
  wall(-l, w, -l, -w);
  for (const s of [-1, 1]) faces.push([at(-l - 0.5, 0, ridge), at(l + 0.5, 0, ridge), at(l + 0.5, s * (w + 0.5), eave - slope * 0.5), at(-l - 0.5, s * (w + 0.5), eave - slope * 0.5)]);
  return { layer: 'Gebaeude Einzelhaus', verts, faces };
}

const dxf = (b: Building): string => {
  const out = ['0', 'SECTION', '2', 'ENTITIES', '0', 'POLYLINE', '8', b.layer, '70', '    64'];
  for (const v of b.verts) out.push('0', 'VERTEX', '8', b.layer, '10', String(v[0]), '20', String(v[1]), '30', String(v[2]), '70', '   192');
  // 넷째 꼭짓점이 없는 면(삼각형)과 안 보이는 변(음수)도 온다.
  for (const f of b.faces) out.push('0', 'VERTEX', '8', b.layer, '10', '0.0', '20', '0.0', '30', '0.0', '70', '   128', ...f.flatMap((k, i) => [String(71 + i), String(i === 1 ? -(k + 1) : k + 1)]));
  out.push('0', 'SEQEND', '0', 'ENDSEC', '0', 'EOF');
  return out.map((s) => ` ${s}`).join('\r\n');
};

describe('parseBuildings(DXF의 다면체 → 건물)', () => {
  it('건물마다 층 이름·꼭짓점·면을 읽는다(면 번호는 0부터, 안 보이는 변의 음수도 푼다)', () => {
    const b = gable({ x: 0, z: 0, yaw: 0, length: 12, width: 9 });
    b.faces.push([0, 1, 2]);
    const [read, ...rest] = parseBuildings(dxf(b));
    expect(rest).toHaveLength(0);
    expect(read!.layer).toBe('Gebaeude Einzelhaus');
    expect(read!.verts).toHaveLength(b.verts.length);
    expect(read!.verts[3]![0]).toBeCloseTo(b.verts[3]![0], 3);
    expect(read!.faces).toEqual(b.faces);
  });
});

describe('minRect(점들을 두르는 가장 작은 네모)', () => {
  it('돌린 네모의 가운데·크기·방향을 되찾는다', () => {
    const a = 0.4;
    const p = [[-6, -4], [6, -4], [6, 4], [-6, 4], [1, 2]].map(([u, v]) => [10 + u! * Math.cos(a) - v! * Math.sin(a), 5 + u! * Math.sin(a) + v! * Math.cos(a)] as [number, number]);
    const r = minRect(p);
    expect(r.cx).toBeCloseTo(10, 6);
    expect(r.cz).toBeCloseTo(5, 6);
    expect([r.a, r.b].sort((x, y) => x - y)).toEqual([expect.closeTo(8, 6), expect.closeTo(12, 6)]);
    const long = r.a > r.b ? [r.ux, r.uz] : [-r.uz, r.ux];
    expect(Math.abs(long[0]! * Math.cos(a) + long[1]! * Math.sin(a))).toBeCloseTo(1, 6);
  });
});

describe('houseOf(건물 → 자리·크기·용마루 방향)', () => {
  it('벽의 네모(처마 빼고)·용마루 방향·높이를 읽는다', () => {
    for (const yaw of [0, 0.5, 1.4, 2.6]) {
      const h = houseOf(gable({ x: 120, z: -40, yaw, length: 14, width: 9 }))!;
      expect(h.x).toBeCloseTo(120, 3);
      expect(h.z).toBeCloseTo(-40, 3);
      expect(h.length).toBeCloseTo(14, 3);
      expect(h.width).toBeCloseTo(9, 3);
      expect(Math.abs(Math.cos(h.yaw - yaw))).toBeCloseTo(1, 4);
      expect(h.base).toBeCloseTo(1250 - ORIGIN.y, 3);
      expect(h.ridge).toBeCloseTo(1258 - ORIGIN.y, 3);
    }
  });

  it('용마루가 짧은 변을 따라가는 집도 지붕 면에서 방향을 읽는다(긴 변으로 짐작하지 않는다)', () => {
    const h = houseOf(gable({ x: 0, z: 0, yaw: 0.3, length: 8, width: 13 }))!;
    expect(h.length).toBeCloseTo(8, 3);
    expect(h.width).toBeCloseTo(13, 3);
    expect(Math.abs(Math.cos(h.yaw - 0.3))).toBeCloseTo(1, 4);
  });

  it('탱크·담처럼 집이 아닌 것과 헛간보다 작은 것은 버린다', () => {
    expect(houseOf({ ...gable({ x: 0, z: 0, yaw: 0, length: 12, width: 9 }), layer: 'Lagertank' })).toBeUndefined();
    expect(houseOf(gable({ x: 0, z: 0, yaw: 0, length: 3, width: 3 }))).toBeUndefined();
  });
});

describe('sees(눈에서 지붕까지 땅에 가리지 않는가)', () => {
  const land = makeRaster(101, 11, 10, 0, -50);
  for (let j = 0; j < 11; j++) land.data[j * 101 + 50] = 30;
  it('언덕 뒤는 안 보이고, 언덕보다 높으면 보인다', () => {
    const eye = { x: 100, y: 2, z: 0 };
    expect(sees(land, eye, { x: 400, y: 8, z: 0 })).toBe(true);
    expect(sees(land, eye, { x: 800, y: 8, z: 0 })).toBe(false);
    expect(sees(land, eye, { x: 800, y: 70, z: 0 })).toBe(true);
  });
});

describe('placeHouses(세울 집 고르기)', () => {
  const real = (o: Partial<RealHouse>): RealHouse => ({ x: 0, z: 0, yaw: 0, length: 14, width: 10, base: 0, ridge: 9, ...o });
  // 동쪽(+x)으로 0.2씩 내려가는 비탈. 벽은 x = 0 줄.
  const site: HouseSite = { ground: (x) => -0.2 * x, land: (x) => -0.2 * x, away: (x) => Math.abs(x), seen: () => true, lit: [() => 1, () => 0.5, () => 0] };

  it('벽에서 12m 안에 모서리가 걸치는 집은 뺀다(가운데 거리가 아니라 가장 가까운 모서리)', () => {
    expect(placeHouses([real({ x: 16 }), real({ x: 18 })], site).map((h) => h.x)).toEqual([18]);
  });

  it('너무 멀거나 코스에서 안 보이는 집은 뺀다', () => {
    const s: HouseSite = { ...site, seen: (h) => h.x < 500 };
    expect(placeHouses([real({ x: 100 }), real({ x: 700 }), real({ x: 1700 })], s)).toHaveLength(1);
  });

  it('바닥은 가장 낮은 모서리의 땅이고, 앞(박공)은 내리막을 본다', () => {
    const [h] = placeHouses([real({ x: 100, yaw: -Math.PI / 2, length: 14, width: 10, ridge: -10 })], site);
    // 앞쪽이 동쪽이면 가장 낮은 모서리는 x = 107.
    expect(h!.y).toBeCloseTo(-0.2 * 107, 6);
    expect(Math.sin(h!.yaw)).toBeCloseTo(1, 6);
  });

  it('높이는 자료의 용마루까지이고, 길에 맞춰 깎인 땅에서는 깎인 만큼 같이 내려간다', () => {
    const s: HouseSite = { ...site, ground: () => -5, land: () => 0 };
    const [h] = placeHouses([real({ x: 60, ridge: 9 })], s);
    expect(h!.y).toBeCloseTo(-5, 6);
    expect(h!.height).toBeCloseTo(9, 6);
  });

  it('가까운 집(120m 안)이 앞에 온다', () => {
    const list = placeHouses([real({ x: 400 }), real({ x: 60 }), real({ x: 200 }), real({ x: 100 })], site);
    expect(list.map((h) => h.x)).toEqual([60, 100, 200, 400]);
  });

  it('벽을 맞댄 집(본채에 붙은 별채)은 둘 다 세운다', () => {
    expect(placeHouses([real({ x: 100, width: 12 }), real({ x: 110, width: 10 })], site)).toHaveLength(2);
  });

  it('깊이 겹치는 두 채는 큰 쪽만 남긴다', () => {
    const list = placeHouses([real({ x: 100, length: 8, width: 6 }), real({ x: 104, length: 16, width: 12 }), real({ x: 160 })], site);
    expect(list.map((h) => [h.x, h.length])).toEqual([[104, 16], [160, 14]]);
  });

  it('작은 것은 헛간, 큰 것은 살림집', () => {
    const list = placeHouses([real({ x: 60, length: 7, width: 6, ridge: -8 }), real({ x: 120, length: 18, width: 13, ridge: -14 })], site);
    expect(list[0]!.kind).toBe('barn');
    expect(list[1]!.kind).not.toBe('barn');
  });
});

describe('roomTo(집 벽까지 거리)', () => {
  it('돌린 네모의 바깥은 가장 가까운 벽까지, 안은 0', () => {
    const h = { x: 10, z: 20, yaw: Math.PI / 2, length: 12, width: 6 };
    expect(roomTo(h, 10, 20)).toBe(0);
    expect(roomTo(h, 20, 20)).toBeCloseTo(4, 6);
    expect(roomTo(h, 10, 28)).toBeCloseTo(5, 6);
    expect(roomTo(h, 19, 27)).toBeCloseTo(5, 6);
  });
});

describe('packHouses(집 하나 16바이트)', () => {
  it('묶고 풀면 자리 ±5cm·방향 ±0.1°·크기 ±6cm', () => {
    const list = placeHouses(
      [0, 1, 2, 3, 4].map((k) => ({ x: 60 + k * 90, z: 500 - k * 210, yaw: k * 1.1, length: 9 + k * 3, width: 7 + k, base: 0, ridge: -0.2 * (60 + k * 90) + 8 })),
      { ground: (x) => -0.2 * x, land: (x) => -0.2 * x, away: (x) => x, seen: () => true, lit: [() => 1, () => 0.5, () => 0] },
    );
    const { bytes, meta } = packHouses(list);
    expect(bytes.length).toBe(list.length * HOUSE_BYTES);
    const back = unpackHouses(bytes, meta);
    expect(back).toHaveLength(list.length);
    for (const [k, h] of back.entries()) {
      const a = list[k]!;
      expect(Math.abs(h.x - a.x)).toBeLessThan(0.05);
      expect(Math.abs(h.y - a.y)).toBeLessThan(0.05);
      expect(Math.abs(h.z - a.z)).toBeLessThan(0.05);
      expect(Math.cos(h.yaw - a.yaw)).toBeGreaterThan(Math.cos(Math.PI / 1800));
      for (const f of ['length', 'width', 'height'] as const) expect(Math.abs(h[f] - a[f])).toBeLessThan(0.06);
      expect(h.kind).toBe(a.kind);
      expect(h.lit[1]).toBeCloseTo(0.5, 2);
    }
    expect(meta.near).toBe(list.filter((h) => h.away < 120).length);
  });
});

describe('standOn(모델을 실제 크기에 맞추기)', () => {
  const model = { width: 12, length: 10, height: 8, triangles: 100 };
  const spot = { x: 0, y: 5, z: 0, yaw: 0, length: 10, width: 12, height: 8, kind: 'farm' as const, lit: [1, 1, 1] as const };

  it('크기가 같으면 그대로, 고르게 크면 고르게 키운다', () => {
    expect(standOn(spot, model)).toEqual({ y: 5, scale: [1, 1, 1] });
    const big = standOn({ ...spot, length: 15, width: 18, height: 12 }, model);
    expect(big.scale.map((v) => +v.toFixed(6))).toEqual([1.5, 1.5, 1.5]);
  });

  it('길쭉한 집도 창문이 찌그러지지 않을 만큼만 늘인다', () => {
    const { scale: [sx, sy, sz] } = standOn({ ...spot, length: 25, width: 8, height: 20 }, model);
    expect(sz / sx).toBeLessThanOrEqual(1.7);
    expect(sy / Math.sqrt(sx * sz)).toBeLessThanOrEqual(1.3);
  });

  it('모델이 실제보다 높으면 밑을 땅에 묻어 용마루 높이를 맞춘다', () => {
    const low = standOn({ ...spot, height: 4 }, model);
    expect(low.y).toBeLessThan(5);
    expect(low.y + low.scale[1] * model.height).toBeCloseTo(9, 6);
  });
});
