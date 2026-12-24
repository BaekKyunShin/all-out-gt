import {
  BoxGeometry,
  BufferGeometry,
  CircleGeometry,
  Color,
  CylinderGeometry,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  Quaternion,
  Vector3,
  type Material,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Conditions } from '../../../data/conditions';
import { citySceneryOf, type TrackDef } from '../../../data/tracks/types';
import type { Track } from '../../../sim/track/track';
import type { QualitySettings } from '../../core/quality';
import { buildOcean } from '../../water/ocean';
import { buildSeawall, planRocks } from '../../water/seawall';
import { buildTerrainGeometry, createPavementMaterial } from '../terrain';
import { buildCityBuildings } from './cityBuildings';
import { buildFarShore, farShoreFrame } from './farShore';
import { planCity, type CityPlan, type LampSpot } from './cityPlan';
import { buildVenue, venueTitle } from './venue';
import { deckLampHeads } from './venueLayout';
import { planStreetProps } from './propsPlan';
import { buildStreetProps } from './streetProps';
import { splitScenery, type SceneryTiling } from './tiles';

/**
 * 구역 나누기(tiles.ts): 도시 전체를 덮는 장식 중 삼각형이 많은 것(지면·옥상 설비 등)만 자기 범위를 3×3 칸 이하로 나눠
 * 화면·그림자맵·반사 프로브 밖 칸은 통째로 건너뛴다. 작은 것까지 잘게 나누면 그리기 횟수(CPU)가 덜 그리는 정점보다 비싸다.
 */
export const SCENERY_TILING: SceneryTiling = { minTriangles: 50_000, divisions: 3, minSize: 500 };
import { buildStreetTrees } from './trees';

export interface Scenery {
  group: Group;
  /** 반사맵에 같이 구울 주변 실루엣(원점 기준). */
  bakeProps: Group;
  lamps: readonly LampSpot[];
  plan: CityPlan;
  applyConditions(c: Conditions): void;
  dispose(): void;
}

const m4 = new Matrix4();
const q = new Quaternion();
const v = new Vector3();
const sc = new Vector3();
const UP = new Vector3(0, 1, 0);
/** 잔잔한 바다 수면 높이(m). */
const SEA_LEVEL = -1.2;

function placed(geo: BufferGeometry, x: number, y: number, z: number, yaw: number): BufferGeometry {
  q.setFromAxisAngle(UP, yaw);
  m4.compose(v.set(x, y, z), q, sc.set(1, 1, 1));
  return geo.applyMatrix4(m4);
}

function merge(parts: BufferGeometry[]): BufferGeometry {
  const clean = parts.map((g) => {
    const n = g.index ? g.toNonIndexed() : g;
    n.deleteAttribute('uv');
    return n;
  });
  const m = mergeGeometries(clean, false);
  if (!m) throw new Error('city: 지오메트리 병합 실패');
  m.computeBoundingSphere();
  return m;
}

