import {
  AdditiveBlending,
  BatchedMesh,
  DoubleSide,
  Float32BufferAttribute,
  Group,
  InstancedMesh,
  Matrix4,
  MeshBasicMaterial,
  MeshStandardMaterial,
  PlaneGeometry,
  Quaternion,
  Vector3,
  type BufferGeometry,
  type Camera,
  type DataArrayTexture,
  type Material,
  type Mesh,
  type Scene,
  type WebGLRenderer,
} from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { askAgain } from '../../../core/askAgain';
import { assetUrl } from '../../../core/assetUrl';
import type { Conditions } from '../../../data/conditions';
import propMeta from '../../../data/propMeta.json';
import { patchMaterial } from '../../core/materialPatch';
import { sceneLoad } from '../../core/pendingLoads';
import { loadTextureArray } from '../../core/textureArray';
import { GLOW, binGeometry, bollardGeometry, signGeometry, soilGeometry, trafficLightGeometry, type PropLayers } from './propGeometry';
import type { PropKind, PropSpot } from './propsPlan';

interface ModelMeta {
  file: string;
  tris: number;
  size: [number, number, number];
  lod1: { file: string; tris: number };
}
const META = propMeta as unknown as { layers: string[]; models: Record<string, ModelMeta> };
const LAYER = Object.fromEntries(META.layers.map((k, i) => [k, i])) as Record<string, number>;

/** 이 거리(m) 너머 소품은 그리지 않는다(작은 것일수록 가깝게). */
export const PROP_CULL: Record<PropKind, number> = {
  trafficLight: 380,
  lamp: 280,
  sign: 170,
  bench: 150,
  planter: 130,
  hydrant: 110,
  bin: 110,
  bollard: 100,
};
/** 이 거리(m)부터 줄인 모델(LOD1)로 바꾼다. 직접 만든 소품은 처음부터 가벼워 한 단계뿐. */
const PROP_LOD: Record<PropKind, number> = {
  trafficLight: Infinity,
  lamp: 45,
  sign: Infinity,
  bench: 30,
  planter: 25,
  hydrant: 22,
  bin: Infinity,
  bollard: Infinity,
};
const FOLIAGE_CULL = 100;
const FOLIAGE_LOD = 18;

/** 화분 변형별 흙 높이·안쪽 크기와 심을 고사리(모델, 로컬 x, 배율). */
const PLANTERS: { model: string; soil: [number, number, number]; ferns: [string, number, number][] }[] = [
  { model: 'planter_1', soil: [0.79, 0.29, 0.35], ferns: [['fern_a', 0, 0.95]] },
  { model: 'planter_2', soil: [1.13, 0.35, 0.38], ferns: [['fern_a', -0.3, 0.9], ['fern_d', 0.32, 1]] },
  { model: 'planter_3', soil: [0.79, 0.54, 0.79], ferns: [['fern_b', 0, 0.72]] },
];

const VERTEX_HEADER = /* glsl */ `
attribute vec2 aProp;
varying vec2 vPropUv;
flat varying float vPropLayer;
flat varying float vPropGlow;
flat varying float vPropSeed;
`;

const VERTEX = /* glsl */ `
vPropUv = uv;
vPropLayer = aProp.x;
vPropGlow = aProp.y;
#ifdef USE_BATCHING
  vPropSeed = fract(sin(dot(batchingMatrix[3].xz, vec2(12.9898, 78.233))) * 43758.5453);
#else
  vPropSeed = 0.0;
#endif
`;

const FRAGMENT_HEADER = /* glsl */ `
uniform highp sampler2DArray uPropColor;
uniform highp sampler2DArray uPropNormal;
uniform highp sampler2DArray uPropOrm;
varying vec2 vPropUv;
flat varying float vPropLayer;
flat varying float vPropGlow;
flat varying float vPropSeed;
`;

/**
 * 소품 재질: 층 번호(aProp.x)로 텍스처 배열(색·노멀·ORM)에서 골라 쓰고, 빛 채널(aProp.y)로
 * 보도 가로등(밤에만)·신호 렌즈(빨강→초록→노랑 순환)·보행 신호를 밝힌다. 젖으면 어둡고 매끈해지고, 눈은 윗면에 쌓인다.
 */
