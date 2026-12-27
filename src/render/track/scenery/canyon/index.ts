import { BufferAttribute, Group, Mesh, type BufferGeometry, type MeshStandardMaterial, type WebGLRenderer } from 'three';
import type { Conditions } from '../../../../data/conditions';
import type { TrackDef } from '../../../../data/tracks/types';
import type { Track } from '../../../../sim/track/track';
import type { QualitySettings } from '../../../core/quality';
import { sunDirection } from '../../../env/environment';
import { PROBE_LAYER } from '../../../env/reflectionProbe';
import { buildRunoffGeometry } from '../../roadMesh';
import { buildFloodlights, floodlit } from '../land/floodlights';
import { hillShade } from '../land/hillShade';
import { LateLoads } from '../land/loading';
import type { LandScenery } from '../land/scenery';
import { spareMeshes } from '../land/spareLand';
import { createVeil, veiled, veilOf } from '../land/veil';
import { buildVenue, venueTitle } from '../venue';
import { Brush } from './brush';
import { Cliffs, soilGeometries, wallGeometries } from './cliffs';
import { loadDetail, plainDetail, type DetailUniforms } from './detail';
import { CanyonFiles } from './files';
import { CanyonLight, canyonShadeTest } from './light';
import type { LandPlace } from './landFile';
import { CANYON_META, LAND_CELL, type LandLevel } from './meta';
import { sandy, type SandUniforms } from './roadSand';
import { ribbonLift, shadeRibbon } from './shadeRibbon';
import { Rocks } from './rocks';
import { canyonSite } from './site';
import { Skyline } from './skyline';
import { Soil } from './soil';
import type { Unpacked } from './unpack';

/** 구운 땅을 받지 못했을 때의 흙 색. */
const SPARE_SOIL = 0xa8694a;

/** 길 가운데 점들(x·z를 번갈아, 8m쯤마다): 어느 덤불이 길 가까이인지 가르는 데 쓴다. */
function roadLine(track: Track): Float32Array {
  const every = Math.max(1, Math.round(8 / track.spacing));
  const n = Math.floor(track.count / every);
  return Float32Array.from({ length: n * 2 }, (_, k) => (k % 2 ? track.pz : track.px)[Math.floor(k / 2) * every]!);
}

/** 구운 자리 눈금(u16)을 세계 좌표로 놓는다. */
function placed(g: BufferGeometry, material: MeshStandardMaterial, m: LandPlace): Mesh {
  const mesh = new Mesh(g, material);
  mesh.position.fromArray(m.origin as number[]);
  mesh.scale.fromArray(m.scale as number[]);
  mesh.updateMatrixWorld();
  mesh.matrixAutoUpdate = false;
  return mesh;
}

