import { describe, expect, it } from 'vitest';
import { CITY_CIRCUIT, CITY_OVERPASS } from '../../../data/tracks/city';
import { COAST_CIRCUIT } from '../../../data/tracks/coast';
import { buildTrack } from '../../../sim/track/track';
import { planCity } from './cityPlan';
import { Footprints, TrackField } from './placement';
import { PROP_KINDS, footprintOf, planStreetProps, type PropKind, type PropSpot } from './propsPlan';

const track = buildTrack(CITY_CIRCUIT.layout);
const field = new TrackField(track);
const city = planCity(track, CITY_CIRCUIT, 7, 1);
const props = planStreetProps(track, CITY_CIRCUIT, city, 7, 1);

const label = (p: PropSpot) => `${p.kind}#${p.variant} at ${p.x.toFixed(1)},${p.z.toFixed(1)} (i ${p.index}, side ${p.side})`;
const count = (list: readonly PropSpot[], kind: PropKind) => list.filter((p) => p.kind === kind).length;

/** 부지 네 모서리(+여유). */
function corners(p: PropSpot, grow = 0): [number, number][] {
  const f = footprintOf(p.kind, p.variant);
  const fx = Math.sin(p.yaw);
  const fz = Math.cos(p.yaw);
  const lx = Math.cos(p.yaw);
  const lz = -Math.sin(p.yaw);
  const hw = f.w / 2 + grow;
  const hd = f.d / 2 + grow;
  return [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ].map(([u, v]) => [p.x + lx * u! * hw + fx * v! * hd, p.z + lz * u! * hw + fz * v! * hd]);
}

/** 소품 위치의 트랙 기준 횡오프셋(왼쪽 +). */
function lateral(p: PropSpot): number {
  const i = p.index;
  return (p.x - track.px[i]!) * track.lx[i]! + (p.z - track.pz[i]!) * track.lz[i]!;
}