function createPropMaterial(color: DataArrayTexture, normal: DataArrayTexture, orm: DataArrayTexture, foliage: boolean): MeshStandardMaterial {
  const m = new MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 1 });
  if (foliage) {
    m.alphaTest = 0.45;
    m.alphaToCoverage = true;
    m.side = DoubleSide;
    m.metalness = 0;
  }
  return patchMaterial(m, {
    key: foliage ? 'apex-props-foliage' : 'apex-props',
    uniforms: { uPropColor: { value: color }, uPropNormal: { value: normal }, uPropOrm: { value: orm } },
    vertexHeader: VERTEX_HEADER,
    vertexAfter: [['#include <batching_vertex>', VERTEX]],
    fragmentHeader: FRAGMENT_HEADER,
    fragmentAfter: [
      [
        '#include <color_fragment>',
        /* glsl */ `
// 빛 채널: 1 보도 가로등, 2·3·4 신호 렌즈(빨강·노랑·초록), 5 보행 신호.
float propCh = floor(vPropGlow + 0.5);
// 신호 렌즈·보행 신호는 사진 대신 정점 색(색유리)으로.
float propLens = step(1.5, propCh);
// 20초 주기: 초록 45% → 노랑 10% → 빨강 45%. 교차로마다 위상이 다르다.
float propPh = fract(uTime / 20.0 + vPropSeed);
float propGreen = step(propPh, 0.45);
float propRed = step(0.55, propPh);
float propLit = propCh < 1.5 ? 0.0 : propCh < 2.5 ? propRed : propCh < 3.5 ? 1.0 - propGreen - propRed : propCh < 4.5 ? propGreen : 1.0;
vec4 propTex = texture(uPropColor, vec3(vPropUv, vPropLayer));
// 켜진 렌즈는 반사·확산을 빼고 빛만 남긴다(하늘 반사가 섞이면 톤매핑 뒤 빨강이 분홍빛으로 바랜다).
diffuseColor.rgb *= mix(propTex.rgb, vec3(1.0), propLens) * (1.0 - propLit);
diffuseColor.a *= propTex.a;
float propUp = dot(normalize(vNormal), normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz));
float propSnow = uSnow * smoothstep(0.45, 0.85, propUp) * (1.0 - propLens);
diffuseColor.rgb *= 1.0 - uWetness * 0.3;
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.86, 0.88, 0.92), propSnow);
`,
      ],
      [
        '#include <roughnessmap_fragment>',
        /* glsl */ `
vec3 propOrm = texture(uPropOrm, vec3(vPropUv, vPropLayer)).rgb;
roughnessFactor *= mix(propOrm.g, 0.1, propLens);
roughnessFactor = mix(roughnessFactor, 0.16, uWetness * 0.7 * (1.0 - propSnow));
roughnessFactor = mix(roughnessFactor, 0.9, propSnow);
`,
      ],
      ['#include <metalnessmap_fragment>', 'metalnessFactor *= mix(propOrm.b, 0.0, propLens) * (1.0 - propSnow);'],
      [
        '#include <normal_fragment_maps>',
        /* glsl */ `
{
  vec3 pn = texture(uPropNormal, vec3(vPropUv, vPropLayer)).xyz * 2.0 - 1.0;
  pn.xy *= (1.0 - propLens) * (1.0 - propSnow * 0.7);
  vec3 q0 = dFdx(-vViewPosition);
  vec3 q1 = dFdy(-vViewPosition);
  vec2 st0 = dFdx(vPropUv);
  vec2 st1 = dFdy(vPropUv);
  vec3 q1perp = cross(q1, normal);
  vec3 q0perp = cross(normal, q0);
  vec3 pT = q1perp * st0.x + q0perp * st1.x;
  vec3 pB = q1perp * st0.y + q0perp * st1.y;
  float pDet = max(dot(pT, pT), dot(pB, pB));
  float pScale = pDet == 0.0 ? 0.0 : inversesqrt(pDet);
  normal = normalize(mat3(pT * pScale, pB * pScale, normal) * pn);
}
`,
      ],
      [
        '#include <emissivemap_fragment>',
        /* glsl */ `
{
  vec3 propGlow = vec3(0.0);
  if (propCh > 0.5 && propCh < 1.5) {
    propGlow = vec3(1.0, 0.68, 0.38) * 3.6 * uStreetLights;
  } else if (propCh > 1.5) {
    // 순한 원색. 낮·노을에는 세기 1.3 이하(ACES가 센 빨강을 주황으로 바래게 하므로),
    // 밤에만 크게 올려 블룸 문턱을 넘긴다: 사진처럼 가운데는 하얗게 타고 둘레로 빨간 빛이 번진다.
    vec3 c = propCh < 2.5 ? vec3(1.0, 0.0, 0.0) : propCh < 3.5 ? vec3(1.0, 0.3, 0.0) : propCh < 4.5 ? vec3(0.0, 1.0, 0.45) : mix(vec3(1.0, 0.33, 0.04), vec3(0.75, 0.8, 0.9), propRed) * 0.7;
    propGlow = c * propLit * (1.3 + 4.7 * smoothstep(0.7, 1.0, uStreetLights));
  }
  totalEmissiveRadiance += propGlow;
}
`,
      ],
      [
        '#include <aomap_fragment>',
        /* glsl */ `
float propAo = mix(1.0, propOrm.r, 0.9);
reflectedLight.indirectDiffuse *= propAo;
reflectedLight.indirectSpecular *= propAo * (1.0 - propLit);
reflectedLight.directSpecular *= 1.0 - propLit;
`,
      ],
    ],
  });
}

