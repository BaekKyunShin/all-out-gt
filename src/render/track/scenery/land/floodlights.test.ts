import { describe, expect, it } from 'vitest';
import { ALPINE_CIRCUIT } from '../../../../data/tracks/alpine';
import { CANYON_CIRCUIT } from '../../../../data/tracks/canyon';
import { Track } from '../../../../sim/track/track';
import { bakeFloods, buildFloodlights, FLOOD, floodAt, planFloods } from './floodlights';
import { ALPINE_SITE, alpineSite } from '../alpine/site';
import { CANYON_META } from '../canyon/meta';
import { canyonSite } from '../canyon/site';

const track = new Track(ALPINE_CIRCUIT.layout);
const startS = ALPINE_CIRCUIT.startS;
const plan = planFloods(track, alpineSite(track, startS));

/** 진행거리 s에서 옆으로 d(왼쪽 +) 떨어진 노면 자리. */
function road(s: number, d: number, t = track): [number, number, number] {
  const i = ((Math.round(s / t.spacing) % t.count) + t.count) % t.count;
  const l = Math.hypot(t.lx[i]!, t.lz[i]!);
  return [t.px[i]! + (t.lx[i]! / l) * d, t.py[i]!, t.pz[i]! + (t.lz[i]! / l) * d];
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

  it('공개된 자리를 지킨다: 굽이를 고르는 규칙을 바꿔도 등주가 옮겨 가지 않는다', () => {
    expect(plan.masts.map((m) => Math.round(m.index * track.spacing))).toEqual([1061, 1093, 1125, 1158, 1190, 1222, 1632, 1666, 1700, 1734, 1772, 1805, 1839, 1872, 2349, 2380, 2412, 2443, 2474, 2505, 2537, 2568]);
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

describe('레드 캐니언의 투광등', () => {
  const canyon = new Track(CANYON_CIRCUIT.layout);
  const lights = planFloods(canyon, canyonSite(canyon, CANYON_CIRCUIT.startS));
  const at = (s: number): number[] => [-7, -3.5, 0, 3.5, 7].map((d) => floodAt(lights.heads, ...road(s, d, canyon)));

  it('짧은 두 굽이로 나뉜 바위탑 헤어핀도 도로 전 폭이 끊기지 않고 밝다', () => {
    for (let s = 2010; s <= 2135; s += 5) expect(Math.min(...at(s)), `${s}m`).toBeGreaterThan(0.2);
  });

  it('등주는 헤어핀의 바깥쪽(왼쪽)에 선다', () => {
    const tower = lights.masts.filter((m) => m.index * canyon.spacing > 1990 && m.index * canyon.spacing < 2160);
    expect(tower.length).toBeGreaterThanOrEqual(4);
    for (const m of tower) expect(m.side).toBe(1);
  });

  it('그 자리의 불빛을 되묻는다(물보라와 연기가 받는 빛): 그림의 값이고, 그림 밖은 0이다', () => {
    const floods = buildFloodlights(canyon, canyonSite(canyon, CANYON_CIRCUIT.startS), CANYON_META.ground);
    const [x, y, z] = road(2060, 0, canyon);
    expect(floods.at(x, z) / floodAt(lights.heads, x, y, z)).toBeGreaterThan(0.85);
    expect(floods.at(x, z) / floodAt(lights.heads, x, y, z)).toBeLessThan(1.15);
    // 산 그늘도 같은 그림에서 되묻는다(알프스). 채우기 전과 그림 밖은 볕이다.
    expect(floods.sunAt(x, z)).toBe(1);
    const n = Math.sqrt((floods.uniforms.floodMap.value.image.data as Uint8Array).length / 2);
    floods.shade(() => 51, n * n);
    expect(floods.sunAt(x, z)).toBeCloseTo(0.2, 5);
    expect(floods.sunAt(5000, 0)).toBe(1);
    const dark = road(1300, 0, canyon);
    expect(floods.at(dark[0], dark[2])).toBe(0);
    expect(floods.at(5000, 0)).toBe(0);
    floods.dispose();
  });

  it('협곡 속과 사막은 달빛과 전조등뿐이다', () => {
    for (const s of [1000, 1300, 1600, 1850, 2400, 2700, 3060, 3400]) expect(Math.max(...at(s)), `${s}m`).toBe(0);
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
