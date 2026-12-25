import { BufferAttribute, DoubleSide, Group, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, MeshDepthMaterial, MeshStandardMaterial, Sphere, Vector3, Vector4, type CompressedArrayTexture, type DataArrayTexture, type Material, type WebGLRenderer } from 'three';
import { GLOBAL_UNIFORMS, patchMaterial } from '../../../core/materialPatch';
import { softenHeadlight } from '../../../core/nearLight';
import { AtlasPool } from '../land/atlasPool';
import { IMPOSTOR_FAR_LIGHT, IMPOSTOR_NORMAL, IMPOSTOR_PARS, impostorAtlas, impostorColor, impostorDirect } from '../land/impostor';
import { veiled, type VeilUniforms } from '../land/veil';
import { BRUSH_KINDS, BRUSH_SHEET, type BrushTile } from './brushParts';
import { CANYON_LIGHT_PARS, canyonIndirect, type CanyonLightUniforms } from './light';
import { canyonUrl } from './meta';
import { ROCK_PALE, ROCK_RED } from './rocks';

/**
 * 종마다 잎의 색에 곱하는 값과 빛이 비쳐 드는 정도(실제 사진의 볕 든 덤불에 맞춘 것).
 * 사막의 덤불은 잎이 잘고 회색이라 초록 잎처럼 노랗게 비치지 않는다.
 */
const LOOK: Record<string, readonly [number, number, number, number]> = {
  juniper: [0.8, 0.76, 0.56, 0.4],
  pinyon: [0.98, 0.9, 0.62, 0.4],
  sage: [0.96, 0.87, 0.82, 0.25],
  bursage: [0.88, 0.77, 0.72, 0.2],
  creosote: [1.08, 0.93, 0.8, 0.25],
  rice: [0.98, 0.98, 0.9, 0.3],
  galleta: [0.94, 0.92, 0.82, 0.3],
  rubble: [0, 0, 0, 0],
  block: [0, 0, 0, 0],
  slab: [0, 0, 0, 0],
};
/** 풀(바람에 더 흔들린다)과 바위(흔들리지 않는다)의 종 번호. */
const isKind = (id: string, test: (k: (typeof BRUSH_KINDS)[number]) => boolean): string => BRUSH_KINDS.flatMap((k, i) => (test(k) ? [`${id} == ${i}`] : [])).join(' || ') || 'false';
const GRASS = isKind('id', (k) => k.key === 'rice' || k.key === 'galleta');
const STONE = isKind('id', (k) => k.rock === true);
/** 화면에서 이보다 작아지면(세로 화소, 1080p) 접는다. 멀리서는 땅 그림의 점이 대신한다. */
const LEAST = [1.6, 2.6] as const;
const PIXEL = (60 * Math.PI) / 180 / 1080;

/**
 * 판을 카메라(그림자 패스에서는 해) 쪽으로 세로축 회전시키고, 보는 방위의 그림을 고른다.
 * FOREST_NEAR면 이웃한 두 시점을 섞고, 아니면 가장 가까운 시점 하나만 쓴다.
 */
