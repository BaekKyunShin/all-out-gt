import { Group, InstancedMesh, Mesh, MeshStandardMaterial, PlaneGeometry, type BufferGeometry, type Material, type Object3D, type WebGLRenderer } from 'three';
import type { Conditions } from '../../data/conditions';
import { citySceneryOf, type TrackDef } from '../../data/tracks/types';
import type { RacingLine } from '../../sim/ai/racingLine';
import type { Track } from '../../sim/track/track';
import { sceneLoadsDone, sceneLoadsPending } from '../core/pendingLoads';
import type { QualitySettings } from '../core/quality';
import { buildCurbGeometry, buildEmbankmentGeometry, buildFenceGeometry, buildRailGeometry, buildRetainingGeometry, buildRoadGeometry, buildRunoffGeometry, buildWallGeometry } from './roadMesh';
import { buildAlpineScenery } from './scenery/alpine';
import { buildCanyonScenery } from './scenery/canyon';
import { CanyonFiles } from './scenery/canyon/files';
import { floodlit } from './scenery/land/floodlights';
import type { LampHead } from './lampLights';
import { buildCornerSigns } from './scenery/cornerSigns';
import { guardrailGroup } from './scenery/land/rail';
import type { LandScenery } from './scenery/land/scenery';
import { buildCityScenery } from './scenery/city';
import { LAMP_OFFSET, LAMP_SPACING, type LampSpot } from './scenery/cityPlan';
import { createCurbMaterial, createFenceMaterial, createGlassMaterial, createRailMaterial, createRoadMaterial, createRunoffMaterial, createWallMaterial, type LampLayout } from './trackMaterials';

export interface TrackScene {
  group: Group;
  bakeProps?: Object3D;
  lamps: readonly LampSpot[];
  /** 차 가까이에서 점광원으로 켤 등 머리(도시는 가로등, 실제 지형은 투광등). */
  lampHeads: readonly LampHead[];
  /** 늦게 받는 배경(실제 지형의 땅·산·절벽, 도심의 나무·관중·소품·사진 외벽)이 다 붙으면 풀린다. 조건이 바뀌어 다시 받으면 새 약속이 된다. */
  readonly ready: Promise<void>;
  /** 늦게 받는 배경까지 다 섰다. */
  readonly loaded: boolean;
  /** 늦게 받은 배경을 붙이기 전에 셰이더를 짓는다. Game이 채운다. */
  warm?: (root: Object3D) => Promise<void>;
  /** 배경이 늦게 바뀌었다(붙었거나 빛을 갈아 끼웠다) → 반사맵을 다시 굽는다. Game이 채운다. */
  onChange?: () => void;
  /** 그 자리의 땅에 해가 닿는 정도(0~1)와 투광등의 불빛. 셈하지 않는 배경이면 없다. */
  sunAt?: (x: number, z: number) => number;
  lampAt?: (x: number, z: number) => number;
  /**
   * 이 조건에서 쓸 배경의 빛(알프스)을 받아 두기만 한다. 끝난 뒤 applyConditions를 부르면 그 자리에서 다 바뀐다
   * (받아 두지 않고 부르면 하늘·눈·안개가 먼저 바뀌고 산은 뒤늦게 한 번 더 바뀐다). 받지 못해도 끝난다.
   */
  prepare(c: Conditions): Promise<void>;
  applyConditions(c: Conditions): void;
  /** 넘겨 보려고 받아 둔(또는 받는 중인) 다른 조건의 빛을 내놓는다(메뉴를 떠날 때). */
  release(): void;
  dispose(): void;
}

/** 가로등 목록 → 도로 셰이더용 슬롯 표(있음·머리 위치). */
function lampLayout(track: Track, lamps: readonly LampSpot[]): LampLayout {
  const slots = Math.floor((track.length - LAMP_OFFSET) / LAMP_SPACING) + 1;
  const present = new Array<boolean>(slots).fill(false);
  const headOut = new Array<number>(slots).fill(1.4);
  const head = new Float32Array(slots * 3);
  for (const l of lamps) {
    const k = Math.round((l.index * track.spacing - LAMP_OFFSET) / LAMP_SPACING);
    if (k < 0 || k >= slots) continue;
    present[k] = true;
    const hw = track.halfWidth[l.index]!;
    const lat = Math.abs((l.headX - track.px[l.index]!) * track.lx[l.index]! + (l.headZ - track.pz[l.index]!) * track.lz[l.index]!);
    headOut[k] = lat - hw;
    // 젖은 노면 반사 줄기용 머리(발광면) 위치.
    head.set([l.headX, l.headY - 0.3, l.headZ], k * 3);
  }
  return { spacing: LAMP_SPACING, offset: LAMP_OFFSET, present, headOut, height: 8.7, head };
}

/** 장면을 짓기 전에 받기 시작하는 자료. 쓰지 않게 되면 stop. */
export type SceneFiles = CanyonFiles;

/** 장면을 짓는 동안에도 받고 풀 수 있게, 큰 자료가 있는 서킷이면 지금 시작한다. 돌려준 것은 buildTrackScene에 넘긴다. */
export function startFiles(def: TrackDef, renderer: WebGLRenderer, quality: QualitySettings): SceneFiles | undefined {
  return def.scenery?.kind === 'canyon' ? new CanyonFiles(renderer, quality) : undefined;
}

/** 실제 지형으로 구운 배경(다른 배경이면 없다). */
function landScenery(track: Track, def: TrackDef, renderer: WebGLRenderer, quality: QualitySettings, seed: number, files?: SceneFiles): LandScenery | undefined {
  if (def.scenery?.kind === 'alpine') return buildAlpineScenery(track, def, renderer, quality, seed);
  if (def.scenery?.kind === 'canyon') return buildCanyonScenery(track, def, renderer, quality, seed, files);
  return undefined;
}

