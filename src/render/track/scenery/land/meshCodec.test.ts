import { deflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { chartRows, packVertices, planesOf, unpackVertices, type ChartRow } from './meshCodec';

const rng = (seed: number) => () => (seed = (seed * 48271) % 2147483647) / 2147483647;

/** 북쪽·위쪽을 보는 조각 하나와 아래 층의 조각 하나(칸 1.5m · 2m). */
const charts: ChartRow[] = [
  { u: [1, 0, 0], v: [0, 0.6, -0.8], u0: -40, v0: -60, texel: 1.5, w: 512, h: 256, layer: 0, px: 0, py: 0 },
  { u: [0.8, 0, 0.6], v: [0, 1, 0], u0: 10, v0: -5, texel: 2, w: 256, h: 512, layer: 1, px: 512, py: 256 },
];
const place = { origin: [-100, -50, -100], scale: [4, 0.048, 4] };
const SIDE = 2048;

/** 굽기(farMesh)와 같은 꼴의 꼭짓점: 그림 자리는 조각에서 나온다. */
function farVertices(n: number): Uint8Array {
  const r = rng(7);
  const out = new Uint8Array(n * 16);
  const view = new DataView(out.buffer);
  for (let k = 0; k < n; k++) {
    const c = charts[k % 3 === 0 ? 1 : 0]!;
    const at = [Math.floor(r() * 120), Math.floor(r() * 9000), Math.floor(r() * 120)];
    // 치마처럼 그림 자리가 제 높이와 어긋난 꼭짓점도 있다.
    const lift = k % 50 === 0 ? 12 : r() * 0.02;
    const [x, y, z] = at.map((v, a) => place.origin[a]! + v * place.scale[a]! + (a === 1 ? lift : 0)) as [number, number, number];
    const uv = (d: readonly number[], o: number, size: number, p: number): number => Math.round(((p + Math.min(1, Math.max(0, (d[0]! * x + d[1]! * y + d[2]! * z - o) / (c.texel * size))) * size) / SIDE) * 65535);
    [at[0]!, at[1]!, at[2]!, c.layer, uv(c.u, c.u0, c.w, c.px), uv(c.v, c.v0, c.h, c.py)].forEach((v, q) => view.setUint16(k * 16 + q * 2, v, true));
    const nx = r() * 1.6 - 0.8;
    const nz = r() * 1.1 - 0.55;
    [nx, Math.sqrt(1 - nx * nx - nz * nz), nz].forEach((v, q) => view.setInt8(k * 16 + 12 + q, Math.round(v * 127)));
  }
  return out;
}

function groundVertices(n: number): Uint8Array {
  const r = rng(11);
  const out = new Uint8Array(n * 16);
  const view = new DataView(out.buffer);
  for (let k = 0; k < n; k++) {
    const nx = r() * 1.6 - 0.8;
    const nz = r() * 1.1 - 0.55;
    [r() * 2048, r() * 65535, r() * 2048].forEach((v, q) => view.setUint16(k * 16 + q * 2, v, true));
    [nx, Math.sqrt(1 - nx * nx - nz * nz), nz].forEach((v, q) => view.setInt16(k * 16 + 8 + q * 2, Math.round(v * 511) * 64, true));
  }
  return out;
}

describe('산·땅 꼭짓점 담기', () => {
  it('산: 풀면 바이트까지 그대로다(그림 자리·층·면 방향 포함)', () => {
    const v = farVertices(3000);
    const table = chartRows(charts);
    const packed = packVertices(v, place, { table, side: SIDE });
    expect(packed.length).toBe(planesOf(3000, true));
    expect(unpackVertices(packed, 3000, place, { table, side: SIDE })).toEqual(v);
  });

  it('땅: 풀면 바이트까지 그대로다', () => {
    const v = groundVertices(2000);
    const packed = packVertices(v, place);
    expect(packed.length).toBe(planesOf(2000, false));
    expect(unpackVertices(packed, 2000, place)).toEqual(v);
  });

  it('꼭짓점의 마지막 바이트(하늘이 보이는 정도)도 담을 수 있다', () => {
    for (const [v, table] of [[farVertices(500), { table: chartRows(charts), side: SIDE }], [groundVertices(500), undefined]] as const) {
      for (let k = 0; k < 500; k++) v[k * 16 + 15] = (k * 37) & 255;
      const packed = packVertices(v, place, table, true);
      expect(packed.length).toBe(planesOf(500, table !== undefined, true));
      expect(unpackVertices(packed, 500, place, table, true)).toEqual(v);
    }
  });

  it('조각에서 되짚은 만큼 작아진다: 그림 자리는 거의 0만 남는다', () => {
    const v = farVertices(3000);
    const table = chartRows(charts);
    const packed = packVertices(v, place, { table, side: SIDE });
    expect(deflateSync(packed, { level: 9 }).length).toBeLessThan(deflateSync(v, { level: 9 }).length * 0.75);
  });

  it('어느 조각에도 들지 않는 그림 자리는 담지 않고 알린다(잘못 구운 메시)', () => {
    const v = farVertices(10);
    new DataView(v.buffer).setUint16(6, 9, true);
    expect(() => packVertices(v, place, { table: chartRows(charts), side: SIDE })).toThrow('조각');
  });
});
