import {
  BufferAttribute,
  DoubleSide,
  Float32BufferAttribute,
  Group,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  MeshDepthMaterial,
  MeshStandardMaterial,
  Sphere,
  Vector3,
  Vector4,
  type Material,
  type WebGLRenderer,
} from 'three';
import treesJson from '../../../../data/alpsTrees.json';
import spotsJson from '../../../../data/alpsTreeSpots.json';
import type { TimeOfDay } from '../../../../data/conditions';
import { GLOBAL_UNIFORMS, patchMaterial } from '../../../core/materialPatch';
import { AtlasPool } from '../land/atlasPool';
import { impostorDirect, IMPOSTOR_FAR_LIGHT, IMPOSTOR_NORMAL, IMPOSTOR_OCCLUSION, IMPOSTOR_PARS, impostorAtlas, impostorColor } from '../land/impostor';
import { unpackTrees, type AlpsTree } from './bake/treetops';
import { alpsUrl } from './meta';
import { veiled, type VeilUniforms } from '../land/veil';

/** 구운 나무 한 종(scripts/assets/conifers.mjs). 그림 층 하나를 쓰고, 길이는 원본 모델 기준(m). */
export interface ForestKind {
  key: string;
  /** 둘레 시점 수와 그림에서의 칸 나눔. */
  views: number;
  cols: number;
  rows: number;
  /** 프레임 가로 ÷ 세로. */
  aspect: number;
  /** 프레임 세로(m)와 아래 끝 높이(밑동 = 0). */
  size: number;
  bottom: number;
  height: number;
  radius: number;
}

export const FOREST_KINDS: readonly ForestKind[] = treesJson.species;
const LAYER = { width: treesJson.width, height: treesJson.height };

/** 밑동을 땅에 묻는 깊이(m): 성긴 땅 메시와의 틈을 가린다. */
export const SINK = 0.3;
/** 먼 숲을 나누는 네모 칸(m): 화면 밖 칸은 그리지 않는다. */
const CELL = 1400;

export interface ForestPart {
  count: number;
  /** 나무마다 x·y(판 아래 끝)·z·판 세로(m). */
  spot: Float32Array;
  /** 돌린 각(0~255 = 한 바퀴) · 종 번호 · 가로 배율(128 = 1배) · 무작위. */
  tree: Uint8Array;
  /** 시간대마다 해가 닿는 정도(낮·노을·밤, 산 그림자). */
  lit: Uint8Array;
  /** 모든 나무를 덮는 공: 가운데 x·y·z, 반지름. */
  sphere: [number, number, number, number];
}

type Spot = Omit<AlpsTree, 'away'>;

function hash(k: number, salt: number): number {
  let h = Math.imul(k ^ 0x5bd1e995, 0x27d4eb2d) ^ Math.imul(salt + 1, 0x165667b1);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
}

/** 키에 맞는 종: 큰 나무는 늘씬한 가문비나무, 어린 나무는 빽빽하고 통통한 것. */
function kindOf(t: Spot, r: number): number {
  if (t.leaf) return FOREST_KINDS.length - 1;
  if (t.h > 16) return r < 0.62 ? 0 : r < 0.8 ? 1 : 2;
  return r < 0.2 ? 0 : r < 0.8 ? 1 : 2;
}

function part(trees: readonly Spot[], ids: readonly number[]): ForestPart {
  const n = ids.length;
  const out: ForestPart = { count: n, spot: new Float32Array(n * 4), tree: new Uint8Array(n * 4), lit: new Uint8Array(n * 4), sphere: [0, 0, 0, 0] };
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  ids.forEach((id, k) => {
    const t = trees[id]!;
    const kind = kindOf(t, hash(id, 0));
    const m = FOREST_KINDS[kind]!;
    const scale = t.h / m.height;
    const size = m.size * scale;
    const y = t.y - SINK + m.bottom * scale;
    out.spot.set([t.x, y, t.z, size], k * 4);
    // 큰 나무일수록 키에 견주어 홀쭉하다.
    const slim = Math.min(1.25, Math.max(0.72, scale ** -0.28)) * (0.88 + 0.26 * hash(id, 1));
    out.tree.set([hash(id, 2) * 256, kind, Math.round(slim * 128), hash(id, 3) * 256], k * 4);
    out.lit.set(t.lit.map((v) => Math.round(v * 255)), k * 4);
    const wide = size * m.aspect * slim * 0.5;
    for (const [c, a, b] of [[0, t.x - wide, t.x + wide], [1, y, y + size], [2, t.z - wide, t.z + wide]] as const) {
      lo[c] = Math.min(lo[c]!, a);
      hi[c] = Math.max(hi[c]!, b);
    }
  });
  if (n > 0) out.sphere = [(lo[0]! + hi[0]!) / 2, (lo[1]! + hi[1]!) / 2, (lo[2]! + hi[2]!) / 2, Math.hypot(hi[0]! - lo[0]!, hi[1]! - lo[1]!, hi[2]! - lo[2]!) / 2];
  return out;
}