export function buildCityScenery(track: Track, def: TrackDef, quality: QualitySettings, seed: number): Scenery {
  const plan = planCity(track, def, seed, quality.sceneryDensity);
  const group = new Group();
  group.name = 'city';
  const materials: Material[] = [];
  const geometries: BufferGeometry[] = [];
  const add = <T extends Mesh | InstancedMesh>(m: T, cast = true, receive = true): T => {
    m.castShadow = cast;
    m.receiveShadow = receive;
    group.add(m);
    geometries.push(m.geometry);
    return m;
  };
  /** 삼각형이 많으면 구역으로 나눠 넣는다(SCENERY_TILING). 화면은 같다. */
  const addTiled = (m: Mesh | InstancedMesh, cast: boolean, receive: boolean): void => {
    for (const part of splitScenery(m, SCENERY_TILING)) add(part, cast, receive);
  };

  // 보도 소품: 신호등·보도 가로등·벤치·화분·소화전·볼라드·휴지통·표지판(배치 메시 2개 + 밤 불빛 웅덩이).
  const streetProps = buildStreetProps(planStreetProps(track, def, plan, seed, quality.sceneryDensity));
  group.add(streetProps.group);

  // 지면: 도로 높이를 따르는 격자. 도로·런오프 아래는 0.45m 더 낮춰 겹침을 피한다.
  const { minX, maxX, minZ, maxZ } = plan.bounds;
  const near = plan.near;
  const heightAt = (x: number, z: number): number => {
    // 바다 쪽 꼭짓점은 아주 깊게: 격자(12m)가 해안선을 비스듬히 가로질러 안벽 앞 물 위로 비탈(보도 무늬)이 튀어나오지 않게
    // (육지 꼭짓점에서 내려가는 비탈이 수면을 만나는 곳이 안벽에서 25cm 안으로 들어온다). 물속이라 보이지 않는다.
    if (plan.isSea(x, z)) return -200;
    const h = plan.groundAt(x, z);
    const cx = Math.floor((x - near.x0) / near.cell);
    const cz = Math.floor((z - near.z0) / near.cell);
    if (cx < 0 || cz < 0 || cx >= near.nx || cz >= near.nz) return h;
    const i = near.index[cz * near.nx + cx]!;
    if (i < 0) return h;
    const lat = (x - track.px[i]!) * track.lx[i]! + (z - track.pz[i]!) * track.lz[i]!;
    const inside = lat < track.wallLeft[i]! + 0.6 && lat > -(track.wallRight[i]! + 0.6);
    return inside ? h - 0.45 : h;
  };
  const pavement = createPavementMaterial();
  materials.push(pavement);
  addTiled(new Mesh(buildTerrainGeometry(minX - 1100, minZ - 1100, maxX + 1100, maxZ + 1100, 12, heightAt), pavement), false, true);

  // 바다(카메라를 따라다니는 일렁이는 수면) + 실사 안벽·방파석(관중석·피트 앞은 비운다)
  const avoid: [number, number, number][] = [];
  for (const st of plan.grandstands) {
    for (let i = st.index0; i <= st.index1; i += 8) {
      const k = ((i % track.count) + track.count) % track.count;
      const off = st.side * (track.halfWidth[k]! + 12);
      avoid.push([track.px[k]! + track.lx[k]! * off, track.pz[k]! + track.lz[k]! * off, 70]);
    }
  }
  if (plan.pit) avoid.push([plan.pit.x, plan.pit.z, 80]);
  const rocks = planRocks(plan.seaEdge, SEA_LEVEL, {
    seed,
    coverage: quality.level === 'low' ? 0.15 : 0.3,
    excluded: (x, z) => avoid.some(([ax, az, r]) => (x - ax) ** 2 + (z - az) ** 2 < r * r),
  });
  // 밤 수면 빛기둥: 해안 도로 가로등 + 바다 위 고가 가로등(있으면).
  const overpass = citySceneryOf(def)?.overpass;
  const seaLamps: [number, number, number][] = [
    ...plan.lamps.map((l): [number, number, number] => [l.headX, l.headY - 0.3, l.headZ]),
    ...(overpass ? deckLampHeads(overpass) : []),
  ];
  const far = farShoreFrame(plan);
  const ocean = buildOcean({
    seaEdge: plan.seaEdge,
    level: SEA_LEVEL,
    quality: quality.level,
    rocks,
    lamps: seaLamps,
    farLights: { cx: far.cx, cz: far.cz, r: far.rIn, a0: far.a0, a1: far.a1 },
  });
  group.add(ocean.mesh);
  const seawall = buildSeawall({
    seaEdge: plan.seaEdge,
    level: SEA_LEVEL,
    topAt: (x, z) => Math.max(0.2, plan.groundAt(x, z + 6) + 0.05),
    apronMaterial: pavement,
    rocks,
  });
  group.add(seawall.group);

  // 건물(가까운 것 + 먼 스카이라인) + 옥상 설비·상가 차양
  const buildings = buildCityBuildings(plan, track);
  for (const b of buildings.meshes) addTiled(b.mesh, b.cast, b.receive);
  group.add(buildings.aviation);
  // 만 건너편 낮은 땅(건너편 빌딩이 물에서 바로 솟지 않게).
  const farShore = buildFarShore(plan, SEA_LEVEL, seed);
  group.add(farShore.mesh);

  // 가로등: 기둥+팔(금속) / 머리(발광)
  const metal = new MeshStandardMaterial({ color: 0x4a4f57, roughness: 0.45, metalness: 0.7 });
  const lampHead = new MeshStandardMaterial({ color: 0x222428, emissive: new Color(1, 0.86, 0.66), emissiveIntensity: 0, roughness: 0.4 });
  materials.push(metal, lampHead);
  {
    const pole = merge([
      new CylinderGeometry(0.1, 0.16, 9, 10).translate(0, 4.5, 0),
      new BoxGeometry(0.12, 0.12, 3.3).translate(0, 8.85, 1.6),
      new CylinderGeometry(0.22, 0.26, 0.5, 10).translate(0, 0.25, 0),
    ]);
    const head = merge([new BoxGeometry(0.42, 0.14, 0.95).translate(0, 8.76, 3.15)]);
    const poles = new InstancedMesh(pole, metal, plan.lamps.length);
    const heads = new InstancedMesh(head, lampHead, plan.lamps.length);
    plan.lamps.forEach((l, i) => {
      q.setFromAxisAngle(UP, l.yaw);
      m4.compose(v.set(l.x, l.y, l.z), q, sc.set(1, 1, 1));
      poles.setMatrixAt(i, m4);
      heads.setMatrixAt(i, m4);
    });
    poles.computeBoundingSphere();
    heads.computeBoundingSphere();
    addTiled(poles, true, false);
    addTiled(heads, false, false);
  }

  // 가로수: 실사 나무(Poly Haven)를 시점별로 구운 사진 판(임포스터). 인스턴싱 한 번 + 그림자 한 번.
  if (plan.trees.length) {
    const trees = buildStreetTrees(plan.trees);
    materials.push(...trees.materials);
    addTiled(trees.mesh, true, true);
  }

  // 고가도로·관중석·출발 게이트·피트 건물: 실사 재질 구조물(venue.ts). 재질 하나로 그리기 3회 + 관중 인스턴싱 1회.
  const venue = buildVenue(track, { startS: def.startS, title: venueTitle(def), overpass: citySceneryOf(def)?.overpass }, plan, seed);
  for (const m of venue.meshes) addTiled(m, m.castShadow, m.receiveShadow);
  materials.push(...venue.materials);

  // 반사맵용 주변 실루엣(원점 둘레의 건물 고리 + 바닥)
  const bakeProps = new Group();
  const bakeWin = new MeshStandardMaterial({ color: 0x2b3038, roughness: 0.6, emissive: new Color(1, 0.82, 0.6), emissiveIntensity: 0 });
  const bakeGround = new MeshStandardMaterial({ color: 0x3a3c40, roughness: 0.95 });
  materials.push(bakeWin, bakeGround);
  {
    const boxes: BufferGeometry[] = [];
    for (let k = 0; k < 44; k++) {
      const a = (k / 44) * Math.PI * 2 + Math.sin(k * 7.1) * 0.05;
      const r = 70 + ((k * 37) % 9) * 22;
      const h = 18 + ((k * 53) % 11) * 11;
      const w = 18 + ((k * 29) % 5) * 7;
      boxes.push(placed(new BoxGeometry(w, h, w).translate(0, h / 2, 0), Math.sin(a) * r, -1, Math.cos(a) * r, a));
    }
    const ring = merge(boxes);
    const disc = new CircleGeometry(800, 32).rotateX(-Math.PI / 2);
    geometries.push(ring, disc);
    bakeProps.add(new Mesh(ring, bakeWin), new Mesh(disc, bakeGround));
  }

  return {
    group,
    bakeProps,
    lamps: plan.lamps,
    plan,
    applyConditions(c: Conditions) {
      streetProps.applyConditions(c);
      ocean.applyConditions(c);
      seawall.applyConditions(c);
      lampHead.emissiveIntensity = c.streetLights * 9;
      bakeWin.emissiveIntensity = c.windowLights * 0.16;
      bakeWin.color.set(c.time === 'night' ? 0x15181d : 0x4a5160);
    },
    dispose() {
      streetProps.dispose();
      ocean.dispose();
      seawall.dispose();
      farShore.dispose();
      for (const g of geometries) g.dispose();
      for (const m of materials) m.dispose();
      venue.dispose();
      buildings.dispose();
    },
  };
}