describe('planStreetProps', () => {
  it('종류마다 알맞은 수가 놓이고, 전체 수는 상한을 넘지 않는다', () => {
    expect(count(props, 'lamp')).toBeGreaterThanOrEqual(80);
    expect(count(props, 'trafficLight')).toBeGreaterThanOrEqual(10);
    expect(count(props, 'trafficLight')).toBeLessThanOrEqual(60);
    expect(count(props, 'sign')).toBeGreaterThanOrEqual(8);
    expect(count(props, 'bench')).toBeGreaterThanOrEqual(15);
    expect(count(props, 'planter')).toBeGreaterThanOrEqual(20);
    expect(count(props, 'hydrant')).toBeGreaterThanOrEqual(15);
    expect(count(props, 'bollard')).toBeGreaterThanOrEqual(30);
    expect(count(props, 'bin')).toBeGreaterThanOrEqual(15);
    expect(props.length).toBeLessThan(1400);
    for (const p of props) expect(PROP_KINDS).toContain(p.kind);
  });

  it('어떤 소품도 도로·런오프·벽(+0.6m) 위에 놓이지 않는다', () => {
    for (const p of props) {
      const f = footprintOf(p.kind, p.variant);
      expect(field.rectClear(p.x, p.z, p.yaw, f.w, f.d, 0.6), label(p)).toBe(true);
    }
  });

  it('바다 위(안벽 1m 여유 포함)에 없다', () => {
    for (const p of props) for (const [x, z] of corners(p, 1)) expect(city.isSea(x, z), label(p)).toBe(false);
  });

  it('건물과 겹치지 않고, 키 큰 소품은 1층 차양(외벽에서 1.7m) 밖에 선다', () => {
    const b = new Footprints();
    for (const s of city.buildings) b.tryAdd(s.x, s.z, s.yaw, s.w, s.d);
    for (const p of props) {
      const f = footprintOf(p.kind, p.variant);
      const tall = p.kind === 'trafficLight' || p.kind === 'lamp' || p.kind === 'sign';
      expect(b.overlaps(p.x, p.z, p.yaw, f.w, f.d, tall ? 2 : 0.4), label(p)).toBe(false);
    }
  });

  it('소품끼리 겹치지 않는다', () => {
    const f = new Footprints();
    for (const p of props) {
      const fp = footprintOf(p.kind, p.variant);
      expect(f.tryAdd(p.x, p.z, p.yaw, fp.w, fp.d, 0.1), label(p)).toBe(true);
    }
  });

  it('트랙 가로등 기둥·나무·교각을 피한다', () => {
    for (const p of props) {
      const f = footprintOf(p.kind, p.variant);
      const r = Math.hypot(f.w, f.d) / 2;
      for (const l of city.lamps) expect(Math.hypot(p.x - l.x, p.z - l.z), label(p)).toBeGreaterThan(r + 0.9);
      for (const t of city.trees) expect(Math.hypot(p.x - t.x, p.z - t.z), label(p)).toBeGreaterThan(r + 1.2);
      const piers = new Footprints();
      for (const q of city.piers) piers.tryAdd(q.x, q.z, q.yaw, 7, 2.6);
      expect(piers.overlaps(p.x, p.z, p.yaw, f.w, f.d, 0.8), label(p)).toBe(false);
    }
  });

  it('관중석과 출발 게이트 근처를 비워 둔다', () => {
    const n = track.count;
    const startI = Math.round(CITY_CIRCUIT.startS / track.spacing) % n;
    for (const p of props) {
      const ds = Math.min((p.index - startI + n) % n, (startI - p.index + n) % n) * track.spacing;
      expect(ds, label(p)).toBeGreaterThan(10);
      for (const st of city.grandstands) {
        const span = (st.index1 - st.index0 + n) % n;
        const inside = (p.index - st.index0 + n) % n <= span;
        if (inside && p.side === st.side) {
          const wall = st.side > 0 ? track.wallLeft[p.index]! : track.wallRight[p.index]!;
          expect(Math.abs(lateral(p)) - wall, label(p)).toBeGreaterThan(16);
        }
      }
    }
  });

  it('벽과 건물 사이 보도 띠(벽 바깥 0.5~12m)에 서고, side는 실제 놓인 쪽과 같다', () => {
    for (const p of props) {
      const lat = lateral(p);
      expect(Math.sign(lat), label(p)).toBe(p.side);
      const wall = p.side > 0 ? track.wallLeft[p.index]! : track.wallRight[p.index]!;
      const behind = Math.abs(lat) - wall - 0.35;
      expect(behind, label(p)).toBeGreaterThan(0.5);
      expect(behind, label(p)).toBeLessThan(12);
    }
  });

  it('지면 높이에 선다', () => {
    for (const p of props) expect(p.y, label(p)).toBeCloseTo(city.groundAt(p.x, p.z), 6);
  });

  it('벤치·소화전·화분·휴지통·보도 가로등은 도로 쪽을 향한다', () => {
    const facing: PropKind[] = ['bench', 'hydrant', 'planter', 'bin', 'lamp'];
    for (const p of props) {
      if (!facing.includes(p.kind)) continue;
      const i = p.index;
      const dot = Math.sin(p.yaw) * -p.side * track.lx[i]! + Math.cos(p.yaw) * -p.side * track.lz[i]!;
      expect(dot, label(p)).toBeGreaterThan(0.85);
    }
  });

  it('신호등 렌즈는 다가오는 차를 향하고, 팔은 도로 쪽으로 뻗는다', () => {
    for (const p of props) {
      if (p.kind !== 'trafficLight') continue;
      const i = p.index;
      const face = Math.sin(p.yaw) * -track.tx[i]! + Math.cos(p.yaw) * -track.tz[i]!;
      expect(face, label(p)).toBeGreaterThan(0.85);
      const arm = p.variant === 0 ? 1 : -1;
      const ax = Math.cos(p.yaw) * arm;
      const az = -Math.sin(p.yaw) * arm;
      expect(ax * -p.side * track.lx[i]! + az * -p.side * track.lz[i]!, label(p)).toBeGreaterThan(0.85);
    }
  });

  it('키 큰 소품(신호등·가로등·표지판)은 고가도로 상판 아래에 없다', () => {
    const o = CITY_OVERPASS;
    const len = Math.hypot(o.x1 - o.x0, o.z1 - o.z0);
    for (const p of props) {
      if (p.kind !== 'trafficLight' && p.kind !== 'lamp' && p.kind !== 'sign') continue;
      const along = ((p.x - o.x0) * (o.x1 - o.x0) + (p.z - o.z0) * (o.z1 - o.z0)) / len;
      const across = Math.abs((p.x - o.x0) * (o.z1 - o.z0) - (p.z - o.z0) * (o.x1 - o.x0)) / len;
      expect(along < 0 || along > len || across > o.width / 2 + 2.5, label(p)).toBe(true);
    }
  });

  it('고가도로가 없는 트랙에서도 예외 없이 배치하고, 고가 자리 아래에도 키 큰 소품이 설 수 있다', () => {
    const def = { ...CITY_CIRCUIT, scenery: { kind: 'city' as const, zoning: 'city' as const } };
    const bare = planStreetProps(track, def, planCity(track, def, 7, 1), 7, 1);
    const o = CITY_OVERPASS;
    const tallUnder = (p: PropSpot) => (p.kind === 'trafficLight' || p.kind === 'lamp' || p.kind === 'sign') && Math.abs(p.x - o.x0) < o.width / 2 + 2.5 && p.z > o.z0 && p.z < o.z1;
    expect(bare.length).toBeGreaterThan(props.length * 0.9);
    expect(bare.some(tallUnder)).toBe(true);
    expect(props.some(tallUnder)).toBe(false);
  });

  it('같은 시드면 같은 배치, 다른 시드면 다른 배치', () => {
    const again = planStreetProps(track, CITY_CIRCUIT, city, 7, 1);
    expect(again).toEqual(props);
    const other = planStreetProps(track, CITY_CIRCUIT, city, 8, 1);
    expect(other.map((p) => [p.kind, p.x.toFixed(2)])).not.toEqual(props.map((p) => [p.kind, p.x.toFixed(2)]));
  });

  it('장식 밀도가 낮으면 소품이 줄지만 길 따라 이어지는 가로등·신호등은 남는다', () => {
    const low = planStreetProps(track, CITY_CIRCUIT, city, 7, 0.55);
    expect(low.length).toBeLessThan(props.length * 0.85);
    expect(count(low, 'lamp')).toBeGreaterThanOrEqual(60);
    expect(count(low, 'trafficLight')).toBeGreaterThanOrEqual(8);
  });
});

