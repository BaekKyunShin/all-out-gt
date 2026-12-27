import { describe, expect, it } from 'vitest';
import { bumpySurface } from '../land/surfaceTestKit';
import { frameOf } from './frame';
import { landParts, packLand, type LandPlace, type Piece } from './landFile';
import { texelOf } from './stamp';

const SIDE = 2048;
const place: LandPlace = { origin: [-150, -900, -80], scale: [1 / 32, 1 / 64, 1 / 32] };
/** 조각 0은 땅, 나머지는 절벽. */
const s = bumpySurface(44, 255, { holes: true, patches: 6 });
const pieces: Piece[] = Array.from({ length: 5 }, (_, k) => ({ axis: [127, 20 * k, 40 - 30 * k], stamp: 20 + k * 9, layer: k % 3, px: k * 30, py: 7 + k, u0: -300 + 41 * k, v0: 90 - 77 * k }));
const parts = landParts(packLand(s, pieces, place), place, 60, SIDE);
const wallCount = s.patch!.reduce((a, p) => a + (p > 0 ? 1 : 0), 0);

/** 꼭짓점의 세계 자리. */
const at = (position: Uint16Array, v: number): [number, number, number] => [0, 1, 2].map((c) => place.origin[c]! + position[v * 4 + c]! * place.scale[c]!) as [number, number, number];

describe('구운 겉면 → 그리기 자료', () => {
  it('절벽과 땅으로 갈리고 삼각형을 하나도 잃지 않는다', () => {
    expect(parts.wall.index.length / 3).toBe(wallCount);
    expect(parts.soil.index.length / 3).toBe(s.index.length / 3 - wallCount);
  });

  it('절벽의 그림 자리는 그 조각에 비춘 자리다', () => {
    const { position, tile, face, sky } = parts.wall;
    let worst = 0;
    for (let v = 0; v < position.length / 4; v++) {
      const p = at(position, v);
      const uv = [(tile[v * 2]! / 65535) * SIDE, (tile[v * 2 + 1]! / 65535) * SIDE];
      const hits = pieces.filter((q) => q.layer === face[v * 4 + 3] && q.stamp === sky[v * 4 + 1]).map((q) => {
        const f = frameOf(...q.axis);
        const t = texelOf(q.stamp);
        const on = (d: readonly number[]): number => (d[0]! * p[0] + d[1]! * p[1] + d[2]! * p[2]) / t;
        // 그림 밖으로 나간 자리는 그림의 가장자리에 붙는다(시험의 조각은 겉면과 맞지 않는다).
        const clamp = (x: number): number => Math.min(SIDE, Math.max(0, x));
        return Math.hypot(clamp(q.px * 8 + on(f.u) - q.u0) - uv[0]!, clamp(q.py * 8 + on(f.v) - q.v0) - uv[1]!);
      });
      worst = Math.max(worst, Math.min(...hits));
    }
    expect(worst).toBeLessThan(0.05);
  });

  it('절벽이 없는 겉면(차에 비치는 성긴 풍경)도 담고, 나누지 않으면 원점을 걸쳐도 한 묶음이다', () => {
    const { patch, ...bare } = s;
    const { wall, soil } = landParts(packLand(bare, [], place), place, Infinity, SIDE);
    expect(patch).toBeDefined();
    expect(wall.index).toHaveLength(0);
    expect(soil.index).toHaveLength(s.index.length);
    expect(soil.tiles).toHaveLength(1);
  });

  it('하늘과 표시, 면 방향은 게임의 눈금으로 옮겨진다', () => {
    const open = new Set(parts.soil.sky.filter((_, k) => k % 4 === 0));
    for (const v of open) expect(v % 2).toBe(0);
    expect(new Set(parts.soil.sky.filter((_, k) => k % 4 === 2))).toEqual(new Set([0, 255]));
    for (const [n, one] of [[parts.wall.face, 127], [parts.soil.normal, 32704]] as const) for (let v = 0; v < n.length / 4; v += 7) expect(Math.hypot(n[v * 4]!, n[v * 4 + 1]!, n[v * 4 + 2]!) / one).toBeCloseTo(1, 1);
  });

  it('네모 칸마다 한 묶음이고, 묶음의 공이 제 꼭짓점을 모두 덮는다', () => {
    for (const { index, position, tiles } of [parts.wall, parts.soil]) {
      let next = 0;
      expect(tiles.length).toBeGreaterThan(4);
      for (const t of tiles) {
        expect(t.start).toBe(next);
        next += t.count;
        for (let k = t.start; k < t.start + t.count; k++) {
          const p = at(position, index[k]!);
          expect(Math.hypot(...p.map((x, c) => x - t.center[c]!))).toBeLessThanOrEqual(t.radius + 1e-3);
        }
      }
      expect(next).toBe(index.length);
    }
  });

  it('그림 조각 하나에 아홉 바이트를 넘게 쓰지 않는다(첫 꼭짓점에서 어긋난 만큼만 적는다)', () => {
    const spread = { ...s, patch: s.patch!.map((_, t) => (t % 600) + 1) };
    const list = Array.from({ length: 600 }, (_, k): Piece => {
      const axis = [127 - (k % 30), k % 70, (k * 37) % 127] as const;
      const f = frameOf(...axis);
      const v = s.index[k * 3]! * 3;
      const p = [0, 1, 2].map((c) => place.origin[c]! + s.position[v + c]! * place.scale[c]!);
      const on = (d: readonly number[]): number => Math.floor((d[0]! * p[0]! + d[1]! * p[1]! + d[2]! * p[2]!) / texelOf(24 + (k % 9)));
      return { axis, stamp: 24 + (k % 9), layer: k % 6, px: (k * 53) % 256, py: (k * 29) % 256, u0: on(f.u) - (k % 60), v0: on(f.v) - ((k * 7) % 60) };
    });
    const one = packLand(spread, list, place).length - packLand(spread, list.map((q) => ({ ...q, axis: list[0]!.axis, stamp: 24, layer: 0, px: 0, py: 0, u0: 0, v0: 0 })), place).length;
    expect(one / 600).toBeLessThan(9);
  });
});
