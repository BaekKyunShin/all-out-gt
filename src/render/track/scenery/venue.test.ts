import { Matrix4, Vector3, type InstancedMesh, type Mesh } from 'three';
import { describe, expect, it } from 'vitest';
import { CITY_CIRCUIT, CITY_OVERPASS } from '../../../data/tracks/city';
import { COAST_CIRCUIT } from '../../../data/tracks/coast';
import { buildTrack } from '../../../sim/track/track';
import { planCity } from './cityPlan';
import { TrackField } from './placement';
import { buildVenue, venueTitle } from './venue';
import { sideStrip, standDepth } from './venueLayout';

const track = buildTrack(CITY_CIRCUIT.layout);
const field = new TrackField(track);
const plan = planCity(track, CITY_CIRCUIT, 7, 1);
const venue = buildVenue(track, { startS: CITY_CIRCUIT.startS, title: venueTitle(CITY_CIRCUIT), overpass: CITY_OVERPASS }, plan, 7);
const byName = (n: string) => venue.meshes.find((m) => m.name === n)!;
const tris = (m: Mesh | InstancedMesh) => (m.geometry.index ? m.geometry.index.count : m.geometry.getAttribute('position').count) / 3;

describe('buildVenue', () => {
  it('메시 5개: 구조물 2(그림자 드리움) + 디테일 1 + 관중 1 + 깃발 1(그림자 받기만)', () => {
    expect(venue.meshes.map((m) => m.name).sort()).toEqual(['venue:crowd', 'venue:detail', 'venue:flags', 'venue:overpass', 'venue:start']);
    expect(byName('venue:start').castShadow).toBe(true);
    expect(byName('venue:overpass').castShadow).toBe(true);
    expect(byName('venue:detail').castShadow).toBe(false);
    expect(byName('venue:crowd').castShadow).toBe(false);
    expect(byName('venue:flags').castShadow).toBe(false);
    for (const m of venue.meshes) expect(m.receiveShadow).toBe(true);
  });

  it('대형 화면의 대회 이름은 그 서킷 이름이다', () => {
    expect(venueTitle(CITY_CIRCUIT)).toBe('NEO CITY GRAND PRIX');
    expect(venueTitle(COAST_CIRCUIT)).toBe('CRESCENT BAY GRAND PRIX');
  });

  it('홀로 선 피트는(openEnds) 양 끝 벽에도 창과 간판이 있고, 도시는 그대로다', () => {
    const pit = plan.pit!;
    const near = (openEnds: boolean): number[] => {
      const v = buildVenue(track, { startS: CITY_CIRCUIT.startS, title: 'X', openEnds }, plan, 7);
      const p = v.meshes.find((m) => m.name === 'venue:detail')!.geometry.getAttribute('position');
      const ends = [0, 0];
      for (let i = 0; i < p.count; i++) {
        const [dx, dz] = [p.getX(i) - pit.x, p.getZ(i) - pit.z];
        const along = dx * Math.sin(pit.yaw) + dz * Math.cos(pit.yaw);
        const across = dx * Math.cos(pit.yaw) - dz * Math.sin(pit.yaw);
        const out = Math.abs(along) - pit.d / 2;
        if (out > 0.01 && out < 0.1 && Math.abs(across) < pit.w / 2 - 1.4) ends[along > 0 ? 1 : 0]!++;
      }
      return ends;
    };
    expect(near(false)).toEqual([0, 0]);
    for (const n of near(true)) expect(n).toBeGreaterThan(8);
  });

  it('가까이 보는 피트(closeUp)는 열린 차고의 안벽이 기둥 옆면과 겹치지 않고(깜빡인다), 셔터 밑이 비지 않는다. 다른 서킷은 그대로다', () => {
    const pit = plan.pit!;
    type Panel = { at: number; y: [number, number]; z: [number, number] };
    /** 피트의 x(진행 방향)를 보는 세로 면들: 정면(z = 0)에서 1m 안쪽까지 온 것만. */
    const panels = (m: Mesh): Panel[] => {
      const p = m.geometry.getAttribute('position');
      const ix = m.geometry.index;
      const out: Panel[] = [];
      for (let t = 0; t < (ix ? ix.count : p.count); t += 3) {
        const v = [0, 1, 2].map((k) => {
          const i = ix ? ix.getX(t + k) : t + k;
          const [dx, dz] = [p.getX(i) - pit.x, p.getZ(i) - pit.z];
          return [dx * Math.sin(pit.yaw) + dz * Math.cos(pit.yaw), p.getY(i), dx * Math.cos(pit.yaw) - dz * Math.sin(pit.yaw) + pit.w / 2] as const;
        });
        const span = (c: 0 | 1 | 2): [number, number] => [Math.min(...v.map((q) => q[c])), Math.max(...v.map((q) => q[c]))];
        const [x, y, z] = [span(0), span(1), span(2)];
        if (x[1] - x[0] < 0.002 && Math.abs(x[0]) < pit.d / 2 - 1 && z[0] > -0.3 && z[0] < 1 && y[1] < pit.y + 5.2) out.push({ at: x[0], y, z });
      }
      return out;
    };
    const cross = (a: [number, number], b: [number, number]): number => Math.min(a[1], b[1]) - Math.max(a[0], b[0]);
    const build = (closeUp: boolean) => {
      const v = buildVenue(track, { startS: CITY_CIRCUIT.startS, title: 'X', closeUp }, plan, 7);
      const [S, D] = ['venue:start', 'venue:detail'].map((n) => v.meshes.find((m) => m.name === n) as Mesh);
      const walls = panels(D!);
      const pillars = panels(S!);
      return walls.filter((a) => pillars.some((b) => Math.abs(a.at - b.at) < 0.005 && cross(a.y, b.y) > 0.05 && cross(a.z, b.z) > 0.05)).length;
    };
    expect(build(false)).toBeGreaterThan(0);
    expect(build(true)).toBe(0);
    const plain = buildVenue(track, { startS: CITY_CIRCUIT.startS, title: venueTitle(CITY_CIRCUIT), overpass: CITY_OVERPASS, closeUp: false }, plan, 7);
    for (const n of ['venue:start', 'venue:detail']) expect(plain.meshes.find((m) => m.name === n)!.geometry.getAttribute('position').array).toEqual(byName(n).geometry.getAttribute('position').array);
  });

  it('고가도로가 없는 트랙에는 고가 메시가 없다', () => {
    const def = { ...CITY_CIRCUIT, scenery: { kind: 'city' as const, zoning: 'city' as const } };
    const bare = buildVenue(track, { startS: def.startS, title: venueTitle(def) }, planCity(track, def, 7, 1), 7);
    expect(bare.meshes.map((m) => m.name).sort()).toEqual(['venue:crowd', 'venue:detail', 'venue:flags', 'venue:start']);
  });

  it('삼각형 예산: 본 패스 + 그림자 패스 합이 14만 개 이하', () => {
    const inst = (n: string) => tris(byName(n)) * (byName(n) as InstancedMesh).count;
    const total = tris(byName('venue:start')) * 2 + tris(byName('venue:overpass')) * 2 + tris(byName('venue:detail')) + inst('venue:crowd') + inst('venue:flags');
    expect(total).toBeLessThan(140_000);
    expect((byName('venue:crowd') as InstancedMesh).count).toBeGreaterThan(1500);
  });

  it('정점 좌표에 NaN이 없다', () => {
    for (const m of venue.meshes) {
      const p = m.geometry.getAttribute('position');
      for (let i = 0; i < p.count; i++) expect(Number.isFinite(p.getX(i) + p.getY(i) + p.getZ(i))).toBe(true);
    }
  });

  it('도로·런오프·벽 위에는 높은 곳(빔·고가 상판)만 있다: 노면 + 6m(고가는 기존 밑면 deckY − 1.6) 아래로 들어오지 않는다', () => {
    const floorOver = (y: number) => Math.min(y + 6, CITY_OVERPASS.deckY - 1.6 - 0.01);
    for (const name of ['venue:start', 'venue:overpass', 'venue:detail']) {
      const p = byName(name).geometry.getAttribute('position');
      let bad = 0;
      for (let i = 0; i < p.count; i++) {
        const x = p.getX(i);
        const z = p.getZ(i);
        if (field.clear(x, z, 0.3)) continue;
        const k = field.nearest(x, z);
        if (p.getY(i) < floorOver(track.py[k]!)) bad++;
      }
      expect(bad, name).toBe(0);
    }
  });

  it('관중은 관중석 부지 안(벽 바깥 ~ 뒷벽)에 앉는다', () => {
    const crowd = byName('venue:crowd') as InstancedMesh;
    const st = plan.grandstands[0]!;
    const f = sideStrip(track, st.index0, st.index1, st.side);
    const m = new Matrix4();
    const p = new Vector3();
    for (let i = 0; i < crowd.count; i++) {
      crowd.getMatrixAt(i, m);
      p.setFromMatrixPosition(m);
      const x = (p.x - f.ox) * f.ux + (p.z - f.oz) * f.uz;
      const z = (p.x - f.ox) * f.vx + (p.z - f.oz) * f.vz;
      expect(x).toBeGreaterThan(0);
      expect(x).toBeLessThan(f.length);
      expect(z).toBeGreaterThan(2);
      expect(z).toBeLessThan(standDepth());
      expect(field.clear(p.x, p.z, 1)).toBe(true);
    }
  });
});
