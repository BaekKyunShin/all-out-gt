import { BufferAttribute, Group, Mesh, type BufferGeometry, type MeshStandardMaterial, type WebGLRenderer } from 'three';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import type { Conditions } from '../../../../data/conditions';
import type { TrackDef } from '../../../../data/tracks/types';
import type { Track } from '../../../../sim/track/track';
import { inflate } from '../../../core/packed';
import type { QualitySettings } from '../../../core/quality';
import { sunDirection } from '../../../env/environment';
import { PROBE_LAYER } from '../../../env/reflectionProbe';
import { buildRunoffGeometry } from '../../roadMesh';
import { buildFloodlights, floodlit } from '../land/floodlights';
import { hillShade } from '../land/hillShade';
import { LateLoads } from '../land/loading';
import { unpackMesh } from '../land/meshCodec';
import type { LandScenery } from '../land/scenery';
import { spareMeshes } from '../land/spareLand';
import { createVeil, veiled, veilOf } from '../land/veil';
import { buildVenue, venueTitle } from '../venue';
import { Cliffs, soilGeometries, sunken, wallGeometries } from './cliffs';
import { loadDetail, type DetailUniforms } from './detail';
import { CanyonLight } from './light';
import { CANYON_META, canyonUrl, type CanyonMesh, type MeshLevel } from './meta';
import { unpackHeights } from './shade';
import { canyonSite } from './site';
import { Soil } from './soil';

/** 구운 땅을 받지 못했을 때의 흙 색. */
const SPARE_SOIL = 0xa8694a;

interface Fetched {
  bytes: Uint8Array;
  index: Uint32Array;
}

async function fetchMesh(name: string, m: CanyonMesh, signal: AbortSignal): Promise<Fetched> {
  const res = await fetch(canyonUrl(`${name}.bin`), { signal });
  if (!res.ok) throw new Error(`${name}.bin: ${res.status}`);
  const [raw] = await Promise.all([inflate(res.body!), MeshoptDecoder.ready]);
  return unpackMesh(raw, m, CANYON_META.wall.side, MeshoptDecoder.decodeIndexBuffer);
}

/** 구운 자리 눈금(u16)을 세계 좌표로 놓는다. */
function placed(g: BufferGeometry, material: MeshStandardMaterial, m: Pick<CanyonMesh, 'origin' | 'scale'>): Mesh {
  const mesh = new Mesh(g, material);
  mesh.position.fromArray(m.origin as number[]);
  mesh.scale.fromArray(m.scale as number[]);
  mesh.updateMatrixWorld();
  mesh.matrixAutoUpdate = false;
  return mesh;
}

