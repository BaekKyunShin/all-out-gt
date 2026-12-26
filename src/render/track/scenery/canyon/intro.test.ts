import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { WEATHERS } from '../../../../data/conditions';
import { ALPINE_CIRCUIT } from '../../../../data/tracks/alpine';
import { CANYON_CIRCUIT } from '../../../../data/tracks/canyon';
import { buildTrack } from '../../../../sim/track/track';
import { AERIAL, aerialIn, aerialShade, INTRO, introPose, newPose, type CamPose, type StartLine } from '../../../camera/cinematic';
import { planFloods } from '../land/floodlights';
import { unpackHeights } from '../land/heightCodec';
import { CANYON_META } from './meta';
import { canyonSite } from './site';

describe('레드 캐니언의 출발 전 영상', () => {
  const track = buildTrack(CANYON_CIRCUIT.layout);
  const i = Math.round(CANYON_CIRCUIT.startS / track.spacing) % track.count;
  const line: StartLine = { x: track.px[i]!, y: track.py[i]!, z: track.pz[i]!, fx: track.tx[i]!, fz: track.tz[i]! };
  const air = CANYON_CIRCUIT.introAerial!;
  const car = { x: line.x, y: line.y, z: line.z, yaw: Math.atan2(line.fx, line.fz) };
  const pose = (t: number): CamPose => introPose(t, line, car, newPose(), newPose(), air);
  const h = unpackHeights(readFileSync('public/assets/canyon/height.bin'), CANYON_META.height);
  /** 이 자리에서 r(m) 안의 가장 높은 땅이나 바위. */
  const top = (x: number, z: number, r: number): number => {
    let v = -Infinity;
    for (let a = -r; a <= r; a++) for (let b = -r; b <= r; b++) if (a * a + b * b <= r * r) v = Math.max(v, h.data[Math.round((z + b - h.z0) / h.step) * h.w + Math.round((x + a - h.x0) / h.step)]!);
    return v;
  };
  /** 화면 안의 자리(−1~1, 위가 +). 앞에 없으면 undefined. */
  const seen = (p: CamPose, x: number, y: number, z: number): [number, number] | undefined => {
    const f = [p.look.x - p.position.x, p.look.y - p.position.y, p.look.z - p.position.z];
    const n = Math.hypot(...f);
    const [fx, fy, fz] = f.map((v) => v / n) as [number, number, number];
    const flat = Math.hypot(fx, fz);
    const d = [x - p.position.x, y - p.position.y, z - p.position.z] as const;
    const dot = (a: readonly number[]): number => a[0]! * d[0] + a[1]! * d[1] + a[2]! * d[2];
    const depth = dot([fx, fy, fz]);
    if (depth <= 0) return undefined;
    const k = Math.tan((p.fov * Math.PI) / 360);
    return [dot([-fz / flat, 0, fx / flat]) / depth / k / (16 / 9), dot([(-fx * fy) / flat, flat, (-fz * fy) / flat]) / depth / k];
  };
  const during = (from: number, to: number): number[] => Array.from({ length: Math.ceil((to - from) / 0.05) }, (_, k) => from + k * 0.05);

  it('사막 언덕을 넘어 두 절벽 사이로 내려가고, 땅에도 벽에도 등주에도 닿지 않는다', () => {
    const { masts } = planFloods(track, canyonSite(track, CANYON_CIRCUIT.startS));
    expect(air.to[1]).toBeLessThan(air.from[1] - 20);
    for (const t of during(0, AERIAL.duration)) {
      const { position: p } = pose(t);
      expect(p.y - top(p.x, p.z, 12), `${t.toFixed(2)}초`).toBeGreaterThan(9);
      for (const m of masts) expect(Math.hypot(p.x - m.x, p.z - m.z) > 12 || p.y > m.y + 20, `${t.toFixed(2)}초 등주`).toBe(true);
    }
    for (const t of during(AERIAL.duration, AERIAL.duration + INTRO.drone)) {
      const { position: p } = pose(t);
      expect(p.y - top(p.x, p.z, 4), `${t.toFixed(2)}초`).toBeGreaterThan(8);
    }
  });

  it('처음부터 끝까지 협곡 속으로 난 길이 화면 가운데에 보이고, 양쪽 절벽이 검은 띠 안쪽에 선다', () => {
    // 화면 위아래 검은 띠가 저마다 1/8쯤 덮는다(보이는 끝 = 0.744).
    const road = (s: number): readonly [number, number, number] => {
      const k = Math.round(s / track.spacing);
      return [track.px[k]!, track.py[k]!, track.pz[k]!];
    };
    for (const t of [0, 1, 2, 3.35]) {
      const p = pose(t);
      const away = seen(p, ...road(1250))!;
      expect(Math.abs(away[0]), `${t}초 길`).toBeLessThan(0.3);
      expect(Math.abs(away[1]), `${t}초 길`).toBeLessThan(0.4);
      // 동쪽 벽의 첨탑과 서쪽의 큰 바위 상(둘 다 길에서 100m 넘게 솟았다).
      const [spire, mesa] = [seen(p, -116, 145, 160)!, seen(p, -372, 149, -92)!];
      expect(spire[0], `${t}초 첨탑`).toBeGreaterThan(0.05);
      expect(mesa[0], `${t}초 바위 상`).toBeLessThan(-0.05);
      for (const v of [spire, mesa]) {
        expect(Math.abs(v[0]), `${t}초 옆`).toBeLessThan(0.9);
        expect(v[1], `${t}초 꼭대기`).toBeGreaterThan(0.1);
        expect(v[1], `${t}초 꼭대기`).toBeLessThan(0.74);
      }
    }
  });

  it('그림자는 카메라 둘레의 땅에 맞춘다: 가까운 덤불이 그림자 없이 떠 보이지 않게(먼 곳에 맞추는 알프스는 그대로)', () => {
    for (const t of during(0, AERIAL.duration)) {
      const p = pose(t);
      const at = aerialShade(p, air, { x: 0, y: 0, z: 0 });
      expect([at.x, at.z]).toEqual([p.position.x, p.position.z]);
      expect(Math.abs(at.y - h.data[Math.round((at.z - h.z0) / h.step) * h.w + Math.round((at.x - h.x0) / h.step)]!), `${t.toFixed(2)}초`).toBeLessThan(12);
    }
    const far = aerialShade(pose(1), ALPINE_CIRCUIT.introAerial!, { x: 0, y: 0, z: 0 });
    expect(far).toEqual({ ...pose(1).look });
  });

  it('어느 날씨에나 넣는다(안개에도 가까운 절벽이 겹겹이 옅어지며 보인다)', () => {
    for (const w of WEATHERS) expect(aerialIn(air, w)).toBe(air);
  });
});