const VERTEX = /* glsl */ `
attribute vec4 aSpot;
attribute vec4 aPlant;
attribute vec4 aLight;
/** 시점 수 · 한 줄의 칸 수 · 칸의 가로·세로(그림에 견준 몫). */
uniform vec4 uKind[${BRUSH_KINDS.length}];
/** 첫 칸의 위 끝 · 가로 ÷ 세로 · 반 화소. */
uniform vec4 uCell[${BRUSH_KINDS.length}];
varying vec3 vTreeAt;
varying vec4 vTreeAz;
varying vec3 vTreeSun;
varying vec4 vPlant;
#ifdef FOREST_NEAR
varying vec4 vTreeNext;
#endif
vec3 tTo;
vec3 tRight;
vec2 frameAt(float k, vec4 kind, vec4 at, vec2 local) {
  return vec2((mod(k, kind.y) + local.x) * kind.z, at.x + (floor(k / kind.y) + local.y) * kind.w);
}
vec3 plantBush() {
  // 정사영(해 그림자) 카메라는 보는 방향, 원근 카메라는 카메라 위치 쪽.
  bool flat_ = projectionMatrix[3][3] > 0.5;
  tTo = flat_ ? vec3(viewMatrix[0][2], viewMatrix[1][2], viewMatrix[2][2]) : cameraPosition - aSpot.xyz;
  float away = length(tTo);
  tTo.y = 0.0;
  float len = length(tTo);
  tTo = len > 1e-4 ? tTo / len : vec3(0.0, 0.0, 1.0);
  tRight = vec3(tTo.z, 0.0, -tTo.x);
  int id = int(aPlant.y * 255.0 + 0.5);
  vec4 kind = uKind[id];
  vec4 cell = uCell[id];
  float yaw = aPlant.x * 6.28318531;
  float f = fract((atan(tTo.x, tTo.z) - yaw) / 6.28318531) * kind.x;
  vec2 local = mix(cell.zw, 1.0 - cell.zw, vec2(position.x + 0.5, 1.0 - position.y));
  #ifdef FOREST_NEAR
    float k0 = min(floor(f), kind.x - 1.0);
    float k1 = mod(k0 + 1.0, kind.x);
    vTreeNext = vec4(frameAt(k1, kind, cell, local), f - k0, 0.0);
    float a1 = k1 / kind.x * 6.28318531 + yaw;
  #else
    float k0 = mod(floor(f + 0.5), kind.x);
    float a1 = 0.0;
  #endif
  float a0 = k0 / kind.x * 6.28318531 + yaw;
  vTreeAt = vec3(frameAt(k0, kind, cell, local), 0.0);
  vTreeAz = vec4(cos(a0), sin(a0), cos(a1), sin(a1));
  vPlant = vec4(aLight.xyz, float(id));
  // 멀어 점보다 작아지는 것은 땅으로 접어 넣는다.
  float show = flat_ ? 1.0 : smoothstep(${LEAST[0].toFixed(1)}, ${LEAST[1].toFixed(1)}, aSpot.w / max(away, 1.0) / ${PIXEL.toFixed(6)});
  vec3 at = aSpot.xyz + tRight * (position.x * aSpot.w * cell.y * aPlant.z * 1.9922 * show) + vec3(0.0, position.y * aSpot.w * show, 0.0);
  #ifdef FOREST_NEAR
    // 바람: 위로 갈수록 크게, 하나하나 다른 위상(그림자도 같이 흔들린다). 마른 풀이 더 흔들린다.
    float sway = (sin(uTime * 1.9 + aPlant.w * 37.0) * 0.6 + sin(uTime * 4.3 + aPlant.w * 91.0) * 0.4) * (${STONE} ? 0.0 : ${GRASS} ? 0.035 : 0.008) * position.y * position.y * aSpot.w;
    at.xz += vec2(0.8, 0.6) * sway;
  #endif
  return at;
}
`;

const COLOR = impostorColor(BRUSH_SHEET.width, BRUSH_SHEET.height);

const SURFACE = /* glsl */ `
vec4 tC = treeColor();
diffuseColor.a = tC.a;
`;