const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);

/** 압축(양자화) 속성을 실수 배열로 바꾼다(위치를 구워 넣으면 범위를 넘어 잘리므로). */
function toFloat(g: BufferGeometry): BufferGeometry {
  for (const [name, attr] of Object.entries(g.attributes)) {
    if (attr.array instanceof Float32Array && !attr.normalized && !(attr as { isInterleavedBufferAttribute?: boolean }).isInterleavedBufferAttribute) continue;
    const n = attr.count;
    const size = attr.itemSize;
    const out = new Float32Array(n * size);
    for (let i = 0; i < n; i++) {
      out[i * size] = attr.getX(i);
      if (size > 1) out[i * size + 1] = attr.getY(i);
      if (size > 2) out[i * size + 2] = attr.getZ(i);
      if (size > 3) out[i * size + 3] = attr.getW(i);
    }
    g.setAttribute(name, new Float32BufferAttribute(out, size));
  }
  return g;
}

/**
 * GLB 한 개 → 배치용 지오메트리 하나. 재질 이름이 텍스처 층 이름이고 '#glow'가 붙으면 보도 가로등 불빛.
 * glTF uv는 v가 아래로 가므로 텍스처 배열(v=1이 그림 위)에 맞게 뒤집는다.
 */
async function loadModel(url: string): Promise<BufferGeometry> {
  const gltf = await askAgain(() => loader.loadAsync(url));
  gltf.scene.updateMatrixWorld(true);
  const parts: BufferGeometry[] = [];
  gltf.scene.traverse((o) => {
    const mesh = o as Mesh;
    if (!mesh.isMesh) return;
    const mat = mesh.material as Material;
    const [layerName, flag] = mat.name.split('#');
    const layer = LAYER[layerName ?? ''];
    if (layer === undefined) throw new Error(`streetProps: 모르는 층 '${mat.name}' (${url})`);
    const g = toFloat(mesh.geometry.clone()).applyMatrix4(mesh.matrixWorld);
    for (const name of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(name)) g.deleteAttribute(name);
    const n = g.getAttribute('position').count;
    const uv = g.getAttribute('uv');
    for (let i = 0; i < n; i++) uv.setY(i, 1 - uv.getY(i));
    g.setAttribute('color', new Float32BufferAttribute(new Float32Array(n * 3).fill(1), 3));
    const prop = new Float32Array(n * 2);
    for (let i = 0; i < n; i++) {
      prop[i * 2] = layer;
      prop[i * 2 + 1] = flag === 'glow' ? GLOW.lamp : GLOW.none;
    }
    g.setAttribute('aProp', new Float32BufferAttribute(prop, 2));
    if (!g.index) g.setIndex(Array.from({ length: n }, (_, i) => i));
    parts.push(g);
  });
  gltf.scene.traverse((o) => (o as Mesh).geometry?.dispose());
  const merged = parts.length === 1 ? parts[0]! : mergeGeometries(parts, false);
  if (!merged) throw new Error(`streetProps: 병합 실패 ${url}`);
  merged.computeBoundingSphere();
  return merged;
}

