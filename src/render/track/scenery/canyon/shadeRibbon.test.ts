import { readFileSync } from 'node:fs';
import { Ray, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { resolveConditions } from '../../../../data/conditions';
import { CANYON_CIRCUIT } from '../../../../data/tracks/canyon';
import { buildTrack } from '../../../../sim/track/track';
import { sunDirection } from '../../../env/environment';
import { unpackHeights } from '../land/heightCodec';
import { CANYON_META } from './meta';
import { ribbonLift, shadeRibbon } from './shadeRibbon';
import { shadesOf } from './shades';

const track = buildTrack(CANYON_CIRCUIT.layout);

describe('shadeRibbon(차 그늘의 막이 될 길 둘레의 띠)', () => {
  const g = shadeRibbon(track);
  const p = g.getAttribute('position');
  const index = g.getIndex()!;

  it('노면과 갓길에 난간 밖 14m까지 덮는다(낮은 해에 난간 가까이 선 차의 지붕까지)', () => {
    const per = p.count / (track.count + 1);
    for (let r = 0; r < track.count; r += 37) {
      const d = Array.from({ length: per }, (_, k) => (p.getX(r * per + k) - track.px[r]!) * track.lx[r]! + (p.getY(r * per + k) - track.py[r]!) * track.ly[r]! + (p.getZ(r * per + k) - track.pz[r]!) * track.lz[r]!);
      expect(Math.max(...d)).toBeCloseTo(track.wallLeft[r]! + 14, 2);
      expect(-Math.min(...d)).toBeCloseTo(track.wallRight[r]! + 14, 2);
    }
  });

  it('가볍고, 서 있는 면이 없다', () => {
    expect(index.count / 3).toBeLessThan(12_000);
    for (let t = 0; t < index.count; t += 3) {
      const [a, b, c] = [0, 1, 2].map((e) => index.getX(t + e)) as [number, number, number];
      const u = [p.getX(b) - p.getX(a), p.getY(b) - p.getY(a), p.getZ(b) - p.getZ(a)] as const;
      const v = [p.getX(c) - p.getX(a), p.getY(c) - p.getY(a), p.getZ(c) - p.getZ(a)] as const;
      const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]] as const;
      const l = Math.hypot(...n);
      if (l > 1e-3) expect(Math.abs(n[1]) / l).toBeGreaterThan(0.8);
    }
  });
});

describe('절벽 그늘 속을 달리는 차', () => {
  const heights = (file: string, meta: Parameters<typeof unpackHeights>[1]) => unpackHeights(readFileSync(`public/assets/canyon/${file}.bin`), meta);
  const ground = { near: heights('height', CANYON_META.height), far: heights('height_far', CANYON_META.heightFar) };
  const { near } = ground;
  const point = (i: number, d: number, up = 0): Vector3 => new Vector3(track.px[i]! + track.lx[i]! * d, track.py[i]! + track.ly[i]! * d + up, track.pz[i]! + track.lz[i]! * d);

  // 협곡은 해를 등지고 내려간다: 해가 낮으면 막이 길에서 천천히 떠올라, 모자라면 노면은 그늘인데 지붕과 뒷날개만 햇빛에 물들고 달리는 내내 깜빡인다.
  it.each(['day', 'sunset', 'night'] as const)('%s: 노면이 깊은 그늘이면 지붕까지 그늘에 든다', (time) => {
    const c = resolveConditions(time, 'clear', CANYON_CIRCUIT.look);
    const { line } = shadesOf(ground, c.sunAzimuthDeg, c.sunElevationDeg);
    const cell = (x: number, z: number): number => Math.round((z - near.z0) / near.step) * near.w + Math.round((x - near.x0) / near.step);
    /** 이 자리의 그늘 끝이 땅에서 얼마나 위인가(m). */
    const deep = (x: number, z: number): number => line[cell(x, z)]! - near.data[cell(x, z)]!;
    const sun = sunDirection(c.sunElevationDeg, c.sunAzimuthDeg);
    const lift = ribbonLift(c.sunElevationDeg);
    const p = shadeRibbon(track).getAttribute('position');
    const corner = (k: number): Vector3 => new Vector3().fromBufferAttribute(p, k).addScaledVector(sun, lift);
    const hit = new Vector3();
    const covered = (from: Vector3, at: number): boolean => {
      const ray = new Ray(from, sun);
      for (let r = at - 60; r < at + 60; r++) {
        const k = ((r + track.count) % track.count) * 2;
        const [a, b, d, e] = [corner(k), corner(k + 1), corner(k + 2), corner(k + 3)];
        // 막은 제가 놓인 높이가 그늘인 자리에서만 가린다(light.ts canyonShadeTest — canyonSun의 0.35m까지 같은 셈).
        for (const [u, v, w] of [[a, d, b], [b, d, e]] as const) if (ray.intersectTriangle(u, v, w, false, hit) && hit.y < line[cell(hit.x, hit.z)]! - 0.35) return true;
      }
      return false;
    };
    let [spots, bare] = [0, 0];
    for (let i = 0; i < track.count; i += 16) for (const d of [-4, 0, 4]) {
      const { x, z } = point(i, d);
      if ([[0, 0], [3, 0], [-3, 0], [0, 3], [0, -3]].some(([dx, dz]) => deep(x + dx!, z + dz!) < 2.5)) continue;
      for (const up of [0.9, 1.25]) {
        spots++;
        if (!covered(point(i, d, up), i)) bare++;
      }
    }
    expect(spots).toBeGreaterThan(time === 'sunset' ? 300 : 5);
    expect(bare / spots, `${spots}곳 가운데 ${bare}곳`).toBeLessThan(0.02);
  });
});