/**
 * 나무 자리(길에서 가까운 차례) → 그리기 묶음. 길가(120m 안)는 한 묶음으로 자세히 그리고 그림자를 드리운다.
 * density가 1보다 작으면 900m 밖 숲에서만 고르게 솎는다(그 자리는 땅 사진의 숲 색이 받친다).
 */
export function plantForest(trees: readonly Spot[], within: { 120: number; 900: number }, density: number): { near: ForestPart; far: ForestPart[] } {
  const far = trees.length - within[900];
  const keep = far > 0 ? Math.max(0, (trees.length * density - within[900]) / far) : 1;
  const cells = new Map<string, number[]>();
  for (let id = within[120]; id < trees.length; id++) {
    if (id >= within[900] && hash(id, 4) >= keep) continue;
    const t = trees[id]!;
    const key = `${Math.floor(t.x / CELL)},${Math.floor(t.z / CELL)}`;
    const cell = cells.get(key);
    if (cell) cell.push(id);
    else cells.set(key, [id]);
  }
  return { near: part(trees, Array.from({ length: within[120] }, (_, k) => k)), far: [...cells.values()].map((ids) => part(trees, ids)) };
}

/** 판의 테두리(가로 −0.5~0.5, 세로 0~1): 위로 갈수록 좁은 여섯 점. 넓은 잎은 셰이더가 위까지 넓게 편다. */
const HULL = [[-0.5, 0], [0.5, 0], [-0.5, 0.34], [0.5, 0.34], [-0.5, 1], [0.5, 1]] as const;
const TAPER = 0.26;

/**
 * 판을 카메라(그림자 패스에서는 해) 쪽으로 세로축 회전시키고, 보는 방위의 그림을 고른다.
 * FOREST_NEAR면 이웃한 두 시점을 섞고, 아니면 가장 가까운 시점 하나만 쓴다.
 */