const m4 = new Matrix4();
const q = new Quaternion();
const v = new Vector3();
const sc = new Vector3();
const UP = new Vector3(0, 1, 0);

/** 소품 모양 한 가지: 가까이 쓸 지오메트리와 멀리 쓸 지오메트리(없으면 같은 것). */
interface Shape {
  near: BufferGeometry;
  far: BufferGeometry;
}

/** 카메라 위치에 따라 소품마다 보일지·어느 단계 모델을 쓸지 정한다(순수 함수, 바뀐 것만 알려 준다). */
export function lodLevel(dx: number, dz: number, cull: number, lod: number): 0 | 1 | 2 {
  const d2 = dx * dx + dz * dz;
  if (d2 >= cull * cull) return 2;
  return d2 < lod * lod ? 0 : 1;
}

/**
 * 거리로 거르는 배치 메시: 그리기 1번(+그림자 1번)에 모든 소품. 시야 밖은 three가 물체마다 거르고,
 * 카메라가 3m 넘게 움직일 때마다 여기서 먼 소품은 숨기고(cull), 중간 거리는 줄인 모델(LOD1)로 바꾼다.
 */
class PropBatch extends BatchedMesh {
  private readonly px: Float32Array;
  private readonly pz: Float32Array;
  private readonly cull: Float32Array;
  private readonly lod: Float32Array;
  private readonly nearId: Int32Array;
  private readonly farId: Int32Array;
  /** 0 가까이, 1 멀리, 2 숨김. */
  private readonly level: Uint8Array;
  private lastX = Infinity;
  private lastZ = Infinity;

  constructor(count: number, vertices: number, indices: number, material: Material) {
    super(count, vertices, indices, material);
    this.px = new Float32Array(count);
    this.pz = new Float32Array(count);
    this.cull = new Float32Array(count);
    this.lod = new Float32Array(count);
    this.nearId = new Int32Array(count);
    this.farId = new Int32Array(count);
    this.level = new Uint8Array(count);
  }

  place(near: number, far: number, x: number, y: number, z: number, yaw: number, scale: number, cull: number, lod: number): void {
    const id = this.addInstance(near);
    q.setFromAxisAngle(UP, yaw);
    m4.compose(v.set(x, y, z), q, sc.set(scale, scale, scale));
    this.setMatrixAt(id, m4);
    this.px[id] = x;
    this.pz[id] = z;
    this.cull[id] = cull;
    this.lod[id] = lod;
    this.nearId[id] = near;
    this.farId[id] = far;
  }

  override onBeforeRender(renderer: WebGLRenderer, scene: Scene, camera: Camera, geometry: BufferGeometry, material: Material, group: Group): void {
    // 그림자 카메라(직교)로 불릴 때는 판정을 바꾸지 않는다(본 카메라 기준 결과를 그대로 쓴다).
    if ((camera as { isPerspectiveCamera?: boolean }).isPerspectiveCamera) {
      const cx = camera.matrixWorld.elements[12]!;
      const cz = camera.matrixWorld.elements[14]!;
      if ((cx - this.lastX) ** 2 + (cz - this.lastZ) ** 2 > 9) {
        this.lastX = cx;
        this.lastZ = cz;
        for (let i = 0; i < this.instanceCount; i++) {
          const lv = lodLevel(this.px[i]! - cx, this.pz[i]! - cz, this.cull[i]!, this.lod[i]!);
          const was = this.level[i]!;
          if (lv === was) continue;
          this.level[i] = lv;
          if ((lv === 2) !== (was === 2)) this.setVisibleAt(i, lv !== 2);
          if (lv !== 2) this.setGeometryIdAt(i, lv === 0 ? this.nearId[i]! : this.farId[i]!);
        }
      }
    }
    super.onBeforeRender(renderer, scene, camera, geometry, material, group);
  }
}

function batchOf(shapes: readonly Shape[], count: number, material: Material): { batch: PropBatch; ids: Map<BufferGeometry, number> } {
  const geos = [...new Set(shapes.flatMap((s) => [s.near, s.far]))];
  let vertices = 0;
  let indices = 0;
  for (const g of geos) {
    vertices += g.getAttribute('position').count;
    indices += g.index!.count;
  }
  const batch = new PropBatch(Math.max(1, count), Math.max(3, vertices), Math.max(3, indices), material);
  const ids = new Map(geos.map((g) => [g, batch.addGeometry(g)]));
  return { batch, ids };
}