/** 트랙(도로·런오프·연석·벽·펜스) + 테마 장식. line: 레이싱 라인(노면 타이어 고무 자국, 없으면 생략). renderer: 실제 지형 배경이 압축 텍스처를 고르는 데 쓴다(없으면 들판). files: 미리 받기 시작한 자료(startFiles). */
export function buildTrackScene(track: Track, def: TrackDef, quality: QualitySettings, seed: number, line?: RacingLine, renderer?: WebGLRenderer, files?: SceneFiles): TrackScene {
  const group = new Group();
  group.name = `track:${def.id}`;
  const materials: Material[] = [];
  const geometries: BufferGeometry[] = [];
  const add = (geo: BufferGeometry, mat: Material, cast: boolean, receive = true): Mesh => {
    const m = new Mesh(geo, mat);
    m.castShadow = cast;
    m.receiveShadow = receive;
    group.add(m);
    geometries.push(geo);
    if (!materials.includes(mat)) materials.push(mat);
    return m;
  };

  const city = citySceneryOf(def) ? buildCityScenery(track, def, quality, seed) : undefined;
  const land = renderer && landScenery(track, def, renderer, quality, seed, files);
  const rail = land && guardrailGroup(track, land.floods.uniforms);
  const lamps = city?.lamps ?? [];
  const roadLine = line ? { offset: line.offset, length: track.length } : undefined;
  // 실제 지형: 밤의 투광등 불빛과 산·절벽의 그늘을 노면·연석·난간이 같은 그림에서 읽는다.
  const lit = <M extends MeshStandardMaterial>(m: M): M => (land ? floodlit(m, land.floods.uniforms, true) : m);
  const dress = (what: 'road' | 'curb', m: MeshStandardMaterial): MeshStandardMaterial => lit(land?.dress?.(what, m) ?? m);
  add(buildRoadGeometry(track), dress('road', createRoadMaterial(def.startS, city ? lampLayout(track, lamps) : undefined, roadLine)), false);
  // 실제 지형은 갓길도 땅과 같은 재질로 배경이 깐다.
  if (!land) add(buildRunoffGeometry(track), createRunoffMaterial(), false);
  add(buildCurbGeometry(track), dress('curb', createCurbMaterial()), false);
  // 해안 도로(바다 쪽 구간): 낮은 방호벽(광고판 없음) + 그 위 유리 난간, 철망 펜스는 거기서 끝난다.
  const low = city?.plan.seaside;
  if (!land) add(buildWallGeometry(track, 0.95, 0.35, low), createWallMaterial({ startS: def.startS, length: track.length }), true);
  const signs = def.cornerSigns && buildCornerSigns(track, def.cornerSigns, lit);
  if (signs) group.add(signs.group);
  if (land && rail) {
    group.add(land.group, rail.group);
  } else if (city) {
    add(buildFenceGeometry(track, 0.95, 2.6, low), createFenceMaterial(), false, false);
    // 노면과 낮춘 바다 쪽 산책로 사이 옹벽(방호벽 바깥면이 산책로까지 내려간다).
    const retaining = low && buildRetainingGeometry(track, low);
    if (retaining) add(retaining, createWallMaterial(), true);
    const glassRail = low && buildRailGeometry(track, low);
    if (glassRail) {
      add(glassRail.frame, createRailMaterial(), false);
      const glass = add(glassRail.glass, createGlassMaterial(), false, false);
      // N8AO가 투명 물체를 한 번 더 그리지 않게(CLAUDE.md 함정).
      glass.userData['treatAsOpaque'] = true;
      glass.renderOrder = 1;
    }
    group.add(city.group);
  } else {
    let minY = Infinity;
    for (let i = 0; i < track.count; i++) minY = Math.min(minY, track.py[i]!);
    const groundY = minY - 0.6;
    add(buildEmbankmentGeometry(track, groundY), new MeshStandardMaterial({ vertexColors: true, roughness: 1 }), false);
    const ground = new PlaneGeometry(9000, 9000).rotateX(-Math.PI / 2).translate(0, groundY, 0);
    add(ground, new MeshStandardMaterial({ color: 0x2c4720, roughness: 1 }), false);
  }

  const scene: TrackScene = {
    group,
    bakeProps: city?.bakeProps ?? land?.bakeProps,
    lamps,
    lampHeads: land?.floods.spots ?? lamps,
    sunAt: land?.sunAt,
    lampAt: land?.lampAt,
    get ready() {
      return Promise.all([land?.ready, sceneLoadsDone()]).then(() => undefined);
    },
    get loaded() {
      return (land?.loaded ?? true) && !sceneLoadsPending();
    },
    prepare: (c) => land?.prepare?.(c) ?? Promise.resolve(),
    applyConditions(c) {
      city?.applyConditions(c);
      land?.applyConditions(c);
    },
    release: () => land?.release?.(),
    dispose() {
      // three는 자리·색 버퍼를 InstancedMesh의 dispose에서만 지운다: 지오메트리만 버리면 서킷을 바꿀 때마다 GPU에 쌓인다.
      group.traverse((o) => {
        if (o instanceof InstancedMesh) o.dispose();
      });
      city?.dispose();
      land?.dispose();
      rail?.dispose();
      signs?.dispose();
      for (const g of geometries) g.dispose();
      for (const m of materials) m.dispose();
    },
  };
  if (land) {
    land.onChange = () => scene.onChange?.();
    land.warm = async (root) => scene.warm?.(root);
  }
  return scene;
}