const VERTEX = /* glsl */ `
attribute vec4 aSpot;
attribute vec4 aTree;
attribute vec4 aLit;
uniform vec4 uKind[${FOREST_KINDS.length}];
uniform vec3 uSunPick;
varying vec3 vTreeAt;
varying vec4 vTreeAz;
/** 해가 닿는 정도 · 무작위 · 나무 안에서의 높이(0 밑동 ~ 1 꼭대기). */
varying vec3 vTreeSun;
#ifdef FOREST_NEAR
varying vec4 vTreeNext;
#endif
vec3 tTo;
vec3 tRight;
vec2 frameAt(float k, vec4 kind, vec2 local) {
  return (vec2(mod(k, kind.y), floor(k / kind.y)) + local) / kind.yz;
}
vec3 plantTree() {
  // 정사영(해 그림자) 카메라는 보는 방향, 원근 카메라는 카메라 위치 쪽.
  tTo = projectionMatrix[3][3] > 0.5 ? vec3(viewMatrix[0][2], viewMatrix[1][2], viewMatrix[2][2]) : cameraPosition - aSpot.xyz;
  tTo.y = 0.0;
  float len = length(tTo);
  tTo = len > 1e-4 ? tTo / len : vec3(0.0, 0.0, 1.0);
  tRight = vec3(tTo.z, 0.0, -tTo.x);
  float layer = floor(aTree.y * 255.0 + 0.5);
  vec4 kind = uKind[int(layer)];
  float slim = layer > ${(FOREST_KINDS.length - 1.5).toFixed(1)} ? 1.0 : mix(1.0, ${TAPER.toFixed(2)}, step(0.9, position.y));
  vec2 p = vec2(position.x * slim, position.y);
  float yaw = aTree.x * 6.28318531;
  float f = fract((atan(tTo.x, tTo.z) - yaw) / 6.28318531) * kind.x;
  vec2 local = vec2(p.x + 0.5, 1.0 - p.y);
  #ifdef FOREST_NEAR
    float k0 = min(floor(f), kind.x - 1.0);
    float k1 = mod(k0 + 1.0, kind.x);
    vTreeNext = vec4(frameAt(k1, kind, local), f - k0, 0.0);
    float a1 = k1 / kind.x * 6.28318531 + yaw;
  #else
    float k0 = mod(floor(f + 0.5), kind.x);
    float a1 = 0.0;
  #endif
  float a0 = k0 / kind.x * 6.28318531 + yaw;
  vTreeAt = vec3(frameAt(k0, kind, local), layer);
  vTreeAz = vec4(cos(a0), sin(a0), cos(a1), sin(a1));
  vTreeSun = vec3(dot(aLit.xyz, uSunPick), aTree.w, p.y);
  vec3 at = aSpot.xyz + tRight * (p.x * aSpot.w * kind.w * aTree.z * 1.9922) + vec3(0.0, p.y * aSpot.w, 0.0);
  #ifdef FOREST_NEAR
    // 바람: 위로 갈수록 크게, 나무마다 다른 위상(그림자도 같이 흔들린다).
    float sway = (sin(uTime * 1.3 + aTree.w * 37.0) * 0.65 + sin(uTime * 2.9 + aTree.w * 91.0) * 0.35) * 0.004 * p.y * p.y * aSpot.w;
    at.xz += vec2(0.8, 0.6) * sway;
  #endif
  return at;
}
`;

const COLOR = impostorColor(LAYER.width, LAYER.height);

/** 바탕색(잎은 나무마다 색 조금씩) · 노멀 · 하늘이 보이는 정도 · 눈 · 젖음. 알파를 다 거른 뒤에 노멀을 읽는다. */
const SURFACE = /* glsl */ `
vec4 tC = treeColor();
diffuseColor.a = tC.a;
`;
const SHADE = /* glsl */ `
{
  vec4 tN = texture(uTreeNormal, vTreeAt);
  tNW = frameToWorld(octDecode(tN.rg * 2.0 - 1.0), vTreeAz.xy);
  float open = tN.b;
  #ifdef FOREST_NEAR
    vec4 tM = texture(uTreeNormal, vec3(vTreeNext.xy, vTreeAt.z));
    tNW = mix(tNW, frameToWorld(octDecode(tM.rg * 2.0 - 1.0), vTreeAz.zw), vTreeNext.z);
    open = mix(open, tM.b, vTreeNext.z);
  #endif
  tNW = normalize(tNW);
  // 잎은 초록(G > R), 줄기·가지는 갈색·회색.
  tLeaf = smoothstep(0.9, 1.06, tC.g / max(tC.r, 1e-3));
  // 구운 값은 잎 속이라 대부분 0.1~0.4에 몰려 있다 → 겉잎이 1이 되게 편다.
  open = min(1.0, open * 2.2);
  tOpen = mix(uTreeTune.x, 1.0, pow(open, uTreeTune.y));
  float s = vTreeSun.y;
  vec3 tint = vec3(0.80 + 0.34 * fract(s * 7.31), 0.90 + 0.16 * fract(s * 3.17), 0.78 + 0.34 * fract(s * 5.13));
  // 원본 잎은 여름 잎의 밝은 초록 → 가문비나무의 짙고 푸른 초록으로.
  vec3 deep = vTreeAt.z > ${(FOREST_KINDS.length - 1.5).toFixed(1)} ? vec3(0.74, 0.92, 0.8) : uTreeDeep;
  // 눈 오는 날의 넓은 잎은 마른 갈색이다.
  if (vTreeAt.z > ${(FOREST_KINDS.length - 1.5).toFixed(1)}) deep = mix(deep, vec3(1.12, 0.68, 0.72), uSnow);
  diffuseColor.rgb = tC.rgb * mix(vec3(1.0), tint * deep, tLeaf) * (1.0 - uWetness * 0.25);
  // 눈은 위를 보는 겉가지에만: 가지 속과 처진 잎은 짙은 채로 남아 나무가 하늘에 묻히지 않는다.
  float white = uSnow * smoothstep(-0.05, 0.45, tNW.y) * smoothstep(0.1, 0.6, open) * (1.0 - 0.75 * smoothstep(0.55, 0.95, vTreeSun.z));
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.80, 0.83, 0.88), white * uTreeTune.w);
}
`;