/** 색 · 노멀 · 하늘이 보이는 정도 · 눈 · 젖음. 알파를 다 거른 뒤에 노멀을 읽는다. */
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
  open = min(1.0, open * 1.9);
  tOpen = mix(uTreeTune.x, 1.0, pow(open, uTreeTune.y));
  int id = int(vPlant.w + 0.5);
  tLeaf = uLook[id].a;
  vec3 tint = uLook[id].rgb * vec3(0.86 + 0.28 * vPlant.y, 0.88 + 0.22 * vPlant.z, 0.84 + 0.3 * fract(vPlant.y * 7.31));
  // 덤불 열에 셋은 마른 회갈색이다(산쑥과 키 작은 덤불).
  float grey = dot(tC.rgb, vec3(0.3, 0.6, 0.1));
  float dry = (id == 2 || id == 3) ? smoothstep(0.66, 0.74, vPlant.z) : 0.0;
  vec3 leaf = mix(tC.rgb * tint, grey * vec3(1.12, 0.98, 0.9), dry * 0.75);
  // 잔가지 사이의 깊은 곳은 어둡다: 멀리서도 속이 찬 조약돌로 보이지 않게.
  diffuseColor.rgb = leaf * mix(0.5, 1.15, smoothstep(0.08, 0.8, open)) * (1.0 - uWetness * 0.35);
  // 작은 바위: 그림에는 밝기만 있다(가운데 값 0.3). 색은 메시로 세운 바위와 같다.
  if (${STONE}) {
    diffuseColor.rgb = canyonWet(mix(vec3(${ROCK_PALE.join(', ')}), vec3(${ROCK_RED.join(', ')}), step(0.6, vPlant.z)) * grey / 0.3 * (0.85 + 0.3 * vPlant.y), 1.0);
    tOpen = mix(0.55, 1.0, smoothstep(0.0, 0.6, vTreeSun.z));
  }
  // 눈은 위를 보는 겉가지에만.
  float white = uSnow * smoothstep(0.0, 0.5, tNW.y) * smoothstep(0.15, 0.7, open);
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.80, 0.83, 0.88), white * uTreeTune.w);
}
`;

const INDIRECT = /* glsl */ `
reflectedLight.indirectDiffuse *= tOpen;
reflectedLight.indirectSpecular *= tOpen * tOpen * 0.4;
reflectedLight.directSpecular *= 0.0;
// 옆을 보는 잎은 절반이 하늘, 절반이 볕 든 붉은 흙을 본다.
${canyonIndirect('(vPlant.x * (0.5 + 0.5 * tNW.y))', 'tNW.y')}
`;

function uniformsOf() {
  const { width, height } = BRUSH_SHEET;
  return {
    uTreeColor: { value: null as unknown },
    uTreeNormal: { value: null as unknown },
    uKind: { value: BRUSH_KINDS.map((k) => new Vector4(k.views, k.cols, k.w / width, k.h / height)) },
    uCell: { value: BRUSH_KINDS.map((k) => new Vector4(k.y / height, k.wide / k.tall, 0.5 / k.w, 0.5 / k.h)) },
    uLook: { value: BRUSH_KINDS.map((k) => new Vector4(...(LOOK[k.key] ?? [1, 1, 1, 0.3]))) },
    /** 가장 깊은 곳의 하늘 · 그 곡선 · 비치는 잎 · 얹힌 눈의 양. */
    uTreeTune: { value: new Vector4(0.34, 0.8, 0.22, 0.8) },
  };
}

function createMaterials(light: CanyonLightUniforms, veil: VeilUniforms) {
  const uniforms = uniformsOf();
  const make = (near: boolean): MeshStandardMaterial => {
    const m = new MeshStandardMaterial({ color: 0xffffff, roughness: 0.9, metalness: 0, alphaTest: 0.5, alphaToCoverage: true });
    if (near) {
      m.defines = { ...m.defines, FOREST_NEAR: '' };
      // 전조등은 먼 노면에 맞춘 세기라, 길가의 덤불이 형광빛으로 뜬다.
      softenHeadlight(m);
    }
    // 그림자 패스에서는 해를 향한 판을 그린다(앞면 = 해 쪽).
    m.shadowSide = DoubleSide;
    return patchMaterial(m, {
      key: near ? 'canyon-brush-near' : 'canyon-brush-far',
      uniforms: { ...uniforms, ...light, uTreeSunView: GLOBAL_UNIFORMS.uFogSunDirView } as unknown as Record<string, { value: unknown }>,
      vertexHeader: `${VERTEX}uniform vec3 uTreeSunView;\n${CANYON_LIGHT_PARS}`,
      fragmentHeader: `uniform vec4 uTreeTune;\nuniform vec4 uLook[${BRUSH_KINDS.length}];\nvarying vec4 vPlant;\n${CANYON_LIGHT_PARS}${COLOR}${IMPOSTOR_PARS}`,
      vertexAfter: [
        ['#include <beginnormal_vertex>', 'vec3 tAt = plantBush();\nobjectNormal = tTo;\nvTreeSun = vec3(canyonSun(tAt + vec3(0.0, 0.4, 0.0)), aPlant.w, position.y);'],
        ['#include <begin_vertex>', 'transformed = tAt;'],
        // 받는 그림자: 해 쪽으로 판 크기의 0.2만큼 당겨 조회 → 자기 그림자 판에 반쪽이 가려지는 줄무늬가 안 생긴다.
        ['#include <worldpos_vertex>', '#if defined( USE_SHADOWMAP )\nworldPosition.xyz += normalize( uTreeSunView * mat3( viewMatrix ) ) * aSpot.w * 0.25;\n#endif'],
      ],
      fragmentAfter: [
        ['#include <color_fragment>', SURFACE],
        ['#include <alphatest_fragment>', SHADE],
        ['#include <normal_fragment_maps>', IMPOSTOR_NORMAL],
        ['#include <aomap_fragment>', INDIRECT],
        ...(near ? ([['#include <lights_physical_pars_fragment>', impostorDirect('pow( tOpen, 2.4 )')]] as [string, string][]) : []),
      ],
      fragmentReplace: near ? [] : [['#include <lights_fragment_begin>', ''], ['#include <lights_fragment_maps>', IMPOSTOR_FAR_LIGHT], ['#include <lights_fragment_end>', '']],
    });
  };
  const depth = new MeshDepthMaterial();
  depth.defines = { FOREST_NEAR: '' };
  patchMaterial(depth, {
    key: 'canyon-brush-depth',
    uniforms,
    vertexHeader: VERTEX,
    fragmentHeader: COLOR,
    vertexAfter: [['#include <begin_vertex>', 'transformed = plantBush();\nvTreeSun = vec3(1.0, aPlant.w, position.y);']],
    fragmentAfter: [['#include <map_fragment>', 'if (treeColor().a < 0.5) discard;']],
  });
  return { near: veiled(make(true), veil), far: veiled(make(false), veil), depth, uniforms };
}

/** 사막의 덤불: 실제 자리마다 구운 그림 판 한 장. */
export class Brush {
  private readonly materials: ReturnType<typeof createMaterials>;
  private readonly renderer: WebGLRenderer;
  private readonly owned: { dispose(): void }[] = [];
  private dead = false;

  constructor(renderer: WebGLRenderer, light: CanyonLightUniforms, veil: VeilUniforms) {
    this.renderer = renderer;
    this.materials = createMaterials(light, veil);
  }

  async load(signal?: AbortSignal): Promise<void> {
    const pool = new AtlasPool(2, signal);
    const { width, height } = BRUSH_SHEET;
    try {
      const [color, normal] = await Promise.all([
        impostorAtlas(this.renderer, pool, 'color', [canyonUrl('brush_color.webp')], width, height),
        impostorAtlas(this.renderer, pool, 'normal', [canyonUrl('brush_normal.webp')], width / 2, height / 2),
      ]);
      this.keep(color, normal);
      this.materials.uniforms.uTreeColor.value = color;
      this.materials.uniforms.uTreeNormal.value = normal;
    } finally {
      pool.close();
    }
  }

  /** 자리 묶음마다 메시 하나. 버린 뒤에 오면 비어 있다. */
  plant(tiles: readonly BrushTile[]): Group {
    const group = new Group();
    group.name = 'brush';
    if (this.dead) return group;
    const quad = new BufferAttribute(new Float32Array([-0.5, 0, 0, 0.5, 0, 0, -0.5, 1, 0, 0.5, 1, 0]), 3);
    const face = new BufferAttribute(new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]), 3);
    for (const t of tiles) {
      const g = new InstancedBufferGeometry();
      g.instanceCount = t.count;
      g.setAttribute('position', quad);
      g.setAttribute('normal', face);
      g.setIndex([0, 1, 2, 2, 1, 3]);
      g.setAttribute('aSpot', new InstancedBufferAttribute(t.spot, 4));
      g.setAttribute('aPlant', new InstancedBufferAttribute(t.plant, 4, true));
      g.setAttribute('aLight', new InstancedBufferAttribute(t.light, 4, true));
      g.boundingSphere = new Sphere(new Vector3(t.sphere[0], t.sphere[1], t.sphere[2]), t.sphere[3]);
      const mesh = new Mesh(g, (t.near ? this.materials.near : this.materials.far) as Material);
      mesh.name = 'bushes';
      mesh.matrixAutoUpdate = false;
      // 땅보다 먼저: 덤불에 가려진 땅의 비싼 픽셀을 깊이 시험이 건너뛴다.
      mesh.renderOrder = 0.5;
      mesh.userData['probeWorthy'] = false;
      if (t.near) {
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        mesh.customDepthMaterial = this.materials.depth;
      }
      this.owned.push(g);
      group.add(mesh);
    }
    return group;
  }

  private keep(...textures: (CompressedArrayTexture | DataArrayTexture)[]): void {
    if (this.dead) for (const t of textures) t.dispose();
    else this.owned.push(...textures);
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
