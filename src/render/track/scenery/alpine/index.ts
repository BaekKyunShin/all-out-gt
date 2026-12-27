import { Group, type BufferGeometry, type Mesh, type MeshStandardMaterial, type Object3D, type WebGLRenderer } from 'three';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import type { Conditions } from '../../../../data/conditions';
import type { TrackDef } from '../../../../data/tracks/types';
import type { Track } from '../../../../sim/track/track';
import { inflate } from '../../../core/packed';
import type { QualitySettings } from '../../../core/quality';
import { sunDirection } from '../../../env/environment';
import { PROBE_LAYER } from '../../../env/reflectionProbe';
import { buildRunoffGeometry } from '../../roadMesh';
import { buildVenue, venueTitle } from '../venue';
import { buildFloodlights, floodlit } from '../land/floodlights';
import { Forest } from './forest';
import { Grass } from './grass';
import { Ground, groundGeometries } from './ground';
import { bakedShade, hillShade } from '../land/hillShade';
import { LateLoads } from '../land/loading';
import type { LandScenery } from '../land/scenery';
import { loadHouses, type Houses } from './houses';
import { ALPS_META, alpsUrl, type AlpsMesh, type MeshLevel } from './meta';
import { unpackMesh } from '../land/meshCodec';
import { farGeometries, Mountains, placeAt, placed, type FarLight } from './mountains';
import { Rocks } from './rocks';
import { alpineSite } from './site';
import { spareMeshes } from '../land/spareLand';
import { createVeil, veiled, veilOf } from '../land/veil';

/** 산의 빛은 조건마다 따로 받는다: 미리 받아 두고 내놓을 줄 안다. */
export type AlpineScenery = LandScenery & Required<Pick<LandScenery, 'prepare' | 'release'>>;

interface Fetched {
  bytes: Uint8Array;
  index: Uint32Array;
}

/** 이 조건에서 먼 산이 쓸 빛: 눈 오는 날은 눈 덮임이 해를 대신한다. */
export function farLightOf(c: Pick<Conditions, 'time' | 'weather'>): FarLight {
  return c.weather === 'snow' ? 'snow' : c.time;
}

async function fetchMesh(name: 'far' | 'ground', level: MeshLevel, signal: AbortSignal): Promise<Fetched> {
  const file = `${name}_${level}.bin`;
  const m = ALPS_META[name].meshes[level];
  const res = await fetch(alpsUrl(file), { signal });
  if (!res.ok) throw new Error(`${file}: ${res.status}`);
  const [raw] = await Promise.all([inflate(res.body!), MeshoptDecoder.ready]);
  return unpackMesh(raw, m, ALPS_META.far.side, MeshoptDecoder.decodeIndexBuffer);
}

