import { describe, expect, it } from 'vitest';
import { CITY_CIRCUIT, CITY_OVERPASS } from '../../../data/tracks/city';
import { COAST_CIRCUIT } from '../../../data/tracks/coast';
import { buildTrack } from '../../../sim/track/track';
import { SEAWALL, planRocks } from '../../water/seawall';
import { shoreField } from '../../water/shoreField';
import { SEASIDE_KERB, SEASIDE_PROMENADE } from '../seaside';
import { BUILDING_STYLE, planCity } from './cityPlan';
import { Footprints, TrackField } from './placement';

const track = buildTrack(CITY_CIRCUIT.layout);
const field = new TrackField(track);
const plan = planCity(track, CITY_CIRCUIT, 7, 1);

function corners(b: { x: number; z: number; yaw: number; w: number; d: number }): [number, number][] {
  const fx = Math.sin(b.yaw);
  const fz = Math.cos(b.yaw);
  const lx = Math.cos(b.yaw);
  const lz = -Math.sin(b.yaw);
  return [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ].map(([u, v]) => [b.x + lx * u! * (b.w / 2) + fx * v! * (b.d / 2), b.z + lz * u! * (b.w / 2) + fz * v! * (b.d / 2)]);
}

describe('planCity', () => {
  it('건물이 충분히 많다(도시처럼 보이게)', () => {
    expect(plan.buildings.length).toBeGreaterThan(150);
    expect(plan.skyline.length).toBeGreaterThan(80);
  });

  it('어떤 건물도 도로·런오프·벽(+2m) 위에 놓이지 않는다', () => {
    for (const b of plan.buildings) expect(field.rectClear(b.x, b.z, b.yaw, b.w, b.d, 2), `building at ${b.x.toFixed(0)},${b.z.toFixed(0)}`).toBe(true);
  });

  it('건물은 바다 위에 없다', () => {
    for (const b of plan.buildings) for (const [x, z] of corners(b)) expect(plan.isSea(x, z)).toBe(false);
  });

  it('고가도로 교각은 도로 위에 없고, 건물은 고가 아래를 피한다', () => {
    expect(plan.piers.length).toBeGreaterThan(20);
    for (const p of plan.piers) expect(field.rectClear(p.x, p.z, p.yaw, 7, 3, 1.5)).toBe(true);
    for (const b of plan.buildings) {
      for (const [x] of corners(b)) expect(Math.abs(x - CITY_OVERPASS.x0) > CITY_OVERPASS.width / 2 + 2 || b.h < 6).toBe(true);
    }
  });

  it('도심 코스는 배경 설정에 고가도로를 갖고, 바다 쪽 방호벽을 낮추지 않는다', () => {
    expect(CITY_CIRCUIT.scenery).toEqual({ kind: 'city', zoning: 'city', overpass: CITY_OVERPASS });
    expect(Math.max(...plan.seaside.left, ...plan.seaside.right)).toBe(0);
  });

  it('고가도로가 없는 트랙: 교각 0개, 고가 자리 아래에도 가로등이 선다', () => {
    const bare = planCity(track, { ...CITY_CIRCUIT, scenery: { kind: 'city', zoning: 'city' } }, 7, 1);
    expect(bare.piers).toHaveLength(0);
    expect(bare.lamps.length).toBeGreaterThan(plan.lamps.length);
    const under = (l: { x: number }) => Math.abs(l.x - CITY_OVERPASS.x0) < CITY_OVERPASS.width / 2 + 3;
    expect(bare.lamps.some(under)).toBe(true);
    expect(plan.lamps.some(under)).toBe(false);
  });

  it('가로등은 벽 바깥에 서고 머리는 도로 쪽을 향한다', () => {
    expect(plan.lamps.length).toBeGreaterThan(60);
    for (const l of plan.lamps) {
      const lat = l.side * (track.lx[l.index]! * (l.x - track.px[l.index]!) + track.lz[l.index]! * (l.z - track.pz[l.index]!));
      const wall = l.side > 0 ? track.wallLeft[l.index]! : track.wallRight[l.index]!;
      expect(lat).toBeGreaterThan(wall);
      const headLat = l.side * (track.lx[l.index]! * (l.headX - track.px[l.index]!) + track.lz[l.index]! * (l.headZ - track.pz[l.index]!));
      expect(headLat).toBeLessThan(lat);
    }
  });

  it('같은 시드면 같은 도시, 다른 시드면 다른 도시', () => {
    const again = planCity(track, CITY_CIRCUIT, 7, 1);
    expect(again.buildings.map((b) => b.h)).toEqual(plan.buildings.map((b) => b.h));
    const other = planCity(track, CITY_CIRCUIT, 8, 1);
    expect(other.buildings.map((b) => b.h)).not.toEqual(plan.buildings.map((b) => b.h));
  });

  it('출발선 근처에 관중석이 있다', () => {
    expect(plan.grandstands.length).toBeGreaterThan(0);
  });

  it('피트 건물은 메인 직선 왼쪽에 서고 도로·런오프·벽(+2m)에 걸리지 않는다', () => {
    const p = plan.pit!;
    expect(p).toBeDefined();
    expect(p.style).toBe(BUILDING_STYLE.pit);
    expect(field.rectClear(p.x, p.z, p.yaw, p.w, p.d, 2)).toBe(true);
    const si = Math.round(CITY_CIRCUIT.startS / track.spacing);
    const lat = (p.x - track.px[si]!) * track.lx[si]! + (p.z - track.pz[si]!) * track.lz[si]!;
    expect(lat).toBeGreaterThan(track.wallLeft[si]!);
    expect(p.d).toBeGreaterThan(150);
  });

  it('피트 건물 부지에는 다른 건물·나무가 없다', () => {
    const p = plan.pit!;
    const site = new Footprints();
    site.tryAdd(p.x, p.z, p.yaw, p.w, p.d);
    for (const b of plan.buildings) expect(site.overlaps(b.x, b.z, b.yaw, b.w, b.d), `building at ${b.x.toFixed(0)},${b.z.toFixed(0)}`).toBe(false);
    for (const t of plan.trees) expect(site.overlaps(t.x, t.z, 0, 1, 1)).toBe(false);
  });

  it('도심 배치가 같은 시드에서 바뀌지 않는다(배경 설정 일반화 회귀 고정)', () => {
    const r = (v: number) => Math.round(v * 10) / 10;
    const counts = (p: typeof plan) => ({
      buildings: p.buildings.length,
      skyline: p.skyline.length,
      lamps: p.lamps.length,
      trees: p.trees.length,
      piers: p.piers.length,
    });
    expect({
      ...counts(plan),
      pit: plan.pit && [r(plan.pit.x), r(plan.pit.z), r(plan.pit.d)],
      grandstands: plan.grandstands,
      first: plan.buildings.slice(0, 20).map((b) => [r(b.x), r(b.z), r(b.h), b.style].join(' ')),
      // 전체 지문: 하나라도 옮겨지면 바뀐다.
      digest: [
        plan.buildings.reduce((a, b) => a + b.x + 3 * b.z + 7 * b.h + 11 * b.style + 13 * b.yaw, 0),
        plan.skyline.reduce((a, b) => a + b.x + 3 * b.z + 7 * b.h, 0),
        plan.lamps.reduce((a, l) => a + l.x + 3 * l.z + 7 * l.headY, 0),
        plan.trees.reduce((a, t) => a + t.x + 3 * t.z + 7 * t.scale, 0),
        plan.piers.reduce((a, q) => a + q.x + 3 * q.z + 7 * q.h, 0),
      ].map((v) => Math.round(v)),
    }).toMatchInlineSnapshot(`
      {
        "buildings": 512,
        "digest": [
          748011,
          -8207,
          59173,
          114782,
          43047,
        ],
        "first": [
          "34.1 -316.7 12.6 3",
          "33.7 -257.1 22.3 2",
          "35.4 -220.1 31.6 2",
          "39.5 70.9 34.7 2",
          "33.4 111.9 54.6 1",
          "39 141.9 28.5 2",
          "36.8 176.9 37.8 2",
          "36.1 217.9 43.5 0",
          "40.3 258.9 83.4 1",
          "36.5 298.9 59.1 0",
          "35.7 326.9 39.6 0",
          "37 358.9 65.4 1",
          "36 393 82.5 0",
          "40.6 427 82.5 0",
          "88 431.7 72.6 1",
          "128 430.5 74.7 0",
          "161.9 436 83.4 1",
          "195.3 437.5 69 1",
          "241.6 459.2 58.2 1",
          "295.9 464.8 90.3 0",
        ],
        "grandstands": [
          {
            "index0": 180,
            "index1": 400,
            "side": -1,
          },
        ],
        "lamps": 89,
        "piers": 51,
        "pit": [
          30.3,
          -78.1,
          180,
        ],
        "skyline": 293,
        "trees": 187,
      }
    `);
    expect(counts(planCity(track, CITY_CIRCUIT, 7, 0.55))).toMatchInlineSnapshot(`
      {
        "buildings": 378,
        "lamps": 89,
        "piers": 51,
        "skyline": 181,
        "trees": 129,
      }
    `);
    expect(counts(planCity(track, CITY_CIRCUIT, 7, 0.8))).toMatchInlineSnapshot(`
      {
        "buildings": 475,
        "lamps": 89,
        "piers": 51,
        "skyline": 243,
        "trees": 135,
      }
    `);
  });

  it('앞줄 건물이 도로를 따라 촘촘히 늘어선다(벽 바깥 14m 지점의 40% 이상이 건물)', () => {
    // 앞줄은 벽에서 6~10m 물러나 16m 이상 깊으므로, 앞줄 건물이 있는 곳이면 벽 바깥 14m 지점이 건물 안이다.
    const inside = (b: { x: number; z: number; yaw: number; w: number; d: number }, x: number, z: number): boolean => {
      const dx = x - b.x;
      const dz = z - b.z;
      const u = dx * Math.cos(b.yaw) - dz * Math.sin(b.yaw);
      const v = dx * Math.sin(b.yaw) + dz * Math.cos(b.yaw);
      return Math.abs(u) <= b.w / 2 && Math.abs(v) <= b.d / 2;
    };
    let land = 0;
    let covered = 0;
    for (let i = 0; i < track.px.length; i += 5) {
      for (const side of [1, -1]) {
        const wall = side > 0 ? track.wallLeft[i]! : track.wallRight[i]!;
        const x = track.px[i]! + track.lx[i]! * side * (wall + 14);
        const z = track.pz[i]! + track.lz[i]! * side * (wall + 14);
        if (plan.isSea(x, z)) continue;
        land++;
        if (plan.buildings.some((b) => inside(b, x, z))) covered++;
      }
    }
    expect(covered / land).toBeGreaterThan(0.4);
  });
});