const SUN_PICK: Record<TimeOfDay, [number, number, number]> = { day: [1, 0, 0], sunset: [0, 1, 0], night: [0, 0, 1] };

function createMaterials(veil: VeilUniforms): { near: MeshStandardMaterial; far: MeshStandardMaterial; depth: MeshDepthMaterial; uniforms: ReturnType<typeof uniformsOf> } {
  const uniforms = uniformsOf();
  const make = (near: boolean): MeshStandardMaterial => {
    const m = new MeshStandardMaterial({ color: 0xffffff, roughness: 0.85, metalness: 0, alphaTest: 0.5, alphaToCoverage: true });
    if (near) m.defines = { ...m.defines, FOREST_NEAR: '' };
    // 그림자 패스에서는 해를 향한 판을 그린다(앞면 = 해 쪽).
    m.shadowSide = DoubleSide;
    return patchMaterial(m, {
      key: near ? 'alps-tree-near' : 'alps-tree-far',
      uniforms: { ...uniforms, uTreeSunView: GLOBAL_UNIFORMS.uFogSunDirView },
      vertexHeader: `${VERTEX}uniform vec3 uTreeSunView;`,
      fragmentHeader: `uniform vec4 uTreeTune;\nuniform vec3 uTreeDeep;\n${COLOR}${IMPOSTOR_PARS}`,
      vertexAfter: [
        ['#include <beginnormal_vertex>', 'vec3 tAt = plantTree();\nobjectNormal = tTo;'],
        ['#include <begin_vertex>', 'transformed = tAt;'],
        // 받는 그림자: 해 쪽으로 판 크기의 0.2만큼 당겨 조회 → 자기 그림자 판에 반쪽이 가려지는 줄무늬가 안 생긴다.
        ['#include <worldpos_vertex>', '#if defined( USE_SHADOWMAP )\nworldPosition.xyz += normalize( uTreeSunView * mat3( viewMatrix ) ) * aSpot.w * 0.2;\n#endif'],
      ],
      fragmentAfter: [
        ['#include <color_fragment>', SURFACE],
        ['#include <alphatest_fragment>', SHADE],
        ['#include <normal_fragment_maps>', IMPOSTOR_NORMAL],
        ['#include <aomap_fragment>', IMPOSTOR_OCCLUSION],
        ...(near ? ([['#include <lights_physical_pars_fragment>', impostorDirect()]] as [string, string][]) : []),
      ],
      fragmentReplace: near ? [] : [['#include <lights_fragment_begin>', ''], ['#include <lights_fragment_maps>', IMPOSTOR_FAR_LIGHT], ['#include <lights_fragment_end>', '']],
    });
  };
  const depth = new MeshDepthMaterial();
  depth.defines = { FOREST_NEAR: '' };
  patchMaterial(depth, {
    key: 'alps-tree-depth',
    uniforms,
    vertexHeader: VERTEX,
    fragmentHeader: COLOR,
    vertexAfter: [['#include <begin_vertex>', 'transformed = plantTree();']],
    fragmentAfter: [['#include <map_fragment>', 'if (treeColor().a < 0.5) discard;']],
  });
  return { near: veiled(make(true), veil), far: veiled(make(false), veil), depth, uniforms };
}