/** 알프스 배경: 실제 지형으로 구운 가까운 땅과 먼 산. 자료는 늦게 오므로 붙을 때까지 ready를 기다린다. */
export function buildAlpineScenery(track: Track, def: Pick<TrackDef, 'name' | 'startS'>, renderer: WebGLRenderer, quality: Pick<QualitySettings, 'level' | 'sceneryDensity'>, seed: number, patience?: number): AlpineScenery {
  const level: MeshLevel = quality.level === 'low' ? 'lite' : 'full';
  const group = new Group();
  group.name = 'alpine';
  const bakeProps = new Group();
  // 반사맵 굽기가 재질을 도시 평균으로 바꾸지 않고 이 땅·산을 그대로 쓴다. 굽는 눈은 출발선 위.
  bakeProps.userData['keep'] = true;
  bakeProps.userData['eye'] = [track.px[0]!, track.py[0]! + 2, track.pz[0]!];
  // 비·안개의 공기: 산과 그 위의 나무·집, 가까운 땅이 같은 하늘색으로 사라진다.
  const veil = createVeil();
  const mountains = new Mountains(renderer, veil.uniforms);
  // 출발 직선: 도심과 같은 관중석·피트·출발 게이트.
  const site = alpineSite(track, def.startS);
  const floods = buildFloodlights(track, site, ALPS_META.ground);
  group.add(floods.group);
  const ground = new Ground(renderer);
  veiled(floodlit(ground.material, floods.uniforms), veil.uniforms);
  const forest = new Forest(renderer, quality.sceneryDensity, veil.uniforms);
  const rocks = new Rocks(ground.uniforms);
  veiled(floodlit(rocks.material, floods.uniforms), veil.uniforms);
  // 낮음은 풀을 세우지 않고(땅의 결만), 중간은 반.
  const grass = quality.level === 'low' ? undefined : new Grass(ground.uniforms, quality.level === 'medium' ? 0.5 : 1);
  if (grass) floodlit(grass.material, floods.uniforms);
  const venue = buildVenue(track, { startS: def.startS, title: venueTitle(def), aprons: site.aprons, openEnds: true }, site, seed);
  for (const m of venue.meshes) {
    m.matrixAutoUpdate = false;
    m.renderOrder = 0.4;
    group.add(m);
  }
  const geometries: BufferGeometry[] = venue.meshes.map((m) => m.geometry);
  // 구운 땅이 올 때까지(못 받으면 끝까지) 길 옆에 까는 땅: 도로가 허공에 뜨지 않는다.
  const spare = spareMeshes(track, 0x46562f);
  group.add(...spare.meshes);
  let houses: Houses | undefined;
  /** 그림까지 받은 풀밭. */
  let turf: Grass | undefined;
  let woods = false;
  /** 풀밭을 심을 땅(선 뒤에). */
  let soil: { field: Mesh[]; shoulder: Mesh } | undefined;
  let shade: ReturnType<typeof hillShade> | undefined;
  const loads = new LateLoads('알프스', patience);
  let conditions: Conditions | undefined;
  let attached = false;

  /** 다 받아 붙이기를 기다리는 것. */
  const waiting = new Group();
  const show = (mesh: Mesh, shadow: boolean, name: string): Mesh => {
    mesh.name = name;
    mesh.receiveShadow = shadow;
    mesh.castShadow = false;
    // 차·도로·가드레일 뒤에 그린다: 가려질 땅과 산의 픽셀은 깊이 시험이 건너뛴다.
    mesh.renderOrder = name === 'far' ? 2 : 1;
    mesh.userData['probeWorthy'] = false;
    waiting.add(mesh);
    return mesh;
  };

  /** 달리는 차에 비치는 풍경(프로브 카메라만 보는 층)과 반사맵에 넣을 것. */
  const reflect = (list: readonly BufferGeometry[], mat: MeshStandardMaterial, meta: AlpsMesh): void => {
    for (const g of list) {
      bakeProps.add(placed(g, mat, meta));
      const m = placed(g, mat, meta);
      m.name = 'low';
      m.layers.set(PROBE_LAYER);
      m.userData['probeWorthy'] = true;
      waiting.add(m);
    }
  };

  const raise = (full: Fetched | undefined, low: Fetched | undefined): void => {
    const M = ALPS_META.far.meshes;
    const lowGeo = low && farGeometries(low.bytes, low.index, M.probe);
    const geo = full ? farGeometries(full.bytes, full.index, M[level]) : lowGeo;
    for (const g of geo ?? []) show(placed(g, mountains.material, full ? M[level] : M.probe), false, 'far');
    if (lowGeo) reflect(lowGeo, mountains.material, M.probe);
    geometries.push(...new Set([...(geo ?? []), ...(lowGeo ?? [])]));
  };

  // 노면 옆 풀도 같은 땅 재질로: 갓길과 풀밭 사이에 색 경계가 생기지 않는다.
  const lay = (full: Fetched | undefined, low: Fetched | undefined): void => {
    const M = ALPS_META.ground.meshes;
    const lowGeo = low && groundGeometries(low.bytes, low.index, M.probe);
    const [geo, meta] = full ? [groundGeometries(full.bytes, full.index, M[level]), M[level]] : [lowGeo ?? [], M.probe];
    const verge = buildRunoffGeometry(track);
    geometries.push(...new Set([...geo, ...(lowGeo ?? [])]), verge);
    const field = geo.filter((g) => g.drawRange.count > 0).map((g) => show(placed(g, ground.material, meta), true, 'near'));
    const shoulder = show(placed(verge, ground.material, { ...meta, origin: [0, 0, 0], scale: [1, 1, 1] }), true, 'verge');
    if (lowGeo) {
      reflect(lowGeo, ground.material, M.probe);
      // 산 그늘은 저녁에만 길에 닿는다(낮·밤 0%). 흐린 날은 해가 없다.
      shade = hillShade(lowGeo[0]!, bakedShade(floods.uniforms));
      placeAt(shade.mesh, M.probe);
      waiting.add(shade.mesh);
    }
    soil = { field, shoulder };
  };

  const got: { far?: Fetched; farLow?: Fetched; near?: Fetched; nearLow?: Fetched; peaks?: true; land?: true } = {};
  let raised = false;
  const add = (o: Object3D | undefined): void => {
    if (o && !o.parent) waiting.add(o);
  };
  /** 온 것 가운데 아직 안 세운 것을 세운다. 땅 위에 서는 것들은 땅이 있을 때만. */
  const stand = async (): Promise<void> => {
    if (loads.dead) return;
    if (!raised && got.peaks && (got.far || got.farLow)) {
      raised = true;
      raise(got.far, got.farLow);
    }
    if (!soil && got.land && (got.near || got.nearLow)) lay(got.near, got.nearLow);
    if (soil) {
      if (woods) add(forest.group);
      add(rocks.mesh);
      add(houses?.group);
      if (turf && !turf.mesh.parent) {
        turf.plant(renderer, soil.field, soil.shoulder, track, site.floors);
        add(turf.mesh);
      }
    }
    attached = true;
    // 받는 사이 시간대가 바뀌었으면 그 빛으로.
    if (conditions) scenery.applyConditions(conditions);
    await scenery.warm?.(waiting);
    if (loads.dead) return;
    group.add(...waiting.children);
    if (soil) group.remove(...spare.meshes);
    scenery.onChange?.();
  };

  /** 마지막으로 찾은 빛. */
  let asked: FarLight | undefined;
  /** 산의 빛을 받아 둔다(끊기면 한 번 더 묻되, 그사이 다른 빛을 찾으면 그만둔다). */
  const getLight = async (light: FarLight): Promise<void> => {
    asked = light;
    if (!mountains.up) return;
    await loads.grab('산의 빛', async () => (asked === light ? mountains.prepare(light, loads.signal) : undefined));
  };

  const scenery: AlpineScenery = {
    group,
    floods,
    bakeProps,
    get ready() {
      return loads.ready;
    },
    get loaded() {
      return loads.loaded;
    },
    // 흐린 날은 어디나 같은 빛이다.
    sunAt: (x, z) => (conditions?.weather === 'clear' ? floods.sunAt(x, z) : 1),
    lampAt: (x, z) => floods.at(x, z),
    applyConditions(c) {
      conditions = c;
      veil.set(veilOf(c));
      if (!attached) return;
      ground.relight(c.time);
      const sun = ground.sun(c.time);
      if (sun) floods.shade(sun.lit, sun.cells);
      if (shade) {
        if (c.time === 'sunset' && c.weather === 'clear') sunDirection(c.sunElevationDeg, c.sunAzimuthDeg, shade.sun);
        else shade.sun.set(0, 0, 0);
      }
      forest.relight(c.time);
      houses?.applyConditions(c);
      const light = farLightOf(c);
      // 받아 둔 빛이면 하늘·안개·눈과 같은 프레임에 바뀐다. 산을 받지 못했으면 끼울 것도 없다.
      if (mountains.holds(light) || !mountains.up) {
        mountains.show(light);
        return;
      }
      // 정한 시간이 지나면 기다리지 않되, 뒤늦게라도 오면 그때 끼운다.
      loads.hold(loads.within(getLight(light).then(() => {
        // 받는 사이 다른 빛이 필요해졌으면 끼우지 않는다.
        if (!loads.dead && conditions && farLightOf(conditions) === light && mountains.show(light)) scenery.onChange?.();
      })));
    },
    prepare: (c) => loads.within(getLight(farLightOf(c))),
    release() {
      asked = conditions && farLightOf(conditions);
      mountains.release(asked);
    },
    dispose() {
      loads.stop();
      for (const g of geometries) g.dispose();
      spare.dispose();
      mountains.dispose();
      floods.dispose();
      shade?.dispose();
      ground.dispose();
      forest.dispose();
      rocks.dispose();
      houses?.dispose();
      venue.dispose();
      for (const m of venue.materials) m.dispose();
      grass?.dispose();
    },
  };
  const failed = (e: unknown): void => {
    if (!loads.dead) console.warn('[알프스] 배경을 세우지 못했다', e);
  };
  // 조건은 장면을 지은 바로 뒤에 온다(Game.loadTrack → applyConditions) → 한 박자 뒤에 받기 시작한다.
  loads.hold(Promise.resolve().then(async () => {
    const first = conditions ? farLightOf(conditions) : 'day';
    const { signal } = loads;
    const grab = loads.grab.bind(loads);
    let whole = false;
    const work = Promise.all([
      grab('산 모양', () => fetchMesh('far', level, signal)).then((m) => (got.far = m)),
      grab('성긴 산', () => fetchMesh('far', 'probe', signal)).then((m) => (got.farLow = m)),
      grab('땅 모양', () => fetchMesh('ground', level, signal)).then((m) => (got.near = m)),
      grab('성긴 땅', () => fetchMesh('ground', 'probe', signal)).then((m) => (got.nearLow = m)),
      grab('산 그림', () => mountains.load(first, signal).then(() => (got.peaks = true))),
      grab('땅 그림', () => ground.load(() => conditions?.time ?? 'day', signal).then(() => (got.land = true))),
      grab('나무', () => forest.load(signal).then(() => (woods = true))),
      grab('바위', () => rocks.load(signal)),
      grass && grab('풀', () => grass.load(signal).then(() => (turf = grass))),
      grab('집', () => loadHouses(veil.uniforms, signal).then((h) => {
        if (loads.dead) h.dispose();
        else houses = h;
      })),
    ]).then(() => void (whole = true));
    await loads.within(work);
    const early = !whole;
    await stand();
    if (early) void work.then(stand).catch(failed);
  }).catch(failed));
  return scenery;
}
