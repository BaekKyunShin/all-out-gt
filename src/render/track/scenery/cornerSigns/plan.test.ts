import { describe, expect, it } from 'vitest';
import { trackById } from '../../../../data/tracks';
import { buildTrack, createTrackQuery, type Track } from '../../../../sim/track/track';
import { BOARDS, RIBBON, planBoards, planRibbon, sharpCorners, type SharpCorner } from './plan';

const tracks = new Map<string, Track>();
const trackOf = (id: string): Track => {
  const t = tracks.get(id) ?? buildTrack(trackById(id)!.layout);
  tracks.set(id, t);
  return t;
};
const ALL = ['coast', 'alpine', 'canyon', 'city'] as const;
const at = (t: Track, s: number): number => ((Math.round(s / t.spacing) % t.count) + t.count) % t.count;
const each = (run: (t: Track, c: SharpCorner, name: string) => void): void => {
  for (const id of ALL) sharpCorners(trackOf(id)).forEach((c, k) => run(trackOf(id), c, `${id} ${k}`));
};

describe('급한 코너 고르기', () => {
  it('서킷마다 줄여야 하는 코너만 고른다', () => {
    // 바로 이어지는 같은 쪽 코너(알프스 1·2번, 도심 7·8번 등)는 하나로 센다.
    expect(ALL.map((id) => sharpCorners(trackOf(id)).length)).toEqual([2, 5, 8, 9]);
  });

  it('도는 쪽과 가장 급한 반지름이 실제 곡률과 맞는다', () => {
    each((t, c, name) => {
      const mid = at(t, c.apex);
      expect(Math.sign(t.curvature[mid]!), name).toBe(c.turn);
      expect(1 / Math.abs(t.curvature[mid]!), name).toBeCloseTo(c.radius, 3);
      expect(c.radius, name).toBeLessThanOrEqual(100);
    });
  });
});

describe('세우는 표지판', () => {
  const q = createTrackQuery();

  it('코너 바깥쪽 벽 너머에, 코너마다 셋에서 열두 장까지 선다', () => {
    each((t, c, name) => {
      const boards = planBoards(t, c);
      expect(boards.length, name).toBeGreaterThanOrEqual(3);
      expect(boards.length, name).toBeLessThanOrEqual(BOARDS.most);
      for (const b of boards) {
        t.query(b.x, t.py[b.index]!, b.z, q, b.index);
        const out = -c.turn * q.lateral - (c.turn > 0 ? q.wallRight : q.wallLeft);
        expect(out, name).toBeGreaterThan(BOARDS.out - 0.15);
        expect(out, name).toBeLessThan(BOARDS.out + 0.15);
      }
    });
  });

  it('달려오는 차를 마주 보고, 화살표는 꺾이는 쪽을 가리킨다', () => {
    each((t, c, name) => {
      for (const b of planBoards(t, c)) {
        const i = at(t, b.index * t.spacing - BOARDS.sight);
        const [dx, dz] = [t.px[i]! - b.x, t.pz[i]! - b.z];
        const d = Math.hypot(dx, dz);
        expect((Math.sin(b.yaw) * dx + Math.cos(b.yaw) * dz) / d, name).toBeGreaterThan(0.999);
        // 보는 사람의 오른쪽 = 판의 +x. 왼쪽 코너면 화살표가 그 반대다.
        const [rx, rz] = [Math.cos(b.yaw), -Math.sin(b.yaw)];
        const leftOfDriver = -(rx * t.lx[i]! + rz * t.lz[i]!);
        expect(Math.sign(leftOfDriver), name).toBe(1);
        expect(b.arrow, name).toBe(-c.turn);
      }
    });
  });

  it('판끼리 겹치지 않고, 어느 도로 위에도 서지 않는다', () => {
    each((t, c, name) => {
      const boards = planBoards(t, c);
      boards.forEach((b, k) => {
        const next = boards[k + 1];
        // 짧은 시케인에서도 판 폭(2m)의 세 배는 벌어진다.
        if (next) expect(Math.hypot(next.x - b.x, next.z - b.z), name).toBeGreaterThan(6);
        t.query(b.x, t.py[b.index]!, b.z, q, -1);
        expect(Math.abs(q.lateral), name).toBeGreaterThan(q.halfWidth + 1);
      });
    });
  });
});

describe('방호벽 위의 띠', () => {
  it('코너 바깥 벽 윗면을 따라 끊기지 않고 이어진다', () => {
    each((t, c, name) => {
      const r = planRibbon(t, c);
      expect(r.length, name).toBeGreaterThan(8);
      r.forEach((p, k) => {
        const side = -c.turn;
        const l = Math.hypot(t.lx[p.index]!, t.lz[p.index]!);
        const wall = side > 0 ? t.wallLeft[p.index]! : t.wallRight[p.index]!;
        const lat = ((p.x - t.px[p.index]!) * t.lx[p.index]! + (p.z - t.pz[p.index]!) * t.lz[p.index]!) / l;
        expect(lat * side - wall, name).toBeCloseTo(RIBBON.out, 3);
        // 도로 쪽을 본다.
        expect((p.nx * t.lx[p.index]! + p.nz * t.lz[p.index]!) * side, name).toBeLessThan(-0.99 * l);
        const next = r[k + 1];
        if (next) {
          const step = Math.hypot(next.x - p.x, next.y - p.y, next.z - p.z);
          expect(step, name).toBeLessThan(3);
          expect(next.s - p.s, name).toBeCloseTo(step, 3);
        }
      });
    });
  });
});