describe('planCity — 해안 코스(바다와의 거리로 구역 판정)', () => {
  const ct = buildTrack(COAST_CIRCUIT.layout);
  const cf = new TrackField(ct);
  const cp = planCity(ct, COAST_CIRCUIT, 7, 1);
  const shore = (b: { x: number; z: number }) => b.z - cp.seaLimit(b.x);
  const seafront = cp.buildings.filter((b) => shore(b) < 160);
  const inland = cp.buildings.filter((b) => shore(b) >= 450);
  const mean = (list: readonly { h: number }[]) => list.reduce((a, b) => a + b.h, 0) / list.length;

  it('건물이 충분히 많고, 바닷가·안쪽 모두에 선다', () => {
    expect(cp.buildings.length).toBeGreaterThan(150);
    expect(seafront.length).toBeGreaterThan(20);
    expect(inland.length).toBeGreaterThan(20);
  });

  it('해안선은 바다 경계와 맞는다(경계 바로 남쪽은 바다, 북쪽은 땅)', () => {
    for (const x of [-300, 0, 400, 900, 1400]) {
      expect(cp.isSea(x, cp.seaLimit(x) - 1)).toBe(true);
      expect(cp.isSea(x, cp.seaLimit(x) + 1)).toBe(false);
    }
  });

  it('바닷가 160m 안은 리조트·주거(창고 없음)이고 안쪽보다 낮다', () => {
    expect(seafront.filter((b) => b.style === BUILDING_STYLE.warehouse)).toHaveLength(0);
    expect(new Set(seafront.map((b) => b.style))).toEqual(new Set([BUILDING_STYLE.glass, BUILDING_STYLE.residential, BUILDING_STYLE.office]));
    for (const b of seafront) expect(b.h).toBeLessThan(62);
    expect(mean(seafront)).toBeLessThan(mean(inland));
  });

  it('어떤 건물도 도로·런오프·벽(+2m) 위나 바다 위에 놓이지 않는다', () => {
    for (const b of cp.buildings) {
      expect(cf.rectClear(b.x, b.z, b.yaw, b.w, b.d, 2), `building at ${b.x.toFixed(0)},${b.z.toFixed(0)}`).toBe(true);
      for (const [x, z] of corners(b)) expect(cp.isSea(x, z)).toBe(false);
    }
  });

  it('고가도로가 없다', () => {
    expect(cp.piers).toHaveLength(0);
  });

  it('해안 도로: 트랙의 30% 이상에서 바다 쪽 벽 바깥 40m가 바다다', () => {
    let coastal = 0;
    for (let i = 0; i < ct.count; i++) {
      const side = ct.lz[i]! < 0 ? 1 : -1; // 남쪽(바다 쪽)을 보는 옆
      const wall = side > 0 ? ct.wallLeft[i]! : ct.wallRight[i]!;
      if (cp.isSea(ct.px[i]! + ct.lx[i]! * side * (wall + 40), ct.pz[i]! + ct.lz[i]! * side * (wall + 40))) coastal++;
    }
    expect(coastal / ct.count).toBeGreaterThan(0.3);
  });

  it('바다 쪽 낮은 방호벽 구간: 트랙의 30% 이상, 한 점에서는 한쪽만, 관중석·출발 직선에는 없다', () => {
    const { left, right } = cp.seaside;
    let low = 0;
    for (let i = 0; i < ct.count; i++) {
      if (Math.max(left[i]!, right[i]!) >= 0.5) low++;
      expect(Math.min(left[i]!, right[i]!)).toBe(0);
    }
    expect(low / ct.count).toBeGreaterThan(0.3);
    const st = cp.grandstands[0]!;
    for (let i = st.index0; i !== st.index1; i = (i + 1) % ct.count) expect(left[i]! + right[i]!).toBe(0);
  });

  it('바다 쪽 낮은 방호벽 구간의 산책로 나무는 60m 넘게 띄우고, 좁아진 산책로 가운데쯤(방호벽에서 4m 넘게, 물가에서 2.5m 넘게)에 선다', () => {
    const seaTrees: { s: number; behind: number }[] = [];
    for (const t of cp.trees) {
      const i = cf.nearest(t.x, t.z);
      const lat = (t.x - ct.px[i]!) * ct.lx[i]! + (t.z - ct.pz[i]!) * ct.lz[i]!;
      const side = lat > 0 ? 1 : -1;
      if ((side > 0 ? cp.seaside.left : cp.seaside.right)[i]! <= 0) continue;
      seaTrees.push({ s: i * ct.spacing, behind: Math.abs(lat) - (side > 0 ? ct.wallLeft[i]! : ct.wallRight[i]!) });
    }
    seaTrees.sort((a, b) => a.s - b.s);
    for (let k = 1; k < seaTrees.length; k++) expect(seaTrees[k]!.s - seaTrees[k - 1]!.s).toBeGreaterThan(60);
    for (const t of seaTrees) expect(t.behind).toBeGreaterThan(4);
    for (const t of cp.trees) {
      // 수관(반지름 약 2.5m)이 물 위로 나가지 않게.
      for (const [dx, dz] of [[2.5, 0], [-2.5, 0], [0, 2.5], [0, -2.5]] as const) expect(cp.isSea(t.x + dx, t.z + dz)).toBe(false);
    }
    // 도시 쪽은 그대로 가로수 줄이 있다.
    expect(cp.trees.length - seaTrees.length).toBeGreaterThan(60);
  });

  it('바다 쪽 방호벽 너머 산책로는 노면보다 낮고(SEASIDE_PROMENADE), 노면·도시 쪽 땅은 노면 높이를 따라간다', () => {
    let checked = 0;
    for (let i = 0; i < ct.count; i += 25) {
      if (cp.seaside.right[i]! < 1) continue;
      const x = ct.px[i]!;
      const shore = cp.seaLimit(x) + 3;
      if (ct.py[cf.nearest(x, shore)]! < 2) continue;
      expect(cp.groundAt(x, shore)).toBeCloseTo(SEASIDE_PROMENADE, 1);
      expect(cp.groundAt(x, cp.seaLimit(x) - 3)).toBeLessThan(-1.2);
      // 도시 쪽(도로 왼쪽 절반·왼쪽 벽 바깥 5m)은 노면 높이(지면 격자 10m 칸의 가장 가까운 샘플이라 몇 cm 차이는 난다).
      for (const off of [3, ct.wallLeft[i]! + 5]) {
        expect(Math.abs(cp.groundAt(ct.px[i]! + ct.lx[i]! * off, ct.pz[i]! + ct.lz[i]! * off) - (ct.py[i]! - 0.06))).toBeLessThan(0.2);
      }
      // 도로 바다 쪽 절반 아래도 산책로 높이: 방호벽에 걸친 지면 칸이 비탈(둔덕)이 되지 않게(도로 밑이라 보이지 않는다).
      const under = -3;
      expect(cp.groundAt(ct.px[i]! + ct.lx[i]! * under, ct.pz[i]! + ct.lz[i]! * under)).toBeCloseTo(SEASIDE_PROMENADE, 1);
      checked++;
    }
    expect(checked).toBeGreaterThan(20);
  });

  it('바다 쪽 구간의 가로등은 방호벽 받침 위에 선다(낮춘 산책로 위에 떠 있지 않게)', () => {
    let onKerb = 0;
    for (const l of cp.lamps) {
      const blend = (l.side > 0 ? cp.seaside.left : cp.seaside.right)[l.index]!;
      if (blend <= 0) continue;
      const lat = Math.abs((l.x - ct.px[l.index]!) * ct.lx[l.index]! + (l.z - ct.pz[l.index]!) * ct.lz[l.index]!);
      const wall = l.side > 0 ? ct.wallLeft[l.index]! : ct.wallRight[l.index]!;
      expect(lat).toBeGreaterThan(wall);
      expect(lat).toBeLessThan(wall + 0.35);
      onKerb++;
    }
    expect(onKerb).toBeGreaterThan(10);
  });

  /**
   * 해안 구간(바다 쪽 = 오른쪽, 방호벽 구간 한가운데) 트랙 점마다 추적 카메라(도로 가운데, 노면 위 1.7m)에서 본 바다:
   * 해안선까지 거리, 수평선 아래 바다 띠(받침 윗선·갓돌 윗선 중 낮은 쪽), 가장 가까이 보이는 물(그 선을 스친 시선이 수면에 닿는 곳).
   */
  const seaView = (): { shore: number; band: number; nearest: number }[] => {
    const out: { shore: number; band: number; nearest: number }[] = [];
    for (let i = 0; i < ct.count; i += 10) {
      // 런오프를 줄인 해안 스위퍼(바다 쪽 런오프 3.1m 이하)만: 코너 0·구간 끝 전환부(9m → 2.8m)는 제외.
      if (cp.seaside.right[i]! < 1 || ct.wallRight[i]! - ct.halfWidth[i]! > 3.1) continue;
      const rx = -ct.lx[i]!;
      const rz = -ct.lz[i]!;
      let d = ct.wallRight[i]!;
      while (d < 200 && !cp.isSea(ct.px[i]! + rx * d, ct.pz[i]! + rz * d)) d += 0.25;
      if (d >= 200) continue;
      const eye = ct.py[i]! + 1.7;
      const kerb = { d: ct.wallRight[i]!, y: ct.py[i]! + SEASIDE_KERB };
      const coping = { d, y: cp.groundAt(ct.px[i]! + rx * (d - 2), ct.pz[i]! + rz * (d - 2)) + 0.05 + SEAWALL.capRise };
      const slope = Math.min((eye - kerb.y) / kerb.d, (eye - coping.y) / coping.d);
      out.push({ shore: d, band: (Math.atan(slope) * 180) / Math.PI, nearest: (eye - -1.2) / slope });
    }
    return out;
  };

  it('해안선이 도로 쪽으로 당겨져 있다: 해안 스위퍼 바다 쪽 해안선이 도로 가운데에서 14~25m(방호벽과 안벽 사이 산책로 약 3~14m)', () => {
    const v = seaView();
    expect(v.length).toBeGreaterThan(80);
    for (const p of v) {
      expect(p.shore).toBeGreaterThanOrEqual(14);
      expect(p.shore).toBeLessThanOrEqual(25);
    }
  });

  it('추적 카메라에서 해안 스위퍼 내내 수평선 아래 바다 띠 8° 이상, 가장 가까이 보이는 물은 도로 가운데에서 39m 안', () => {
    for (const p of seaView()) {
      expect(p.band).toBeGreaterThanOrEqual(8);
      expect(p.nearest).toBeLessThanOrEqual(39.5);
    }
  });

  it('런오프: 바다 쪽 방호벽 구간 밖은 8m 이상, 그 구간만 2.2m 이상(줄인 런오프가 구간 밖으로 새지 않는다)', () => {
    for (let i = 0; i < ct.count; i++) {
      for (const side of [1, -1] as const) {
        const runoff = (side > 0 ? ct.wallLeft[i]! : ct.wallRight[i]!) - ct.halfWidth[i]!;
        const blend = (side > 0 ? cp.seaside.left : cp.seaside.right)[i]!;
        expect(runoff, `s ${Math.round(i * ct.spacing)} side ${side}`).toBeGreaterThanOrEqual(blend > 0 ? 2.2 : 8);
      }
    }
  });

  it('출발 전 첫 항공 컷: 만 위(바다) 수면 위 6~12m에서 해안 도로를 비춘다. 도심 코스는 항공 컷이 없다', () => {
    const air = COAST_CIRCUIT.introAerial!;
    expect(air).toBeDefined();
    for (const p of [air.from, air.to]) {
      expect(cp.isSea(p[0], p[2])).toBe(true);
      expect(p[1] - -1.2).toBeGreaterThanOrEqual(6);
      expect(p[1] - -1.2).toBeLessThanOrEqual(12);
    }
    for (const p of [air.lookFrom, air.lookTo]) expect(cf.distance(p[0], p[2])).toBeLessThan(80);
    expect(CITY_CIRCUIT.introAerial).toBeUndefined();
  });

  it('바다 수면의 해안 거리장·방파석·안벽이 당겨진 해안선을 그대로 따른다(육지에 물·바위가 없고, 물과 안벽 사이 틈이 없다)', () => {
    const field = shoreField(cp.seaEdge);
    let worst = 0;
    for (let x = cp.bounds.minX - 200; x <= cp.bounds.maxX + 200; x += 1.7) worst = Math.max(worst, Math.abs(field.zAt(x) - cp.seaLimit(x)));
    // 수면 셰이더의 해안선(10m 표본 선형)과 땅의 해안선(5m 열)이 0.5m 안에서 맞는다(갓돌 돌출 0.06m보다 큰 틈·겹침은 안벽 단면이 덮는다).
    expect(worst).toBeLessThan(0.5);
    const rocks = planRocks(cp.seaEdge, -1.2, { seed: 7, coverage: 0.3 });
    expect(rocks.length).toBeGreaterThan(50);
    for (const r of rocks) expect(cp.isSea(r.x, r.z), `rock at ${r.x.toFixed(1)},${r.z.toFixed(1)}`).toBe(true);
    // 안벽 갓돌·보도 높이(안벽 단면 top = groundAt(x, z + 6) + 0.05)는 해안 구간에서 낮춘 산책로 높이.
    let checked = 0;
    for (let i = 0; i < ct.count; i += 25) {
      if (cp.seaside.right[i]! < 1) continue;
      const x = ct.px[i]!;
      // groundAt은 노면 높이에서 0.06m 내린 땅(도로 띠와 겹침 방지)을 기준으로 산책로까지 낮춘 값이다.
      expect(Math.abs(cp.groundAt(x, cp.seaLimit(x) + 6) - SEASIDE_PROMENADE)).toBeLessThan(0.1);
      checked++;
    }
    expect(checked).toBeGreaterThan(20);
  });

  it('관중석과 피트 건물은 바다에 걸리지 않는다', () => {
    const st = cp.grandstands[0]!;
    for (let i = st.index0; i !== st.index1; i = (i + 5) % ct.count) {
      const wall = st.side > 0 ? ct.wallLeft[i]! : ct.wallRight[i]!;
      const off = st.side * (wall + 40);
      expect(cp.isSea(ct.px[i]! + ct.lx[i]! * off, ct.pz[i]! + ct.lz[i]! * off)).toBe(false);
    }
    expect(cp.pit).toBeDefined();
    for (const [x, z] of corners(cp.pit!)) expect(cp.isSea(x, z)).toBe(false);
  });
});
