import { readFileSync } from 'node:fs';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { beforeAll, describe, expect, it } from 'vitest';
import { WEATHERS } from '../../../../data/conditions';
import { ALPINE_CIRCUIT } from '../../../../data/tracks/alpine';
import { buildTrack } from '../../../../sim/track/track';
import { AERIAL, aerialIn, INTRO, introPose, newPose, type CamPose, type StartLine } from '../../../camera/cinematic';
import { ALPS_META } from './meta';

/** 구운 땅의 성긴 삼각형을 25m 칸의 가장 높은 값으로. */
async function heights(): Promise<(x: number, z: number) => number> {
  await MeshoptDecoder.ready;
  const top = new Map<string, number>();
  for (const name of ['ground', 'far'] as const) {
    const m = ALPS_META[name].meshes.probe;
    const src = new Uint8Array(readFileSync(`public/assets/alps/${name}_probe.bin`));
    const bytes = new Uint8Array(m.vertexCount * 16);
    MeshoptDecoder.decodeVertexBuffer(bytes, m.vertexCount, 16, src.subarray(0, m.vertexBytes));
    const index = new Uint32Array(m.indexCount);
    MeshoptDecoder.decodeIndexBuffer(new Uint8Array(index.buffer), m.indexCount, 4, src.subarray(m.vertexBytes, m.vertexBytes + m.indexBytes));
    const u16 = new Uint16Array(bytes.buffer);
    const at = (k: number): [number, number, number] => [0, 1, 2].map((c) => u16[k * 8 + c]! * m.scale[c]! + m.origin[c]!) as [number, number, number];
    for (let t = 0; t < index.length; t += 3) {
      const p = [0, 1, 2].map((c) => at(index[t + c]!));
      if (p.every(([x, , z]) => Math.abs(x) > 1500 || Math.abs(z) > 1500)) continue;
      const y = Math.max(...p.map((v) => v[1]));
      const [x0, x1] = [Math.min(...p.map((v) => v[0])), Math.max(...p.map((v) => v[0]))];
      const [z0, z1] = [Math.min(...p.map((v) => v[2])), Math.max(...p.map((v) => v[2]))];
      for (let i = Math.floor(x0 / 25); i <= Math.floor(x1 / 25); i++) {
        for (let j = Math.floor(z0 / 25); j <= Math.floor(z1 / 25); j++) {
          const key = `${i},${j}`;
          top.set(key, Math.max(top.get(key) ?? -Infinity, y));
        }
      }
    }
  }
  return (x, z) => top.get(`${Math.floor(x / 25)},${Math.floor(z / 25)}`) ?? -Infinity;
}

describe('알프스의 출발 전 영상', () => {
  const track = buildTrack(ALPINE_CIRCUIT.layout);
  const i = Math.round(ALPINE_CIRCUIT.startS / track.spacing) % track.count;
  const line: StartLine = { x: track.px[i]!, y: track.py[i]!, z: track.pz[i]!, fx: track.tx[i]!, fz: track.tz[i]! };
  const air = ALPINE_CIRCUIT.introAerial!;
  const car = { x: line.x, y: line.y, z: line.z, yaw: Math.atan2(line.fx, line.fz) };
  const pose = (t: number): CamPose => introPose(t, line, car, newPose(), newPose(), air);
  /** 화면 안의 자리(−1~1, 위가 +). 앞에 없으면 undefined. */
  const seen = (p: CamPose, x: number, y: number, z: number): [number, number] | undefined => {
    const f = [p.look.x - p.position.x, p.look.y - p.position.y, p.look.z - p.position.z];
    const n = Math.hypot(...f);
    const [fx, fy, fz] = f.map((v) => v / n) as [number, number, number];
    const flat = Math.hypot(fx, fz);
    const right = [-fz / flat, 0, fx / flat];
    const up = [-fx * fy / flat, flat, -fz * fy / flat];
    const d = [x - p.position.x, y - p.position.y, z - p.position.z];
    const dot = (a: number[]): number => a[0]! * d[0]! + a[1]! * d[1]! + a[2]! * d[2]!;
    const depth = dot([fx, fy, fz]);
    if (depth <= 0) return undefined;
    const k = Math.tan((p.fov * Math.PI) / 360);
    return [dot(right) / depth / k / (16 / 9), dot(up) / depth / k];
  };
  let land: (x: number, z: number) => number;
  beforeAll(async () => {
    land = await heights();
  });

  it('서쪽 계곡 위에서 나무보다 훨씬 높이 날고, 이어지는 드론 컷도 땅에 묻히지 않는다', () => {
    expect(air.from[0]).toBeLessThan(Math.min(...track.px) - 200);
    expect(air.to[0]).toBeGreaterThan(air.from[0]);
    for (let t = 0; t < AERIAL.duration; t += 0.1) {
      const { position: p } = pose(t);
      expect(p.y - land(p.x, p.z), `${t.toFixed(1)}초`).toBeGreaterThan(45);
    }
    for (let t = AERIAL.duration; t < AERIAL.duration + INTRO.drone; t += 0.1) {
      const { position: p } = pose(t);
      expect(p.y - land(p.x, p.z)).toBeGreaterThan(10);
    }
  });

  it('베터호른 꼭대기와 출발 직선이 처음부터 끝까지 검은 띠 안쪽에 있고, 출발 직선은 제목(왼쪽)을 피한다', () => {
    // 화면 위아래 검은 띠가 저마다 1/8쯤 덮는다.
    for (const t of [0, 1, 2, 3.3]) {
      const peak = seen(pose(t), 4600, 1690, 0)!;
      expect(Math.abs(peak[1]), `${t}초 꼭대기`).toBeLessThan(0.74);
      const start = seen(pose(t), line.x, line.y + 8, line.z)!;
      expect(Math.abs(start[1]), `${t}초 출발선`).toBeLessThan(0.74);
      expect(start[0]).toBeGreaterThan(0.05);
      expect(start[0]).toBeLessThan(0.6);
    }
  });

  it('안개에는 항공 컷을 뺀다(아무것도 보이지 않는다)', () => {
    for (const w of WEATHERS) expect(aerialIn(air, w)).toBe(w === 'fog' ? undefined : air);
    expect(aerialIn(undefined, 'clear')).toBeUndefined();
  });
});