function uniformsOf() {
  return {
    uTreeColor: { value: null as unknown },
    uTreeNormal: { value: null as unknown },
    uKind: { value: FOREST_KINDS.map((k) => new Vector4(k.views, k.cols, k.rows, k.aspect)) },
    uSunPick: { value: new Vector3(1, 0, 0) },
    /** 가장 깊은 곳의 하늘 · 그 곡선 · 비치는 잎 · 얹힌 눈의 양. */
    uTreeTune: { value: new Vector4(0.3, 0.8, 0.28, 0.85) },
    uTreeDeep: { value: new Vector3(0.62, 0.74, 0.86) },
  };
}

/** 골짜기의 숲: 실제 나무 자리마다 구운 그림 판 한 장. 그림과 자리가 다 온 뒤에 붙인다. */
export class Forest {
  readonly group = new Group();
  private readonly materials: ReturnType<typeof createMaterials>;
  private readonly renderer: WebGLRenderer;
  private readonly density: number;
  private readonly owned: { dispose(): void }[] = [];
  private dead = false;

  constructor(renderer: WebGLRenderer, density: number, veil: VeilUniforms) {
    this.materials = createMaterials(veil);
    this.renderer = renderer;
    this.density = density;
    this.group.name = 'forest';
  }

  async load(signal?: AbortSignal): Promise<void> {
    const pool = new AtlasPool(4, signal);
    try {
      const [bytes, color, normal] = await Promise.all([
        fetch(alpsUrl('trees.bin'), { signal }).then(async (r) => {
          if (!r.ok) throw new Error(`trees.bin: ${r.status}`);
          return new Uint8Array(await r.arrayBuffer());
        }),
        impostorAtlas(this.renderer, pool, 'color', FOREST_KINDS.map((_, k) => alpsUrl(`tree_${k}_color.webp`)), LAYER.width, LAYER.height),
        impostorAtlas(this.renderer, pool, 'normal', FOREST_KINDS.map((_, k) => alpsUrl(`tree_${k}_normal.webp`)), LAYER.width / 2, LAYER.height / 2),
      ]);
      this.owned.push(color, normal);
      if (this.dead) {
        this.dispose();
        return;
      }
      this.materials.uniforms.uTreeColor.value = color;
      this.materials.uniforms.uTreeNormal.value = normal;
      const { near, far } = plantForest(unpackTrees(bytes, spotsJson.box), spotsJson.within, this.density);
      if (near.count > 0) {
        const mesh = this.plant(near, this.materials.near);
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        mesh.customDepthMaterial = this.materials.depth;
      }
      for (const p of far) this.plant(p, this.materials.far);
    } finally {
      pool.close();
    }
  }

  relight(time: TimeOfDay): void {
    this.materials.uniforms.uSunPick.value.fromArray(SUN_PICK[time]);
  }

  private plant(p: ForestPart, material: Material): Mesh {
    const g = new InstancedBufferGeometry();
    g.instanceCount = p.count;
    g.setAttribute('position', new Float32BufferAttribute(HULL.flatMap(([x, y]) => [x, y, 0]), 3));
    g.setAttribute('normal', new BufferAttribute(new Int8Array(HULL.length * 3).map((_, k) => (k % 3 === 2 ? 127 : 0)), 3, true));
    g.setIndex([0, 1, 2, 2, 1, 3, 2, 3, 4, 4, 3, 5]);
    g.setAttribute('aSpot', new InstancedBufferAttribute(p.spot, 4));
    g.setAttribute('aTree', new InstancedBufferAttribute(p.tree, 4, true));
    g.setAttribute('aLit', new InstancedBufferAttribute(p.lit, 4, true));
    g.boundingSphere = new Sphere(new Vector3(p.sphere[0], p.sphere[1], p.sphere[2]), p.sphere[3]);
    const mesh = new Mesh(g, material);
    mesh.name = 'trees';
    mesh.matrixAutoUpdate = false;
    // 땅보다 먼저: 나무에 가려진 땅의 비싼 픽셀을 깊이 시험이 건너뛴다.
    mesh.renderOrder = 0.5;
    mesh.userData['probeWorthy'] = false;
    this.owned.push(g);
    this.group.add(mesh);
    return mesh;
  }

  dispose(): void {
    this.dead = true;
    for (const d of this.owned) d.dispose();
    this.owned.length = 0;
    this.materials.near.dispose();
    this.materials.far.dispose();
    this.materials.depth.dispose();
  }
}