export interface StreetProps {
  group: Group;
  /** 모델·텍스처를 다 받고 배치를 만든 뒤 끝난다. */
  ready: Promise<void>;
  /** 밤에만 가로등 불빛 웅덩이를 그린다(낮에는 그리기 횟수를 쓰지 않게 숨긴다). */
  applyConditions(c: Conditions): void;
  dispose(): void;
}

/** 불빛 웅덩이 판 한 변(m). 가로등은 판 가운데에서 도로 쪽(+Z)으로 POOL_SHIFT만큼. */
const POOL_SIZE = 7;
const POOL_SHIFT = 0.8;

/**
 * 보도 가로등 아래 바닥에 번지는 불빛: 가산 혼합 판(인스턴스 1회 그리기). 광원을 늘리지 않고 밤 보도를 밝힌다.
 * 벽 너머(도로 쪽)로는 번지지 않게 가로등 기준 1.2m(벽 바깥면)에서 잘라 낸다.
 */
function lampPools(lamps: readonly PropSpot[]): InstancedMesh {
  const geo = new PlaneGeometry(POOL_SIZE, POOL_SIZE).rotateX(-Math.PI / 2);
  const mat = new MeshBasicMaterial({ color: 0xffb46e, transparent: true, depthWrite: false, blending: AdditiveBlending, fog: false });
  mat.polygonOffset = true;
  mat.polygonOffsetFactor = -2;
  mat.polygonOffsetUnits = -2;
  patchMaterial(mat, {
    key: 'apex-lamp-pool',
    vertexHeader: 'varying vec2 vPoolUv;',
    vertexAfter: [['#include <begin_vertex>', 'vPoolUv = uv;']],
    fragmentHeader: 'varying vec2 vPoolUv;',
    fragmentAfter: [
      [
        '#include <color_fragment>',
        /* glsl */ `
vec2 pl = vec2(vPoolUv.x - 0.5, 0.5 - vPoolUv.y) * ${POOL_SIZE.toFixed(1)};
vec2 pd = pl - vec2(0.0, ${POOL_SHIFT.toFixed(2)});
float pool = exp(-dot(pd, pd) / 4.5) * (1.0 - smoothstep(1.5, 2.0, pl.y));
diffuseColor.a = pool * uStreetLights * 0.55;
`,
      ],
    ],
  });
  const mesh = new InstancedMesh(geo, mat, Math.max(1, lamps.length));
  lamps.forEach((l, i) => {
    q.setFromAxisAngle(UP, l.yaw);
    m4.compose(v.set(l.x - Math.sin(l.yaw) * POOL_SHIFT, l.y + 0.05, l.z - Math.cos(l.yaw) * POOL_SHIFT), q, sc.set(1, 1, 1));
    mesh.setMatrixAt(i, m4);
  });
  mesh.count = lamps.length;
  mesh.computeBoundingSphere();
  mesh.name = 'street-props:lamp-pools';
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.renderOrder = 2;
  mesh.visible = false;
  return mesh;
}

/**
 * 보도 소품(신호등·가로등·벤치·화분·소화전·볼라드·휴지통·표지판)을 배치 메시 두 개(불투명 + 잎)로 그린다.
 * 그리기 횟수: 불투명 1 + 그림자 1 + 잎 1, 밤에는 가로등 불빛 웅덩이 1이 더해진다.
 */