describe('footprintOf', () => {
  it('종류·변형마다 양수 크기를 준다', () => {
    for (const k of PROP_KINDS) {
      const f = footprintOf(k, 0);
      expect(f.w).toBeGreaterThan(0.1);
      expect(f.d).toBeGreaterThan(0.1);
    }
    expect(footprintOf('bench', 0).w).toBeGreaterThan(2);
  });

  it('해안 코스: 바다 쪽 낮은 방호벽 구간에는 키 큰 소품(신호등·가로등·표지판)을 세우지 않는다(바다를 가리지 않게)', () => {
    const ct = buildTrack(COAST_CIRCUIT.layout);
    const cp = planCity(ct, COAST_CIRCUIT, 7, 1);
    const coastProps = planStreetProps(ct, COAST_CIRCUIT, cp, 7, 1);
    let tallSea = 0;
    let tallLand = 0;
    for (const p of coastProps) {
      if (p.kind !== 'trafficLight' && p.kind !== 'lamp' && p.kind !== 'sign') continue;
      const blend = (p.side > 0 ? cp.seaside.left : cp.seaside.right)[p.index]!;
      if (blend > 0) tallSea++;
      else tallLand++;
    }
    expect(tallSea).toBe(0);
    expect(tallLand).toBeGreaterThan(40);
  });
});
