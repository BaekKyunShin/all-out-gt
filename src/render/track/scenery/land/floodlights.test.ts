import { describe, expect, it } from 'vitest';
import { ALPINE_CIRCUIT } from '../../../../data/tracks/alpine';
import { Track } from '../../../../sim/track/track';
import { bakeFloods, FLOOD, floodAt, planFloods } from './floodlights';
import { ALPINE_SITE, alpineSite } from '../alpine/site';

const track = new Track(ALPINE_CIRCUIT.layout);
const startS = ALPINE_CIRCUIT.startS;
const plan = planFloods(track, alpineSite(track, startS));

/** 진행거리 s에서 옆으로 d(왼쪽 +) 떨어진 노면 자리. */
function road(s: number, d: number): [number, number, number] {
  const i = ((Math.round(s / track.spacing) % track.count) + track.count) % track.count;
  const l = Math.hypot(track.lx[i]!, track.lz[i]!);
  return [track.px[i]! + (track.lx[i]! / l) * d, track.py[i]!, track.pz[i]! + (track.lz[i]! / l) * d];
}
const lux = (s: number, d: number): number => floodAt(plan.heads, ...road(s, d));
/** 도로 폭 전체(±7m)의 밝기. */
const across = (s: number): number[] => [-7, -3.5, 0, 3.5, 7].map((d) => lux(s, d));

describe('투광등 배치(planFloods)', () => {
  it('등주는 헤어핀 네 곳의 바깥쪽, 가드레일 바로 뒤에 선다', () => {
    expect(plan.masts.length).toBeGreaterThanOrEqual(12);
    expect(plan.masts.length).toBeLessThanOrEqual(22);
    for (const m of plan.masts) {
      // 앞뒤 30m의 평균 굽음(코너 안의 짧은 직선에 선 등주도 있다).
      let c = 0;
      for (let k = -30; k <= 30; k++) c += track.curvature[(m.index + k + track.count) % track.count]! / 61;
      expect(Math.abs(c), `${m.index}: 굽은 곳`).toBeGreaterThan(1 / 110);
      expect(m.side, `${m.index}: 바깥쪽`).toBe(c > 0 ? -1 : 1);
      const [x, , z] = road(m.index * track.spacing, 0);
      const wall = m.side > 0 ? track.wallLeft[m.index]! : track.wallRight[m.index]!;
      const d = Math.hypot(m.x - x, m.z - z);
      expect(d).toBeGreaterThan(wall + 0.5);
      expect(d).toBeLessThan(wall + 3);
    }
  });

  it('출발 직선: 관중석과 피트 사이 도로 전 폭이 고르게 밝다(어두운 곳도 가장 밝은 곳의 1/5 이상)', () => {
    const all: number[] = [];
    for (let s = ALPINE_SITE.stand.from + 15; s <= ALPINE_SITE.stand.to - 10; s += 5) all.push(...across(startS + s));
    expect(Math.min(...all)).toBeGreaterThan(0.4);
    expect(Math.min(...all) / Math.max(...all)).toBeGreaterThan(0.2);
  });

  it('헤어핀: 안쪽 가장자리까지 닿고, 등주와 등주 사이도 어둡게 끊기지 않는다', () => {
    for (const [a, b] of [[1085, 1205], [1645, 1725], [1785, 1860], [2365, 2555]] as const) {
      for (let s = a; s <= b; s += 5) expect(Math.min(...across(s)), `${s}m`).toBeGreaterThan(0.3);
    }
  });

  it('등에서 멀면 밤은 밤대로 어둡다(내리막·정상·암벽)', () => {
    for (const s of [700, 860, 1400, 2050, 2900, 3300, 3500]) expect(lux(s, 0), `${s}m`).toBe(0);
  });

  it('차에 비출 등(spots)은 띄엄띄엄(28m 이상) 있고, 등마다 노면과 비슷한 밝기를 낸다', () => {
    expect(plan.spots.length).toBeGreaterThan(plan.masts.length);
    for (let i = 0; i < plan.spots.length; i++) for (let j = 0; j < i; j++) {
      const [a, b] = [plan.spots[i]!, plan.spots[j]!];
      expect(Math.hypot(a.headX - b.headX, a.headZ - b.headZ)).toBeGreaterThan(28);
    }
  });
});

describe('투광등 빛 그림(bakeFloods)', () => {
  const box = { x0: -544, z0: -1078, size: 2048 };
  const map = bakeFloods(plan, track, box, 1024);
  const read = (x: number, z: number): number => {
    // 두 줄 사이를 이어 읽는다(셰이더의 LinearFilter와 같게).
    const u = ((x - box.x0) / box.size) * 1024 - 0.5;
    const v = ((z - box.z0) / box.size) * 1024 - 0.5;
    const [i, j] = [Math.floor(u), Math.floor(v)];
    const at = (a: number, b: number): number => map[(j + b) * 1024 + i + a]! / 255;
    const [f, g] = [u - i, v - j];
    const r = (at(0, 0) * (1 - f) + at(1, 0) * f) * (1 - g) + (at(0, 1) * (1 - f) + at(1, 1) * f) * g;
    return r * r * FLOOD.max;
  };

  it('도로에서 그림의 값이 식의 값과 같다(±6%)', () => {
    for (const s of [startS - 80, startS - 40, 1120, 1180, 1690, 1820, 2450]) for (const d of [-7, 0, 7]) {
      const p = road(s, d);
      expect(Math.abs(read(p[0], p[2]) / floodAt(plan.heads, ...p) - 1), `${s}m ${d}`).toBeLessThan(0.06);
    }
  });

  it('등이 없는 곳은 0이고 어디도 넘치지 않는다', () => {
    const p = road(3300, 0);
    expect(read(p[0], p[2])).toBe(0);
    expect(map.reduce((m, v) => Math.max(m, v), 0)).toBeLessThan(255);
  });
});