export function buildStreetProps(spots: readonly PropSpot[]): StreetProps {
  const group = new Group();
  group.name = 'street-props';
  const owned: { dispose(): void }[] = [];
  let disposed = false;
  const pools = lampPools(spots.filter((p) => p.kind === 'lamp'));
  group.add(pools);
  owned.push(pools.geometry, pools.material as Material, pools);

  const ready = sceneLoad((async () => {
    if (!spots.length) return;
    const url = (file: string) => assetUrl(`assets/props/${file}`);
    const tex = (map: string) => META.layers.map((k) => url(`tex/${k}_${map}.webp`));
    const load = async (key: string, m: ModelMeta) => [key, { near: await loadModel(url(m.file)), far: await loadModel(url(m.lod1.file)) }] as const;
    const [color, normal, orm, ...models] = await Promise.all([
      loadTextureArray(tex('color'), 512, true),
      loadTextureArray(tex('normal'), 512, false),
      loadTextureArray(tex('orm'), 256, false),
      ...Object.entries(META.models).map(([key, m]) => load(key, m)),
    ]);
    const model = Object.fromEntries(models as (readonly [string, Shape])[]);
    const allGeos = () => [...new Set(Object.values(model).flatMap((s) => [s.near, s.far]))];
    if (disposed) {
      for (const g of allGeos()) g.dispose();
      color.dispose();
      normal.dispose();
      orm.dispose();
      return;
    }
    const layers: PropLayers = { powder: LAYER['powder']!, paint: LAYER['paint']!, galv: LAYER['galv']!, soil: LAYER['soil']!, sign: LAYER['sign']! };
    const withSoil = (g: BufferGeometry, soil: [number, number, number]) => {
      const s = soilGeometry(soil[0], soil[1], soil[2], layers);
      const m = mergeGeometries([g, s], false)!;
      s.dispose();
      m.computeBoundingSphere();
      return m;
    };
    const one = (g: BufferGeometry): Shape => ({ near: g, far: g });
    const shapes: Record<PropKind, Shape[]> = {
      trafficLight: [one(trafficLightGeometry(false, layers)), one(trafficLightGeometry(true, layers))],
      lamp: [model['lamp']!],
      bench: [model['bench']!],
      planter: PLANTERS.map((p) => ({ near: withSoil(model[p.model]!.near, p.soil), far: withSoil(model[p.model]!.far, p.soil) })),
      hydrant: [model['hydrant_a']!, model['hydrant_b']!],
      bollard: [one(bollardGeometry(layers))],
      bin: [one(binGeometry(layers))],
      sign: [one(signGeometry(layers))],
    };
    const solidMat = createPropMaterial(color, normal, orm, false);
    const leafMat = createPropMaterial(color, normal, orm, true);
    owned.push(color, normal, orm, solidMat, leafMat);

    // 불투명 소품
    const solid = batchOf(Object.values(shapes).flat(), spots.length, solidMat);
    for (const p of spots) {
      const variants = shapes[p.kind];
      const s = variants[Math.min(p.variant, variants.length - 1)]!;
      solid.batch.place(solid.ids.get(s.near)!, solid.ids.get(s.far)!, p.x, p.y, p.z, p.yaw, 1, PROP_CULL[p.kind], PROP_LOD[p.kind]);
    }
    solid.batch.name = 'street-props:solid';
    solid.batch.castShadow = true;
    solid.batch.receiveShadow = true;
    group.add(solid.batch);
    owned.push(solid.batch);

    // 화분 고사리(알파 잘라내기, 그림자 없음)
    const fernSpots = spots.filter((p) => p.kind === 'planter');
    const fernCount = fernSpots.reduce((a, p) => a + PLANTERS[Math.min(p.variant, 2)]!.ferns.length, 0);
    const leaves = batchOf(['fern_a', 'fern_b', 'fern_d'].map((k) => model[k]!), fernCount, leafMat);
    for (const p of fernSpots) {
      const def = PLANTERS[Math.min(p.variant, 2)]!;
      const cos = Math.cos(p.yaw);
      const sin = Math.sin(p.yaw);
      def.ferns.forEach(([key, lx, s], k) => {
        const turn = (p.x * 12.9898 + p.z * 78.233 + k * 37.7) % (Math.PI * 2);
        const f = model[key]!;
        leaves.batch.place(leaves.ids.get(f.near)!, leaves.ids.get(f.far)!, p.x + cos * lx, p.y + def.soil[2], p.z - sin * lx, turn, s, FOLIAGE_CULL, FOLIAGE_LOD);
      });
    }
    leaves.batch.name = 'street-props:foliage';
    leaves.batch.castShadow = false;
    leaves.batch.receiveShadow = true;
    group.add(leaves.batch);
    owned.push(leaves.batch);
    for (const g of [...allGeos(), ...Object.values(shapes).flatMap((l) => l.flatMap((s) => [s.near, s.far]))]) g.dispose();
  })());

  return {
    group,
    ready,
    applyConditions(c: Conditions) {
      pools.visible = c.streetLights > 0.01;
    },
    dispose() {
      disposed = true;
      for (const o of owned) o.dispose();
    },
  };
}