/** 붉은 협곡 배경: 레이저 점에서 세운 절벽과 땅. 자료는 늦게 오므로 붙을 때까지 ready를 기다린다. */
export function buildCanyonScenery(track: Track, def: Pick<TrackDef, 'name' | 'startS'>, renderer: WebGLRenderer, quality: Pick<QualitySettings, 'level' | 'sceneryDensity'>, seed: number, patience?: number): LandScenery {
  const level: MeshLevel = quality.level === 'low' ? 'lite' : 'full';
  const group = new Group();
  group.name = 'canyon';
  const bakeProps = new Group();
  // 반사맵 굽기가 재질을 도시 평균으로 바꾸지 않고 이 땅을 그대로 쓴다. 굽는 눈은 출발선 위.
  bakeProps.userData['keep'] = true;
  bakeProps.userData['eye'] = [track.px[0]!, track.py[0]! + 2, track.pz[0]!];
  const veil = createVeil();
  const light = new CanyonLight();
  const detail: DetailUniforms = { canyonDetail: { value: null } };
  const site = canyonSite(track, def.startS);
  const floods = buildFloodlights(track, site, CANYON_META.ground);
  group.add(floods.group);
  const cliffs = new Cliffs(renderer, light.uniforms, detail);
  const soil = new Soil(renderer, light.uniforms, detail);
  for (const { material } of [cliffs, soil]) veiled(floodlit(material, floods.uniforms), veil.uniforms);
  const venue = buildVenue(track, { startS: def.startS, title: venueTitle(def), aprons: site.aprons, openEnds: true }, site, seed);
  for (const m of venue.meshes) {
    m.matrixAutoUpdate = false;
    m.renderOrder = 0.4;
    group.add(m);
  }
  const geometries: BufferGeometry[] = venue.meshes.map((m) => m.geometry);
  // 구운 땅이 올 때까지(못 받으면 끝까지) 길 옆에 까는 땅: 도로가 허공에 뜨지 않는다.
  const spare = spareMeshes(track, SPARE_SOIL);
  group.add(...spare.meshes);
  let shade: ReturnType<typeof hillShade> | undefined;
  const loads = new LateLoads('협곡', patience);
  let conditions: Conditions | undefined;

  /** 다 받아 붙이기를 기다리는 것. */
  const waiting = new Group();
  const show = (mesh: Mesh, name: string): void => {
    const far = name.startsWith('far');
    mesh.name = name;
    mesh.receiveShadow = !far;
    mesh.castShadow = false;
    // 차·도로·가드레일 뒤에 그린다: 가려질 땅과 절벽의 픽셀은 깊이 시험이 건너뛴다.
    mesh.renderOrder = far ? 2 : 1;
    mesh.userData['probeWorthy'] = false;
    waiting.add(mesh);
  };

  type Level = MeshLevel | 'far';
  const got: { wall: Partial<Record<Level, Fetched>>; ground: Partial<Record<Level, Fetched>>; probe?: Fetched; rock?: true; land?: true; grain?: true } = { wall: {}, ground: {} };
  const done = new Set<string>();
  /** 온 것 가운데 아직 안 세운 것을 세운다. */
  const stand = async (): Promise<void> => {
    if (loads.dead) return;
    for (const at of [level, 'far'] as const) {
      const wall = got.wall[at];
      if (wall && got.rock && got.grain && !done.has(`wall_${at}`)) {
        done.add(`wall_${at}`);
        const m = CANYON_META.wall.meshes[at];
        const list = wallGeometries(wall.bytes, wall.index, m);
        geometries.push(...list);
        for (const g of list) show(placed(g, cliffs.material, m), at === 'far' ? 'farCliff' : 'cliff');
      }
      const ground = got.ground[at];
      if (ground && got.land && got.grain && !done.has(`ground_${at}`)) {
        done.add(`ground_${at}`);
        const m = CANYON_META.ground.meshes[at];
        const list = soilGeometries(ground.bytes, ground.index, m);
        geometries.push(...list);
        for (const g of list) show(placed(g, soil.material, m), at === 'far' ? 'far' : 'near');
      }
    }
    if (done.has(`ground_${level}`) && !done.has('verge')) {
      done.add('verge');
      // 노면 옆 흙도 같은 땅 재질로: 갓길과 사막 사이에 색 경계가 생기지 않는다.
      const verge = buildRunoffGeometry(track);
      const open = new Uint8Array(verge.getAttribute('position').count * 4);
      for (let k = 0; k < open.length; k += 4) open[k] = 235;
      verge.setAttribute('aSky', new BufferAttribute(open, 4, true));
      geometries.push(verge);
      show(placed(verge, soil.material, { origin: [0, 0, 0], scale: [1, 1, 1] }), 'verge');
      if (got.probe) {
        const low = soilGeometries(got.probe.bytes, got.probe.index, CANYON_META.probe);
        geometries.push(...low);
        // 달리는 차에 비치는 풍경(프로브 카메라만 보는 층)과 반사맵에 넣을 것.
        for (const g of low) {
          bakeProps.add(placed(g, soil.material, CANYON_META.probe));
          const p = placed(g, soil.material, CANYON_META.probe);
          p.name = 'low';
          p.layers.set(PROBE_LAYER);
          p.userData['probeWorthy'] = true;
          waiting.add(p);
        }
        // 절벽 메시에서 뺀 「안 보이는 면」이 뜻밖의 각도에서 비치면 하늘이 새어 보인다 → 3m 안쪽에 같은 바위를 한 겹 받친다.
        const back = sunken(low[0]!, CANYON_META.probe, 3);
        geometries.push(back);
        const behind = placed(back, soil.material, CANYON_META.probe);
        show(behind, 'backing');
        behind.renderOrder = 3;
        shade = hillShade(low[0]!, floods.uniforms);
        shade.mesh.position.fromArray(CANYON_META.probe.origin as number[]);
        shade.mesh.scale.fromArray(CANYON_META.probe.scale as number[]);
        shade.mesh.updateMatrixWorld();
        shade.mesh.matrixAutoUpdate = false;
        waiting.add(shade.mesh);
      }
    }
    // 받는 사이 시간대가 바뀌었으면 그 빛으로.
    if (conditions) scenery.applyConditions(conditions);
    await scenery.warm?.(waiting);
    if (loads.dead) return;
    group.add(...waiting.children);
    if (done.has('verge')) group.remove(...spare.meshes);
    scenery.onChange?.();
  };

  const scenery: LandScenery = {
    group,
    floods,
    bakeProps,
    get ready() {
      return loads.ready;
    },
    get loaded() {
      return loads.loaded;
    },
    applyConditions(c) {
      conditions = c;
      veil.set(veilOf(c));
      light.apply(c);
      const n = Math.sqrt((floods.uniforms.floodMap.value.image.data as Uint8Array).length / 2);
      floods.shade(light.groundLit(CANYON_META.ground, n), n * n);
      if (!shade) return;
      if (c.weather === 'clear') sunDirection(c.sunElevationDeg, c.sunAzimuthDeg, shade.sun);
      else shade.sun.set(0, 0, 0);
    },
    dispose() {
      loads.stop();
      for (const g of geometries) g.dispose();
      spare.dispose();
      cliffs.dispose();
      soil.dispose();
      detail.canyonDetail.value?.dispose();
      light.dispose();
      floods.dispose();
      shade?.dispose();
      venue.dispose();
      for (const m of venue.materials) m.dispose();
    },
  };
  const failed = (e: unknown): void => {
    if (!loads.dead) console.warn('[협곡] 배경을 세우지 못했다', e);
  };
  // 조건은 장면을 지은 바로 뒤에 온다(Game.loadTrack → applyConditions) → 한 박자 뒤에 받기 시작한다.
  loads.hold(Promise.resolve().then(async () => {
    const { signal } = loads;
    const grab = loads.grab.bind(loads);
    let whole = false;
    const work = Promise.all([
      ...([level, 'far'] as const).flatMap((at) => [
        grab(`절벽 모양(${at})`, () => fetchMesh(`wall_${at}`, CANYON_META.wall.meshes[at], signal)).then((m) => (got.wall[at] = m)),
        grab(`땅 모양(${at})`, () => fetchMesh(`ground_${at}`, CANYON_META.ground.meshes[at], signal)).then((m) => (got.ground[at] = m)),
      ]),
      grab('성긴 땅', () => fetchMesh('probe', CANYON_META.probe, signal)).then((m) => (got.probe = m)),
      grab('절벽 그림', () => cliffs.load(signal).then(() => (got.rock = true))),
      grab('땅 그림', () => soil.load(signal).then(() => (got.land = true))),
      grab('가까운 결', () => loadDetail(signal).then((t) => {
        detail.canyonDetail.value = t;
        got.grain = true;
      })),
      grab('높이', async () => {
        const [near, far] = await Promise.all((['height', 'heightFar'] as const).map(async (name) => {
          const file = name === 'height' ? 'height.bin' : 'height_far.bin';
          const res = await fetch(canyonUrl(file), { signal });
          if (!res.ok) throw new Error(`${file}: ${res.status}`);
          return unpackHeights(await inflate(res.body!), CANYON_META[name]);
        }));
        light.setHeights(near!, far!);
      }),
    ]).then(() => void (whole = true));
    await loads.within(work);
    const early = !whole;
    await stand();
    if (early) void work.then(stand).catch(failed);
  }).catch(failed));
  return scenery;
}