/** 붉은 협곡 배경: 레이저 점에서 세운 절벽과 땅. 자료는 늦게 오므로 붙을 때까지 ready를 기다린다. files = 이 장면을 짓기 전에 받기 시작해 둔 것(버리면 같이 끊는다). */
export function buildCanyonScenery(track: Track, def: Pick<TrackDef, 'name' | 'startS'>, renderer: WebGLRenderer, quality: Pick<QualitySettings, 'level' | 'sceneryDensity'>, seed: number, files = new CanyonFiles(renderer, quality), patience?: number): LandScenery {
  const { level } = files;
  const group = new Group();
  group.name = 'canyon';
  const bakeProps = new Group();
  // 반사맵 굽기가 재질을 도시 평균으로 바꾸지 않고 이 땅을 그대로 쓴다. 굽는 눈은 출발선 위.
  bakeProps.userData['keep'] = true;
  bakeProps.userData['eye'] = [track.px[0]!, track.py[0]! + 2, track.pz[0]!];
  // 출발선은 밤에 투광등이 환하다: 그 바닥을 넣으면 바위와 길이 어디서나 주황빛으로 뜬다.
  bakeProps.userData['lampsOff'] = true;
  const veil = createVeil();
  const light = new CanyonLight();
  const detail: DetailUniforms = { canyonDetail: { value: plainDetail() } };
  const site = canyonSite(track, def.startS);
  const floods = buildFloodlights(track, site, CANYON_META.ground);
  group.add(floods.group);
  const cliffs = new Cliffs(renderer, light.uniforms, detail);
  const soil = new Soil(renderer, light.uniforms, detail);
  const brush = new Brush(renderer, light.uniforms, veil.uniforms);
  const rocks = new Rocks(light.uniforms, detail);
  const skyline = new Skyline(veil.uniforms);
  for (const { material } of [cliffs, soil, rocks]) veiled(floodlit(material, floods.uniforms), veil.uniforms);
  const sand: SandUniforms = { ...detail, soilColor: soil.uniforms.soilColor, soilBox: soil.uniforms.soilBox, roadSand: { value: 0 } };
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
  // 벽이 가까워 길 둘레의 띠만, 차 높이를 넘을 만큼만 민다.
  const ribbon = shadeRibbon(track);
  geometries.push(ribbon);
  const shade = hillShade(ribbon, canyonShadeTest(light.uniforms));
  shade.mesh.matrixAutoUpdate = false;
  const loads = new LateLoads('협곡', patience, files.cut);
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

  const got: { land: Partial<Record<LandLevel, NonNullable<Unpacked['land']>>>; plants?: true; peaks?: true } = { land: {} };
  const done = new Set<string>();
  /** 온 것 가운데 아직 안 세운 것을 세운다. 땅과 절벽은 그림이 없어도 선다(밋밋한 색 — plain.ts). 그림은 오는 대로 끼워진다. */
  const stand = async (): Promise<void> => {
    if (loads.dead) return;
    for (const at of [level, 'far'] as const) {
      const land = got.land[at];
      const m = CANYON_META.land[at];
      if (!land || done.has(`land_${at}`)) continue;
      done.add(`land_${at}`);
      const [walls, soils] = [wallGeometries(land.wall, m), soilGeometries(land.soil, m)];
      geometries.push(...walls, ...soils);
      for (const g of walls) show(placed(g, cliffs.material, m), at === 'far' ? 'farCliff' : 'cliff');
      for (const g of soils) show(placed(g, soil.material, m), at === 'far' ? 'far' : 'near');
    }
    if (got.land.floor && !done.has('floor')) {
      done.add('floor');
      const [g] = soilGeometries(got.land.floor.soil, CANYON_META.land.floor);
      if (g) {
        geometries.push(g);
        const under = placed(g, soil.material, CANYON_META.land.floor);
        show(under, 'farFloor');
        // 마지막에: 거의 모든 픽셀이 진짜 땅에 가려진다.
        under.renderOrder = 3;
      }
    }
    const near = got.land[level];
    if (near && !done.has('verge')) {
      done.add('verge');
      // 노면 옆 흙도 같은 땅 재질로: 갓길과 사막 사이에 색 경계가 생기지 않는다.
      const verge = buildRunoffGeometry(track);
      const open = new Uint8Array(verge.getAttribute('position').count * 4);
      for (let k = 0; k < open.length; k += 4) open[k] = 235;
      verge.setAttribute('aSky', new BufferAttribute(open, 4, true));
      geometries.push(verge);
      show(placed(verge, soil.material, { origin: [0, 0, 0], scale: [1, 1, 1] }), 'verge');
      waiting.add(shade.mesh);
    }
    if (near && got.land.probe && !done.has('probe')) {
      done.add('probe');
      const m = CANYON_META.land.probe;
      const low = soilGeometries(got.land.probe.soil, m);
      geometries.push(...low);
      // 달리는 차에 비치는 풍경(프로브 카메라만 보는 층)과 반사맵에 넣을 것.
      for (const g of low) {
        bakeProps.add(placed(g, soil.material, m));
        const p = placed(g, soil.material, m);
        p.name = 'low';
        p.layers.set(PROBE_LAYER);
        p.userData['probeWorthy'] = true;
        waiting.add(p);
      }
    }
    if (near && got.land.under && !done.has('under')) {
      done.add('under');
      const [g] = soilGeometries(got.land.under.soil, CANYON_META.land.under);
      if (g) {
        geometries.push(g);
        // 절벽 메시에서 뺀 「안 보이는 면」이 뜻밖의 각도에서 비치면 하늘이 새어 보인다 → 같은 바위를 한 겹 받친다(진짜 벽과 땅 속으로 밀어 넣어 구운 것이라 앞으로 나오지 않는다).
        const behind = placed(g, soil.material, CANYON_META.land.under);
        show(behind, 'backing');
        behind.renderOrder = 3;
      }
    }
    for (const at of [level, 'far'] as const) {
      const tiles = got.land[at]?.brush;
      if (!tiles?.length || !got.plants || done.has(`brush_${at}`)) continue;
      done.add(`brush_${at}`);
      waiting.add(brush.plant(tiles));
    }
    if (near?.rocks && !done.has('rocks')) {
      done.add('rocks');
      const mesh = rocks.build(near.rocks);
      if (mesh) waiting.add(mesh);
    }
    if (got.peaks && !done.has('skyline')) {
      done.add('skyline');
      waiting.add(skyline.mesh);
    }
    // 받는 사이 시간대가 바뀌었으면 그 빛으로.
    if (conditions) scenery.applyConditions(conditions);
    await scenery.warm?.(waiting);
    if (loads.dead) return;
    if (waiting.children.length) group.add(...waiting.children);
    if (done.has('verge')) {
      group.remove(...spare.meshes);
      // 갓길의 흙이 선 뒤에야 그 색의 모래가 길에 앉는다.
      sand.roadSand.value = 1;
    }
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
    dress: (what, material) => sandy(what, material, sand),
    sunAt: (x, z) => light.sunAt(x, z),
    lampAt: (x, z) => floods.at(x, z),
    prepare: (c) => loads.within(light.prepare(c)),
    release: () => light.release(),
    applyConditions(c) {
      conditions = c;
      veil.set(veilOf(c));
      light.apply(c);
      skyline.apply(c);
      const n = Math.sqrt((floods.uniforms.floodMap.value.image.data as Uint8Array).length / 2);
      floods.shade(light.groundLit(CANYON_META.ground, n), n * n);
      shade.lift.value = ribbonLift(c.sunElevationDeg);
      if (c.weather === 'clear') sunDirection(c.sunElevationDeg, c.sunAzimuthDeg, shade.sun);
      else shade.sun.set(0, 0, 0);
    },
    dispose() {
      loads.stop();
      for (const g of geometries) g.dispose();
      spare.dispose();
      cliffs.dispose();
      soil.dispose();
      brush.dispose();
      rocks.dispose();
      skyline.dispose();
      detail.canyonDetail.value.dispose();
      light.dispose();
      floods.dispose();
      shade.dispose();
      venue.dispose();
      for (const m of venue.materials) m.dispose();
    },
  };
  /**
   * 받는 동안 셰이더를 지어 둔다(빈 삼각형에 진짜와 같은 재질 · 같은 꼴의 꼭짓점). 다 받은 뒤에 짓기 시작하면 화면이 그만큼 늦게 열린다.
   * 셰이더는 꼭짓점에 노멀이 있는지까지 보고 따로 지으므로 꼴이 같아야 한다.
   */
  const samples = (): Group => {
    const one = { position: new Uint16Array(12), sky: new Uint8Array(12), index: Uint32Array.from([0, 1, 2]), tiles: [{ start: 0, count: 3, center: [0, 0, 0] as [number, number, number], radius: 1 }] };
    const place = CANYON_META.land[level];
    const bush = { count: 1, spot: new Float32Array(4), plant: new Uint8Array(4), light: new Uint8Array(4), sphere: [0, 0, 0, 1] as [number, number, number, number] };
    const all = new Group();
    for (const g of wallGeometries({ ...one, tile: new Uint16Array(6), face: new Int8Array(12) }, place)) all.add(new Mesh(g, cliffs.material));
    for (const g of soilGeometries({ ...one, normal: new Int16Array(12) }, place)) all.add(new Mesh(g, soil.material));
    all.add(brush.plant([{ ...bush, near: true }, { ...bush, near: false }]), new Mesh(skyline.mesh.geometry, skyline.mesh.material), new Mesh(shade.mesh.geometry, shade.mesh.material));
    const stone = rocks.build({ boulders: [{ x: 0, y: 0, z: 0, yaw: 0, size: 1, kind: 0, nx: 0, nz: 0, open: 1 }], shapes: [{ position: new Float32Array(9), normal: new Float32Array(9), sky: new Float32Array(3), index: one.index, tall: 1 }] });
    if (stone) all.add(stone);
    return all;
  };
  const failed = (e: unknown): void => {
    if (!loads.dead) console.warn('[협곡] 배경을 세우지 못했다', e);
  };
  // 조건과 셰이더를 지어 줄 쪽(warm)은 장면을 지은 바로 뒤에 온다(Game.loadTrack → applyConditions) → 한 박자 뒤에 잇는다.
  loads.hold(Promise.resolve().then(async () => {
    if (loads.dead) return;
    const grab = loads.grab.bind(loads);
    void scenery.warm?.(samples());
    const land = (what: string, at: LandLevel, file: string, spots?: Promise<(Uint8Array | undefined)[]>): Promise<unknown> => grab(what, async () => {
      const land = await files.bytes(file);
      // 땅은 왔는데 작은 자리 파일이 답이 없으면 잠깐만 더 기다리고 덤불과 바위 없이 세운다: 그것 때문에 땅과 절벽이 통째로 빠지지 않게.
      const [plants, stones] = (spots && (await loads.within(spots, 0.25))) ?? [];
      return files.unpack.land(land, CANYON_META.land[at], LAND_CELL[at], CANYON_META.wall.side, spots && { plants, rocks: stones, box: at === 'far' ? CANYON_META.spotsFar : CANYON_META.spots, road: roadLine(track), density: quality.sceneryDensity, wide: at === 'far' }, at === level);
    }).then((parts) => (got.land[at] = parts));
    const walls = grab('절벽 그림', () => cliffs.load(files).then(() => true)).then((whole) => whole ?? cliffs.patch(files));
    const pieces = [
      walls,
      land('가까운 땅과 절벽', level, `near_${level}.bin`, Promise.all([grab('덤불 자리', () => files.bytes('plants.bin')), grab('바위', () => files.bytes('rocks.bin'))])),
      land('먼 땅과 절벽', 'far', 'far.bin', Promise.all([grab('먼 덤불 자리', () => files.bytes('plants_far.bin'))])),
      land('먼 땅 밑', 'floor', 'floor.bin'),
      land('성긴 땅', 'probe', 'probe.bin'),
      land('벽 뒤', 'under', 'under.bin'),
      grab('덤불 그림', () => brush.load(files).then(() => (got.plants = true))),
      grab('땅 그림', () => soil.loadNear(files)),
      grab('먼 땅 그림', () => soil.loadFar(files)),
      grab('먼 산', () => skyline.load(files).then(() => (got.peaks = true))),
      grab('가까운 결', async () => {
        const t = await loadDetail(files);
        if (loads.dead) return t.dispose();
        detail.canyonDetail.value.dispose();
        detail.canyonDetail.value = t;
      }),
      grab('높이', async () => {
        const [near, far] = await Promise.all([files.bytes('height.bin').then((b) => files.unpack.heights(b, CANYON_META.height)), files.bytes('height_far.bin').then((b) => files.unpack.heights(b, CANYON_META.heightFar))]);
        if (loads.dead) return;
        light.setHeights(near, far);
        // 그늘은 지금 셈해 둔다: 다 온 뒤로 미루면 그만큼 늦게 열린다.
        if (conditions) await light.prepare(conditions);
      }),
    ];
    const late = new Set<Promise<unknown>>(pieces);
    for (const p of pieces) void p.then(() => late.delete(p));
    await loads.within(Promise.all(pieces).finally(() => files.close()));
    const rest = [...late];
    // 몇 층이 늦으면 온 층은 지금 끼운다(나머지는 밋밋한 바위색 → 오는 대로 제자리에).
    if (late.has(walls)) cliffs.patch(files);
    let last = stand();
    await last;
    // 기다리다 먼저 열었으면 나머지는 오는 대로 붙인다(한꺼번에 온 것은 한 번에).
    let due = false;
    const more = (): void => {
      if (due) return;
      due = true;
      last = last.then(() => {
        due = false;
        return stand();
      }).catch(failed);
    };
    for (const p of rest) void p.then(more);
  }).catch(failed));
  return scenery;
}
