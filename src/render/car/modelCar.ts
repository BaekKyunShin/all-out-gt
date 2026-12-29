import {
  Box3,
  Color,
  Group,
  Float32BufferAttribute,
  Matrix4,
  type BufferGeometry,
  Mesh,
  MeshBasicMaterial,
  MeshDepthMaterial,
  PlaneGeometry,
  Vector2,
  Vector3,
  type Material,
  type MeshPhysicalMaterial,
  type MeshStandardMaterial,
  type Object3D,
  type Texture,
  type WebGLProgramParametersWithUniforms,
} from 'three';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { Breather } from '../../core/breather';
import { stockPaint } from '../../data/stockPaints';
import type { CarSpec } from '../../sim/vehicle/types';
import { fetchPacked } from '../core/packed';
import { averageColor, type Pixels } from './averageColor';
import type { BodyLights } from './bodyMaterial';
import { bodyFrame, type WheelPlacement } from './bodyGeometry';
import { applyEnvironment, contactShadowTexture, type CarModel } from './buildCar';
import { CONTACT_SHADE, SHADE_MARGIN } from './contactShade';
import {
  bakeLampSide,
  bakeWheelRadial,
  classifyMaterial,
  createLampUniforms,
  isInvisible,
  isRubber,
  lampLevels,
  lensKindAt,
  materialInfo,
  tuneMaterial,
  type KindRules,
  type LampUniforms,
  type MaterialKind,
} from './carMaterials';
import { createLampSide, type RearLenses } from './lampSide';
import { createPartsMaterial, PATTERN } from './partsMaterial';
import { drawnTwice, facesOf, splitMesh, type Faces } from './twoFaces';
import { forwardYaw, fitTransform, type ForwardAxis } from './modelFit';
import { bodySpecFor } from './specs';
import { axleOf, collectPoints, insideWheel, isCaliper, isSteerPose, preciseBox, turnAboutY, unsteerAngle } from './wheelFit';

/** 실사 모델 한 대를 게임에 맞추는 설정. 재질 이름은 정규식 문자열. */
export interface ModelFit {
  url: string;
  /** 모델의 앞 방향. 없으면 앞·뒤 바퀴 위치로 알아낸다. */
  forward?: ForwardAxis;
  /** 바퀴 노드 이름: 앞왼쪽, 앞오른쪽, 뒤왼쪽, 뒤오른쪽(차 기준). 없으면 타이어 재질로 자동으로 찾는다. */
  wheels?: readonly [string, string, string, string];
  /** 자동 찾기용 타이어 재질 이름(정규식). 기본 tire|tyre. */
  tire?: string;
  paint?: string;
  brake?: string;
  head?: string;
  /** 빨간 렌즈 중 반사판(스스로 빛나지 않는다)인 메시 이름(정규식). 반사판이 미등과 같은 재질을 쓰는 모델만(RX-7 범퍼). */
  reflector?: string;
  /** 미등이 빨간 렌즈가 아니라 램프 속의 그림에만 있는 모델(720S·812·AMG·타이칸). 없으면 뒤 램프 속은 밝은 곳이 다 미등이다. */
  tail?: TailLamp;
}

/** 램프 속 그림에서 미등을 찾는 법. */
export interface TailLamp {
  /** 미등이 있는 높이(m, 아래~위). 그 밖의 뒤 램프는 반사판·번호판등·후진등·보조 제동등이라 켜지 않는다. */
  height: readonly [number, number];
  /** 그림에서 빛나기 시작하는 밝기와 다 빛나는 밝기(LAMP_LIT 대신): 등을 어두운 회색으로 그려 둔 모델이 있다. */
  lit: readonly [number, number];
  /** 짙은 덮개 유리에 가리는 만큼 더 켜는 배수. */
  gain: number;
}

/** 차 한 대를 손보는 일은 0.1초가 넘는다: 이만큼(ms) 일할 때마다 화면에 차례를 넘긴다(대기실에 친구가 들어오거나 차고에서 차를 넘길 때 멈칫하지 않게). */
const SLICE_MS = 6;

/**
 * 메시를 하나씩, 화면에 차례를 넘기며 만든다: 911은 메시가 수백 개라 GLTFLoader가 한꺼번에 만들면 그것만으로 50ms다.
 * 재질과 텍스처는 처음에 한꺼번에 받는다 — 메시마다 차례로 기다리면 프레임이 느린 PC에서 텍스처 수만큼 늦어진다.
 */
const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).register((parser) => {
  const breather = new Breather(SLICE_MS);
  let last: Promise<unknown> | undefined;
  return {
    name: 'one-mesh-at-a-time',
    loadMesh(index) {
      last ??= parser.getDependencies('material');
      const mesh = last.then(() => breather.rest()).then(() => parser.loadMesh(index));
      last = mesh.catch(() => undefined);
      return mesh;
    },
  };
});

function forEachMaterial(root: Object3D, fn: (m: Material, mesh: Mesh) => void, visible = false): void {
  root[visible ? 'traverseVisible' : 'traverse']((o) => {
    const mesh = o as Mesh;
    if (!mesh.isMesh) return;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const m of mats) fn(m, mesh);
  });
}

/** root 아래 재질에 끼운 텍스처 전부(중복 없이). visible이면 지금 보이는 것만. */
export function texturesOf(root: Object3D, visible = false): Set<Texture> {
  const out = new Set<Texture>();
  forEachMaterial(root, (m) => {
    for (const v of Object.values(m)) if ((v as Texture | null)?.isTexture) out.add(v as Texture);
  }, visible);
  return out;
}

/**
 * 압축(meshopt 양자화) 모델은 정점 속성이 정수(정규화)로 들어 있어, 위치를 구워 넣으면 범위를 넘어 잘린다.
 * 모두 실수 배열로 바꿔 둔다.
 */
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

/** 메시 지오메트리를 group 좌표로 구운 복사본(색인 있음). 거울상(음수 배율)이면 감김을 뒤집어 바깥면을 유지한다. */
function bakeMesh(mesh: Mesh, toGroup: Matrix4): BufferGeometry {
  const g = toFloat(mesh.geometry.clone());
  const bake = new Matrix4().multiplyMatrices(toGroup, mesh.matrixWorld);
  g.applyMatrix4(bake);
  if (!g.index) g.setIndex(Array.from({ length: g.attributes['position']!.count }, (_, i) => i));
  if (bake.determinant() < 0) {
    const idx = g.index!;
    for (let i = 0; i < idx.count; i += 3) {
      const b = idx.getX(i + 1);
      idx.setX(i + 1, idx.getX(i + 2));
      idx.setX(i + 2, b);
    }
  }
  for (const name of Object.keys(g.attributes)) if (!['position', 'normal', 'uv', 'tangent', 'color'].includes(name)) g.deleteAttribute(name);
  g.morphAttributes = {};
  return g;
}

/** 작은 부품(배지·나사 등)과 투명 부품은 그림자를 드리우지 않는다. */
function castsShadow(g: BufferGeometry, material: Material, unitsPerMeter: number): boolean {
  if (!g.boundingSphere) g.computeBoundingSphere();
  return !material.transparent && (g.boundingSphere?.radius ?? 0) > 0.25 * unitsPerMeter;
}

/**
 * 그리기 횟수 줄이기: group 아래 메시들을 같은 재질·같은 속성 구성끼리 하나로 합친다(위치는 group 기준으로 굽는다).
 * 합친 메시는 group 바로 아래에 두고, 원래 노드는 지운다.
 */
function mergeByMaterial(group: Object3D): void {
  group.updateMatrixWorld(true);
  const inv = new Matrix4().copy(group.matrixWorld).invert();
  const buckets = new Map<string, { material: Material; geos: BufferGeometry[] }>();
  const meshes: Mesh[] = [];
  group.traverse((o) => {
    const mesh = o as Mesh;
    if (!mesh.isMesh || Array.isArray(mesh.material)) return;
    meshes.push(mesh);
  });
  for (const mesh of meshes) {
    const g = bakeMesh(mesh, inv);
    const mat = mesh.material as Material;
    const key = `${mat.uuid}|${Object.keys(g.attributes).sort().join(',')}`;
    let b = buckets.get(key);
    if (!b) buckets.set(key, (b = { material: mat, geos: [] }));
    b.geos.push(g);
  }
  if (meshes.length <= buckets.size) {
    for (const b of buckets.values()) for (const g of b.geos) g.dispose();
    return;
  }
  for (const mesh of meshes) mesh.removeFromParent();
  // 비어 버린 묶음 노드 정리
  for (const child of [...group.children]) {
    let empty = true;
    child.traverse((o) => {
      if ((o as Mesh).isMesh) empty = false;
    });
    if (empty) child.removeFromParent();
  }
  const unitsPerMeter = 1 / Math.max(1e-6, group.getWorldScale(new Vector3()).x);
  for (const { material, geos } of buckets.values()) {
    const merged = geos.length === 1 ? geos[0]! : mergeGeometries(geos, false);
    if (!merged) continue;
    for (const g of geos) if (g !== merged) g.dispose();
    const m = new Mesh(merged, material);
    m.castShadow = castsShadow(merged, material, unitsPerMeter);
    m.receiveShadow = true;
    group.add(m);
  }
}

/** 텍스처 픽셀(작은 캔버스로 줄여 읽는다 — Pixels). 가벼운 버전에서 정점마다 텍스처 색을 굽는 데 쓴다. */
const pixelCache = new WeakMap<object, Pixels | null>();
function texturePixels(map: Texture | null | undefined, max = 256): Pixels | null {
  const img = map?.image as (CanvasImageSource & { width: number; height: number }) | undefined;
  if (!img || typeof document === 'undefined') return null;
  const hit = pixelCache.get(img as object);
  if (hit !== undefined) return hit;
  let out: Pixels | null = null;
  try {
    const w = Math.max(1, Math.min(max, img.width));
    const h = Math.max(1, Math.min(max, img.height));
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const g = c.getContext('2d', { willReadFrequently: true })!;
    g.drawImage(img, 0, 0, w, h);
    out = { w, h, data: g.getImageData(0, 0, w, h).data };
  } catch {
    out = null;
  }
  pixelCache.set(img as object, out);
  return out;
}

const SRGB_TO_LINEAR = Array.from({ length: 256 }, (_, i) => {
  const c = i / 255;
  return c < 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
});

interface WheelRig {
  /** 굴러가는 부품(타이어·림·디스크). */
  spin: Object3D[];
  /** 조향만 따라가는 부품(캘리퍼). */
  fixed: Object3D[];
}

/** 부품 묶음의 경계상자 중심(parent 좌표). 상자는 정점으로 잰다(wheelFit.ts). */
function groupCenter(parent: Object3D, parts: readonly Object3D[]): Vector3 {
  parent.updateMatrixWorld(true);
  return parent.worldToLocal(preciseBox(parts).getCenter(new Vector3()));
}

function groupSize(parts: readonly Object3D[]): Vector3 {
  return preciseBox(parts).getSize(new Vector3());
}

function namedWheels(scene: Object3D, names: readonly string[], id: string): { wheels: WheelRig[]; forward?: ForwardAxis } {
  const wheels = names.map((name) => {
    const n = scene.getObjectByName(name);
    if (!n) throw new Error(`${id}: 바퀴 노드 '${name}' 없음`);
    return { spin: [n], fixed: [] };
  });
  // 이름 순서(앞왼·앞오·뒤왼·뒤오)로 앞 방향을 알 수 있다.
  return { wheels, forward: frontFromNamed(scene, wheels) };
}

function frontFromNamed(scene: Object3D, w: WheelRig[]): ForwardAxis {
  scene.updateMatrixWorld(true);
  const c = w.map((x) => preciseBox(x.spin).getCenter(new Vector3()));
  const dx = (c[0]!.x + c[1]!.x - c[2]!.x - c[3]!.x) / 2;
  const dz = (c[0]!.z + c[1]!.z - c[2]!.z - c[3]!.z) / 2;
  return Math.abs(dz) >= Math.abs(dx) ? (dz > 0 ? '+z' : '-z') : dx > 0 ? '+x' : '-x';
}

/** 바퀴 하나: 타이어 메시들 + 그 원통 안의 부품, 그리고 타이어 묶음의 중심(월드). */
interface FoundWheel extends WheelRig {
  tires: Mesh[];
  center: Vector3;
}

/**
 * 바퀴를 꺾은 자세로 만든 모델이면 편다: 앞(또는 뒤) 두 바퀴의 축이 같은 쪽으로 뚜렷이 돌아가 있으면,
 * 각 바퀴의 부품을 바퀴 중심을 지나는 수직축 둘레로 되돌린다. 그대로 두면 직진 중에도 바퀴가 꺾여 있고 굴릴 때 비틀거린다.
 * pairs = 같은 축의 두 바퀴끼리.
 */
function straightenWheels(pairs: readonly FoundWheel[][], longIsZ: boolean): void {
  for (const pair of pairs) {
    const yaws = pair.map((w) => unsteerAngle(axleOf(collectPoints(w.tires)), longIsZ));
    if (!isSteerPose(yaws[0]!, yaws[1]!)) continue;
    pair.forEach((w, i) => {
      const parts = new Set<Object3D>([...w.spin, ...w.fixed]);
      for (const part of parts) {
        // 부모가 같이 도는 부품이면 부모를 돌릴 때 함께 돈다.
        let nested = false;
        for (let a = part.parent; a && !nested; a = a.parent) nested = parts.has(a);
        if (!nested) turnAboutY(part, w.center, yaws[i]!);
      }
    });
  }
}

/**
 * 타이어 재질 메시 4개를 바퀴로 보고, 각 타이어 원통 안에 중심이 있는 부품을 그 바퀴에 묶는다.
 * 캘리퍼는 돌지 않는 부품으로 따로 둔다. 앞뒤는 불빛 재질(빨강 = 뒤)로 정한다.
 */
function autoWheels(holder: Object3D, scene: Object3D, tireRe: RegExp, id: string): { wheels: WheelRig[]; forward?: ForwardAxis } {
  holder.updateMatrixWorld(true);
  const meshes: Mesh[] = [];
  scene.traverse((o) => {
    if ((o as Mesh).isMesh) meshes.push(o as Mesh);
  });
  const matName = (m: Mesh) => (Array.isArray(m.material) ? m.material.map((x) => x.name).join(' ') : m.material.name);
  // 재질 이름이나 노드 이름(부모 2단계까지)에 타이어·바퀴 표시가 있으면 바퀴 부품으로 본다.
  const nodeName = (m: Object3D) => `${m.name} ${m.parent?.name ?? ''} ${m.parent?.parent?.name ?? ''}`;
  // 캘리퍼는 바퀴 묶음 노드 아래에 있어도 타이어로 치지 않는다(구르지 않는 부품).
  const tires = meshes.filter((m) => !isCaliper(matName(m)) && (tireRe.test(matName(m)) || tireRe.test(nodeName(m))));
  if (tires.length < 4) throw new Error(`${id}: 타이어 메시를 4개 못 찾음(${tires.length})`);
  // 메시마다 정점으로 잰 상자(굴려 놓은 타이어도 실제 크기로 잡힌다).
  const boxOf = new Map<Mesh, Box3>();
  for (const m of meshes) boxOf.set(m, preciseBox([m]));
  // 타이어가 여럿으로 쪼개져 있으면 위치로 4묶음으로 모은다.
  const boxes = tires.map((t) => boxOf.get(t)!);
  const centers = boxes.map((b) => b.getCenter(new Vector3()));
  const all = new Box3();
  for (const b of boxes) all.union(b);
  const mid = all.getCenter(new Vector3());
  const sizeAll = all.getSize(new Vector3());
  const longIsZ = sizeAll.z >= sizeAll.x;
  // 묶음 이름: 긴 축의 어느 쪽(a·b) + 가로의 어느 쪽(l·r)
  const groups = new Map<string, number[]>();
  centers.forEach((c, i) => {
    const key = `${(longIsZ ? c.z : c.x) > (longIsZ ? mid.z : mid.x) ? 'a' : 'b'}${(longIsZ ? c.x : c.z) > (longIsZ ? mid.x : mid.z) ? 'l' : 'r'}`;
    const g = groups.get(key) ?? [];
    g.push(i);
    groups.set(key, g);
  });
  if (groups.size !== 4) throw new Error(`${id}: 바퀴 4개로 나누지 못함`);
  const found = new Map<string, FoundWheel>();
  for (const [key, idx] of groups) {
    const box = new Box3();
    for (const i of idx) box.union(boxes[i]!);
    const c = box.getCenter(new Vector3());
    const size = box.getSize(new Vector3());
    const across = longIsZ ? 'x' : 'z';
    const wheel = { radius: Math.max(size.y, longIsZ ? size.z : size.x) / 2, halfWidth: size[across] / 2 };
    const wheelTires = idx.map((i) => tires[i]!);
    const spin: Object3D[] = [...wheelTires];
    const fixed: Object3D[] = [];
    for (const m of meshes) {
      if (spin.includes(m)) continue;
      const b = boxOf.get(m)!;
      const mc = b.getCenter(new Vector3());
      const ms = b.getSize(new Vector3());
      const along = longIsZ ? mc.z - c.z : mc.x - c.x;
      const part = { radial: Math.hypot(mc.y - c.y, along), lateral: Math.abs(mc[across] - c[across]), diameter: Math.max(ms.y, longIsZ ? ms.z : ms.x) };
      if (!insideWheel(part, wheel)) continue;
      (isCaliper(matName(m)) ? fixed : spin).push(m);
    }
    found.set(key, { spin, fixed, tires: wheelTires, center: c });
  }
  straightenWheels(
    ['a', 'b'].map((end) => [found.get(`${end}l`)!, found.get(`${end}r`)!]),
    longIsZ,
  );
  const wheels: WheelRig[] = [...found.values()].map((w) => ({ spin: w.spin, fixed: w.fixed }));
  // 앞뒤: 빨간 불빛 재질이 모인 쪽이 뒤
  let forward: ForwardAxis | undefined;
  const red = meshes.filter((m) => /red|tail|brake/i.test(matName(m)) && /light|lamp|glass/i.test(matName(m)));
  if (red.length) {
    const rc = preciseBox(red).getCenter(new Vector3());
    const towardRear = longIsZ ? rc.z - mid.z : rc.x - mid.x;
    forward = longIsZ ? (towardRear > 0 ? '-z' : '+z') : towardRear > 0 ? '-x' : '+x';
  }
  return { wheels, forward };
}

/** 앞 방향 단서가 없으면 바퀴 배치의 긴 축을 앞으로 본다(앞뒤는 알 수 없으니 +쪽). */
function frontFromWheels(wheels: WheelRig[]): ForwardAxis {
  const s = preciseBox(wheels.flatMap((w) => w.spin)).getSize(new Vector3());
  return s.z >= s.x ? '+z' : '+x';
}

/** 회전을 마친 holder 좌표에서 앞왼쪽·앞오른쪽·뒤왼쪽·뒤오른쪽 순서로 정렬(+Z 앞, +X 왼쪽). */
function orderWheels(holder: Object3D, wheels: WheelRig[]): WheelRig[] {
  holder.updateMatrixWorld(true);
  const withC = wheels.map((w) => ({ w, c: groupCenter(holder, w.spin) }));
  withC.sort((a, b) => b.c.z - a.c.z);
  const fronts = withC.slice(0, 2).sort((a, b) => b.c.x - a.c.x);
  const rears = withC.slice(2).sort((a, b) => b.c.x - a.c.x);
  return [...fronts, ...rears].map((x) => x.w);
}

/** 숨겨 둔(알파 0) 재질의 메시를 버린다: 치수를 재거나 그리기 전에. */
function dropInvisible(scene: Object3D): void {
  const hidden: Mesh[] = [];
  scene.traverse((o) => {
    const mesh = o as Mesh;
    if (mesh.isMesh && !Array.isArray(mesh.material) && isInvisible(materialInfo(mesh.material))) hidden.push(mesh);
  });
  for (const mesh of hidden) {
    mesh.removeFromParent();
    mesh.geometry.dispose();
  }
}

/** 불러와 맞춘 모델(재질은 아직 원본): 차체 → holder(모델), 바퀴는 조향 피벗 → 회전 피벗에 다시 매단다. */
interface Rig {
  root: Group;
  body: Group;
  holder: Group;
  pivots: Group[];
  spinners: Group[];
  /** 조향 피벗 아래, 구르지 않는 부품(캘리퍼) 묶음. */
  stills: Group[];
  placements: WheelPlacement[];
  baseY: number[];
  zFront: number;
  zRear: number;
  /** 모델 좌표 1이 몇 m인가. */
  scale: number;
  /** 이 파일을 풀어 나온 텍스처. 받을 때마다 새로 풀므로 다른 차와 나눠 쓰지 않는다(모든 차가 같이 쓰는 반사맵·접지 그림자는 없다). */
  textures: ReadonlySet<Texture>;
}

/** 모델 파일을 받아 푼다. 담아 둔 것(.z)은 three의 로더를 거치지 않으므로, 다 풀 때까지 받는 중이라고 로더 관리자에 알린다(pendingLoads.ts). */
async function loadGltf(url: string, onProgress?: (done: number) => void): Promise<GLTF> {
  if (!url.endsWith('.z')) return loader.loadAsync(url);
  const { manager } = loader;
  manager.itemStart(url);
  try {
    return await loader.parseAsync(await fetchPacked(url, onProgress), '');
  } catch (e) {
    manager.itemError(url);
    throw e;
  } finally {
    manager.itemEnd(url);
  }
}

async function loadRig(car: CarSpec, fit: ModelFit, onProgress?: (done: number) => void): Promise<Rig> {
  const gltf = await loadGltf(fit.url, onProgress);
  // 모델을 푸는 일(GLTFLoader)이 이미 길었다
  const breather = new Breather(SLICE_MS);
  await breather.yield();
  const scene = gltf.scene;
  const textures = texturesOf(scene);
  dropInvisible(scene);
  const root = new Group();
  root.name = `car:${car.id}:model`;
  const body = new Group();
  root.add(body);
  const holder = new Group();
  holder.add(scene);
  holder.updateMatrixWorld(true);
  // 바퀴 찾기: 이름이 주어지면 그 노드, 아니면 타이어 재질 메시 4개와 그 원통 안의 부품(림·디스크·캘리퍼)
  const rig = fit.wheels ? namedWheels(scene, fit.wheels, car.id) : autoWheels(holder, scene, fit.tire ? new RegExp(fit.tire, 'i') : /tire|tyre/i, car.id);
  await breather.rest();
  const forward = fit.forward ?? rig.forward ?? frontFromWheels(rig.wheels);
  holder.rotation.y = forwardYaw(forward);
  holder.updateMatrixWorld(true);
  // 회전 뒤 좌표로 앞왼쪽·앞오른쪽·뒤왼쪽·뒤오른쪽 순서를 다시 정한다(+Z 앞, +X 왼쪽).
  const ordered = orderWheels(holder, rig.wheels);

  await breather.rest();
  // 회전 뒤 경계상자(정점으로 잰 것: 바닥 = 타이어가 실제로 닿는 높이)와 축 위치로 크기·위치 맞추기
  const box = preciseBox([holder]);
  await breather.rest();
  const wheelCenters = ordered.map((w) => groupCenter(holder, w.spin));
  await breather.rest();
  const front = (wheelCenters[0]!.z + wheelCenters[1]!.z) / 2;
  const rear = (wheelCenters[2]!.z + wheelCenters[3]!.z) / 2;
  const f = bodyFrame(car, bodySpecFor(car));
  const t = fitTransform(
    { minX: box.min.x, maxX: box.max.x, minY: box.min.y, maxY: box.max.y, minZ: box.min.z, maxZ: box.max.z },
    { front, rear },
    { length: car.dims.length, axleFront: f.axleFront, axleRear: f.axleRear },
  );
  holder.scale.setScalar(t.scale);
  holder.position.set(t.x, t.y, t.z);
  body.add(holder);
  body.updateMatrixWorld(true);

  // 바퀴: 차체(롤·피치) 밖에 조향 피벗(y) → 그 안에 회전 피벗(x). 캘리퍼는 돌지 않게 조향 피벗 아래 따로 묶는다
  // (모델에 따라 캘리퍼가 수백 조각이라, 구르는 부품처럼 묶음째 같은 재질끼리 합칠 수 있어야 한다).
  const pivots: Group[] = [];
  const spinners: Group[] = [];
  const stills: Group[] = [];
  const placements: WheelPlacement[] = [];
  root.updateMatrixWorld(true);
  ordered.forEach((w, i) => {
    const c = groupCenter(root, w.spin);
    const steer = new Group();
    steer.position.copy(c);
    root.add(steer);
    const spin = new Group();
    const still = new Group();
    steer.add(spin, still);
    root.updateMatrixWorld(true);
    for (const part of w.spin) spin.attach(part);
    for (const part of w.fixed) still.attach(part);
    pivots.push(steer);
    spinners.push(spin);
    stills.push(still);
    const size = groupSize(w.spin);
    placements.push({ x: c.x, y: c.y, z: c.z, radius: Math.max(size.y, size.z) / 2, width: size.x, front: i < 2 });
  });
  return { root, body, holder, pivots, spinners, stills, placements, baseY: pivots.map((p) => p.position.y), zFront: f.zFront, zRear: f.zRear, scale: t.scale, textures };
}

export function kindRules(fit: ModelFit): KindRules {
  return {
    paint: fit.paint ? new RegExp(fit.paint, 'i') : /paint|body/i,
    brake: fit.brake ? new RegExp(fit.brake, 'i') : /tail|brake|rear.?light/i,
    head: fit.head ? new RegExp(fit.head, 'i') : /head.?light|projector|front.?light|drl/i,
    ...(fit.reflector ? { reflector: new RegExp(fit.reflector, 'i') } : {}),
  };
}

interface Tuned {
  kinds: Map<Material, MaterialKind>;
  lamp: LampUniforms;
}

/**
 * 렌즈 메시는 붙은 자리(차 앞뒤)와 모델의 반사판 지정(메시 이름)으로 종류를 고친다(lensKindAt — 뒤 투명 렌즈는 덮개, 지정한 빨간 렌즈는 반사판).
 * 종류가 바뀌는 메시에는 원래 재질의 복제를 끼운다: 재질 하나를 여러 부품이 같이 쓰는 모델(RX-7의 투명 렌즈는 앞 전조등과 뒤 덮개,
 * 빨간 렌즈는 미등과 범퍼 반사판)도 따로 손본다. 돌려주는 것: 복제 재질 → 고친 종류.
 */
function placeLenses(root: Object3D, rules: KindRules, zCenter: number): Map<Material, MaterialKind> {
  root.updateMatrixWorld(true);
  const inv = new Matrix4().copy(root.matrixWorld).invert();
  const toRoot = new Matrix4();
  const box = new Box3();
  const kindOf = new Map<Material, MaterialKind>();
  const clones = new Map<string, Material>();
  const placed = new Map<Material, MaterialKind>();
  root.traverse((o) => {
    const mesh = o as Mesh;
    if (!mesh.isMesh || Array.isArray(mesh.material)) return;
    const m = mesh.material;
    let kind = kindOf.get(m);
    if (kind === undefined) kindOf.set(m, (kind = classifyMaterial(materialInfo(m), rules)));
    // 렌즈가 아니면 그대로.
    if (kind !== 'headLens' && kind !== 'tailLens') return;
    const g = mesh.geometry;
    if (!g.boundingBox) g.computeBoundingBox();
    toRoot.multiplyMatrices(inv, mesh.matrixWorld);
    const rear = box.copy(g.boundingBox!).applyMatrix4(toRoot).getCenter(new Vector3()).z < zCenter;
    const at = lensKindAt(kind, { rear, reflector: rules.reflector?.test(mesh.name) ?? false });
    if (at === kind) return;
    const key = `${m.uuid}|${at}`;
    let c = clones.get(key);
    if (!c) {
      c = m.clone();
      clones.set(key, c);
      placed.set(c, at);
    }
    mesh.material = c;
  });
  return placed;
}

/** 모든 재질을 종류별로 손본다(도장은 새 재질로 바꿔 끼운다). paint: 도장색(없으면 모델 색). */
function tuneModel(root: Object3D, fit: ModelFit, rig: Rig, paint: Color | undefined): Tuned {
  const rules = kindRules(fit), lamp = createLampUniforms(fit.tail?.lit);
  const placed = placeLenses(root, rules, (rig.zFront + rig.zRear) / 2);
  const kinds = new Map<Material, MaterialKind>();
  const replaced = new Map<Material, Material>();
  forEachMaterial(root, (m) => {
    if (kinds.has(m) || replaced.has(m)) return;
    const kind = placed.get(m) ?? classifyMaterial(materialInfo(m), rules);
    const out = tuneMaterial(m, kind, { paint, metersPerUnit: rig.scale, lamp });
    kinds.set(out, kind);
    if (out !== m) replaced.set(m, out);
  });
  root.traverse((o) => {
    const mesh = o as Mesh;
    if (!mesh.isMesh) return;
    if (Array.isArray(mesh.material)) mesh.material = mesh.material.map((m) => replaced.get(m) ?? m);
    else mesh.material = replaced.get(mesh.material) ?? mesh.material;
    const mat = (Array.isArray(mesh.material) ? mesh.material[0] : mesh.material)!;
    // 그림자는 불투명한 부품만 드리운다(유리·불빛 덮개는 그림자 패스에서 빼 그리기 횟수를 줄인다).
    mesh.castShadow = !mat.transparent;
    mesh.receiveShadow = true;
  });
  for (const m of replaced.keys()) m.dispose();
  return { kinds, lamp };
}

/** 뒤 램프 빛 표시(lampSide.ts)에 쓰는 렌즈 삼각형(차 루트 좌표): 빨간 렌즈와 빛나지 않는 렌즈(뒤 투명 덮개·반사판). */
function rearLenses(root: Object3D, kinds: Map<Material, MaterialKind>): RearLenses {
  const tail: number[] = [];
  const cover: number[] = [];
  root.updateMatrixWorld(true);
  const inv = new Matrix4().copy(root.matrixWorld).invert();
  const toRoot = new Matrix4();
  const v = new Vector3();
  root.traverse((o) => {
    const mesh = o as Mesh;
    if (!mesh.isMesh || Array.isArray(mesh.material)) return;
    const kind = kinds.get(mesh.material);
    const out = kind === 'tailLens' ? tail : kind === 'coverLens' || kind === 'reflector' ? cover : undefined;
    if (!out) return;
    toRoot.multiplyMatrices(inv, mesh.matrixWorld);
    const pos = mesh.geometry.getAttribute('position');
    const index = mesh.geometry.index;
    const n = index ? index.count : pos.count;
    for (let i = 0; i < n; i++) {
      v.fromBufferAttribute(pos, index ? index.getX(i) : i).applyMatrix4(toRoot);
      out.push(v.x, v.y, v.z);
    }
  });
  return { tail, cover };
}

/** 램프 속 정점의 빛 표시(차 루트 좌표 → 앞 +1 · 뒤 −1 · 뒤인데 미등이 아닌 곳 LAMP_OFF). */
function lampSideOf(root: Object3D, kinds: Map<Material, MaterialKind>, rig: Pick<Rig, 'zFront' | 'zRear'>, fit: ModelFit): LampSide {
  return createLampSide((rig.zFront + rig.zRear) / 2, rearLenses(root, kinds), fit.tail?.height);
}

type LampSide = (x: number, y: number, z: number) => number;

/** 차 기준(루트 좌표) 위치로 램프 빛 표시를 굽는다. */
function bakeLamps(root: Object3D, kinds: Map<Material, MaterialKind>, side: LampSide): void {
  root.updateMatrixWorld(true);
  const toRoot = new Matrix4();
  const inv = new Matrix4().copy(root.matrixWorld).invert();
  const v = new Vector3();
  root.traverse((o) => {
    const mesh = o as Mesh;
    if (!mesh.isMesh || Array.isArray(mesh.material) || kinds.get(mesh.material) !== 'lamp') return;
    toRoot.multiplyMatrices(inv, mesh.matrixWorld);
    const pos = mesh.geometry.getAttribute('position');
    bakeLampSide(mesh.geometry, (i) => {
      v.fromBufferAttribute(pos, i).applyMatrix4(toRoot);
      return side(v.x, v.y, v.z);
    });
  });
}

/** 바퀴(타이어+휠 한 재질) 메시에 반지름 비율을 굽는다(바퀴 좌표, 축 = x). */
function bakeWheels(spinners: readonly Group[], placements: readonly WheelPlacement[], kinds: Map<Material, MaterialKind>): void {
  spinners.forEach((spin, i) => {
    spin.updateMatrixWorld(true);
    const inv = new Matrix4().copy(spin.matrixWorld).invert();
    spin.traverse((o) => {
      const mesh = o as Mesh;
      if (!mesh.isMesh || Array.isArray(mesh.material) || kinds.get(mesh.material) !== 'wheel') return;
      // 합친 메시는 회전 피벗 좌표 그대로다. 아니면(합칠 것이 없던 경우) 피벗 좌표로 옮겨 계산한다.
      const toSpin = new Matrix4().multiplyMatrices(inv, mesh.matrixWorld);
      const g = mesh.geometry;
      if (!toSpin.equals(new Matrix4())) {
        const tmp = g.clone().applyMatrix4(toSpin);
        bakeWheelRadial(tmp, placements[i]!.radius);
        g.setAttribute('aRadial', tmp.getAttribute('aRadial'));
        tmp.dispose();
      } else bakeWheelRadial(g, placements[i]!.radius);
    });
  });
}

function contactShadow(root: Group, car: CarSpec, zFront: number, zRear: number): { geo?: PlaneGeometry; mat?: MeshBasicMaterial } {
  const tex = contactShadowTexture();
  if (!tex) return {};
  const mat = new MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, opacity: CONTACT_SHADE, color: 0x000000 });
  const geo = new PlaneGeometry(car.dims.width + SHADE_MARGIN.width, car.dims.length + SHADE_MARGIN.length).rotateX(-Math.PI / 2);
  const shadow = new Mesh(geo, mat);
  shadow.position.set(0, 0.025, (zFront + zRear) / 2);
  shadow.renderOrder = 1;
  root.add(shadow);
  return { geo, mat };
}

interface Lenses {
  tail: MeshStandardMaterial[];
  head: MeshStandardMaterial[];
}

/** 차 한 대의 램프 속과 렌즈를 켠다. */
function lightUp(lamp: LampUniforms, { tail, head }: Lenses, l: BodyLights, tailGain = 1): void {
  const lv = lampLevels(l);
  lamp.uLampHead.value = lv.head;
  lamp.uLampTail.value = lv.tail * tailGain;
  for (const m of tail) m.emissiveIntensity = lv.tail;
  for (const m of head) m.emissiveIntensity = lv.head;
}

function lensLists(kinds: Map<Material, MaterialKind>, materials: Iterable<Material>): Lenses {
  const tail: MeshStandardMaterial[] = [];
  const head: MeshStandardMaterial[] = [];
  for (const m of materials) {
    const k = kinds.get(m);
    if (k === 'tailLens') tail.push(m as MeshStandardMaterial);
    else if (k === 'headLens') head.push(m as MeshStandardMaterial);
  }
  return { tail, head };
}

/** 두 번에 나눠 그리는 재질의 메시를 모두 뒷면 · 앞면으로 나눈다. 돌려주는 것: 원래 재질 → 짝. */
function splitFaces(root: Object3D): Map<Material, Faces> {
  const made = new Map<Material, Faces>();
  const meshes: Mesh[] = [];
  root.traverse((o) => {
    const mesh = o as Mesh;
    if (mesh.isMesh && !Array.isArray(mesh.material) && drawnTwice(mesh.material)) meshes.push(mesh);
  });
  for (const mesh of meshes) {
    const m = mesh.material as Material;
    if (!made.has(m)) made.set(m, facesOf(m));
    splitMesh(mesh, made.get(m)!);
  }
  return made;
}

/**
 * 실사 glTF 차 → CarModel(직접 만든 차와 같은 인터페이스). 앞을 +Z로 돌리고, 길이를 스펙에 맞추고,
 * 바퀴는 회전·조향축(피벗)에 다시 매달고, 재질을 종류별로 손본 뒤(도장·유리·램프·고무 등) 같은 재질끼리 합친다.
 * onProgress는 받는 동안 받은 몫(0~1)으로 부른다. 서버가 파일 크기를 알려 주지 않으면 부르지 않는다.
 */
export async function loadModelCar(car: CarSpec, fit: ModelFit, paint?: number, onProgress?: (done: number) => void): Promise<CarModel> {
  const rig = await loadRig(car, fit, onProgress);
  const { root, body, holder, pivots, spinners, placements, baseY } = rig;
  const { kinds, lamp } = tuneModel(root, fit, rig, paint !== undefined ? new Color(paint) : undefined);
  // 차체(바퀴 뺀 나머지)와 바퀴마다(구르는 묶음·캘리퍼 묶음 따로) 같은 재질끼리 합쳐 그리기 횟수를 줄인다.
  mergeByMaterial(holder);
  for (const p of [...spinners, ...rig.stills]) mergeByMaterial(p);
  bakeLamps(root, kinds, lampSideOf(root, kinds, rig, fit));
  bakeWheels(spinners, placements, kinds);
  const materials = new Set<Material>();
  forEachMaterial(root, (m) => materials.add(m));
  const { tail, head } = lensLists(kinds, materials);
  for (const [m, { back, front }] of splitFaces(root)) {
    for (const lenses of [tail, head]) if (lenses.includes(m as MeshStandardMaterial)) lenses.push(back as MeshStandardMaterial, front as MeshStandardMaterial);
    materials.add(back).add(front);
  }
  const shadow = contactShadow(root, car, rig.zFront, rig.zRear);
  const exhausts = [new Vector3(0.22, 0.32, rig.zRear + 0.05), new Vector3(-0.22, 0.32, rig.zRear + 0.05)];
  return {
    root,
    body,
    spec: bodySpecFor(car),
    wheels: placements,
    exhausts,
    // 실사 바퀴는 스포크 모양을 몰라 흐린 원판을 쓰지 않는다(spinRate 무시, 인터페이스만 맞춤).
    updateWheels(spin, steer, drop) {
      for (let i = 0; i < 4; i++) {
        const p = pivots[i]!;
        p.rotation.y = steer[i]!;
        p.position.y = baseY[i]! + drop[i]!;
        spinners[i]!.rotation.x = spin[i]!;
      }
    },
    setLights(l: BodyLights) {
      lightUp(lamp, { tail, head }, l, fit.tail?.gain);
    },
    setEnvironment(map, intensity) {
      applyEnvironment(materials, map, intensity);
    },
    dispose() {
      root.traverse((o) => (o as Mesh).geometry?.dispose());
      for (const m of materials) m.dispose();
      // 재질을 버려도 텍스처는 GPU에 남는다. 차종 원본(loadCarTemplate)의 텍스처는 따로 푼 것이라 AI 차·친구 차는 그대로다.
      for (const t of rig.textures) t.dispose();
      shadow.geo?.dispose();
      shadow.mat?.dispose();
    },
  };
}

// ───────────────────────── AI 차: 차종별로 한 번 만들어 같이 쓰는 원본 ─────────────────────────

interface PartGeo {
  geometry: BufferGeometry;
  material: Material;
  kind: MaterialKind;
  castShadow: boolean;
}

/** 한 묶음(차체·바퀴 하나·캘리퍼 하나)의 지오메트리. 모두 차종별로 한 번만 GPU에 올리고 차들이 같이 쓴다. */
interface PartSet {
  /** 가벼운 버전: 불투명 전부를 정점(색·거칠기·금속성·무늬)에 구워 한 덩어리. */
  lite?: BufferGeometry;
  /** 가까운 버전의 구운 부분: lite와 정점 버퍼를 같이 쓰고 앞부분(텍스처 없는 재질)만 그린다. */
  liteU?: BufferGeometry;
  /** 가까운 버전: 텍스처를 그대로 쓰는 재질(로고·램프 속·휠·번호판 등), 재질별로 합침. */
  full: PartGeo[];
  /** 둘 다: 유리·렌즈(재질별로 합침). */
  kept: PartGeo[];
  liteCastsShadow: boolean;
}

export interface CarTemplate {
  readonly id: string;
  readonly body: PartSet;
  readonly wheels: readonly { position: Vector3; spin: PartSet; fixed: PartSet }[];
  readonly placements: readonly WheelPlacement[];
  readonly zFront: number;
  readonly zRear: number;
  readonly tail: TailLamp | undefined;
}

/** 가까운 버전에서 진짜 텍스처로 그릴 재질: 큰 텍스처(256px 이상)를 가진 로고·램프·휠 등(색 팔레트·실내·카본은 정점 굽기로 충분). */
function keepsTexture(m: Material, kind: MaterialKind): boolean {
  const map = (m as MeshStandardMaterial).map;
  const img = map?.image as { width?: number; height?: number } | undefined;
  if (!img || kind === 'paint' || kind === 'interior' || kind === 'carbon' || /colou?red/i.test(m.name)) return false;
  return Math.max(img.width ?? 0, img.height ?? 0) >= 256;
}

interface BakeCtx {
  kinds: Map<Material, MaterialKind>;
  /** group 좌표 → 차 루트 좌표(램프 빛 표시 판정). */
  toRoot: Matrix4;
  /** 차 루트 좌표 → 램프 빛 표시(앞 +1 · 뒤 −1 · 뒤인데 미등이 아닌 곳 LAMP_OFF). */
  lampSide: LampSide;
  /** 바퀴 묶음이면 바퀴 반지름(m)(타이어+휠 재질의 고무 띠 판정). */
  wheelRadius?: number;
}

const uvTmp = new Vector2();
const vTmp = new Vector3();

/** 메시 하나를 가벼운 버전 정점(위치·법선·색·aPbr)으로 굽는다(색인 없음). */
function liteGeometry(mesh: Mesh, toGroup: Matrix4, ctx: BakeCtx): BufferGeometry {
  const m = mesh.material as MeshPhysicalMaterial;
  const kind = ctx.kinds.get(m) ?? 'other';
  const indexed = bakeMesh(mesh, toGroup);
  const g = indexed.toNonIndexed();
  indexed.dispose();
  if (!g.getAttribute('normal')) g.computeVertexNormals();
  const n = g.getAttribute('position').count;
  const pos = g.getAttribute('position');
  const uv = g.getAttribute('uv');
  const base = (m.color ?? new Color(1, 1, 1)).clone();
  const px = kind === 'paint' ? null : texturePixels(m.map);
  // 반복 무늬(카본·그릴 망 등) 텍스처는 정점마다 읽으면 얼룩지므로 평균색을 쓴다.
  let tiled = !uv;
  if (uv && px) {
    let u0 = Infinity;
    let u1 = -Infinity;
    let w0 = Infinity;
    let w1 = -Infinity;
    for (let i = 0; i < n; i++) {
      u0 = Math.min(u0, uv.getX(i));
      u1 = Math.max(u1, uv.getX(i));
      w0 = Math.min(w0, uv.getY(i));
      w1 = Math.max(w1, uv.getY(i));
    }
    tiled = u1 - u0 > 1.6 || w1 - w0 > 1.6;
  }
  // 평균색은 정점마다 텍스처를 읽지 않는 부품(반복 무늬이거나 UV가 없음 — 아래 else 갈래)에만 쓴다: 쓸 때만 센다.
  const avg = px && (tiled || !uv) ? averageColor(px) : undefined;
  const pattern =
    kind === 'paint' ? PATTERN.paint : kind === 'lamp' ? PATTERN.lamp : kind === 'carbon' ? PATTERN.carbon : /grille/i.test(m.name) ? PATTERN.grille : PATTERN.none;
  const col = new Float32Array(n * 3);
  const pbr = new Float32Array(n * 4);
  const map = m.map;
  // KHR_texture_transform 등 텍스처 변환을 정점 좌표에도 똑같이 적용한다.
  if (map?.matrixAutoUpdate) map.updateMatrix();
  for (let i = 0; i < n; i++) {
    let r = base.r;
    let gg = base.g;
    let b = base.b;
    if (kind === 'paint') {
      r = gg = b = 1;
    } else if (px && uv && !tiled && map) {
      uvTmp.set(uv.getX(i), uv.getY(i));
      map.transformUv(uvTmp);
      const x = Math.min(px.w - 1, Math.max(0, Math.floor(uvTmp.x * px.w)));
      const y = Math.min(px.h - 1, Math.max(0, Math.floor(uvTmp.y * px.h)));
      const k = (y * px.w + x) * 4;
      r *= SRGB_TO_LINEAR[px.data[k]!]!;
      gg *= SRGB_TO_LINEAR[px.data[k + 1]!]!;
      b *= SRGB_TO_LINEAR[px.data[k + 2]!]!;
    } else if (avg) {
      r *= avg.r;
      gg *= avg.g;
      b *= avg.b;
    }
    col[i * 3] = r;
    col[i * 3 + 1] = gg;
    col[i * 3 + 2] = b;
    let rough = m.roughness ?? 0.6;
    let metal = m.metalness ?? 0;
    let coat = m.clearcoat ?? 0;
    if (kind === 'wheel' && ctx.wheelRadius && isRubber(Math.hypot(pos.getY(i), pos.getZ(i)) / ctx.wheelRadius)) {
      rough = 0.82;
      metal = 0;
      coat = 0;
    }
    if (kind === 'lamp') {
      vTmp.fromBufferAttribute(pos, i).applyMatrix4(ctx.toRoot);
      coat = ctx.lampSide(vTmp.x, vTmp.y, vTmp.z);
    }
    pbr[i * 4] = rough;
    pbr[i * 4 + 1] = metal;
    pbr[i * 4 + 2] = coat;
    pbr[i * 4 + 3] = pattern;
  }
  for (const name of Object.keys(g.attributes)) if (name !== 'position' && name !== 'normal') g.deleteAttribute(name);
  g.setAttribute('color', new Float32BufferAttribute(col, 3));
  g.setAttribute('aPbr', new Float32BufferAttribute(pbr, 4));
  return g;
}

/** group 아래(skip 묶음 제외) 메시를 가벼운/가까운/공통 지오메트리로 나눠 굽는다. */
async function buildPartSet(group: Object3D, ctx: BakeCtx, skip: readonly Object3D[], unitsPerMeter: number, breather: Breather): Promise<PartSet> {
  group.updateMatrixWorld(true);
  const toGroup = new Matrix4().copy(group.matrixWorld).invert();
  const meshes: Mesh[] = [];
  const walk = (o: Object3D) => {
    if (skip.includes(o)) return;
    const mesh = o as Mesh;
    if (mesh.isMesh && !Array.isArray(mesh.material)) meshes.push(mesh);
    for (const c of o.children) walk(c);
  };
  walk(group);
  const untextured: BufferGeometry[] = [];
  const textured: BufferGeometry[] = [];
  const full = new Map<string, { material: Material; kind: MaterialKind; geos: BufferGeometry[] }>();
  const kept = new Map<string, { material: Material; kind: MaterialKind; geos: BufferGeometry[] }>();
  for (const mesh of meshes) {
    await breather.rest();
    const mat = mesh.material as Material;
    const kind = ctx.kinds.get(mat) ?? 'other';
    if (mat.transparent) {
      const g = bakeMesh(mesh, toGroup);
      const key = `${mat.uuid}|${Object.keys(g.attributes).sort().join(',')}`;
      const b = kept.get(key) ?? { material: mat, kind, geos: [] };
      b.geos.push(g);
      kept.set(key, b);
      continue;
    }
    const lite = liteGeometry(mesh, toGroup, ctx);
    if (keepsTexture(mat, kind)) {
      textured.push(lite);
      await breather.rest();
      const g = bakeMesh(mesh, toGroup);
      if (kind === 'lamp') {
        const v = new Vector3();
        const pos = g.getAttribute('position');
        bakeLampSide(g, (i) => {
          v.fromBufferAttribute(pos, i).applyMatrix4(ctx.toRoot);
          return ctx.lampSide(v.x, v.y, v.z);
        });
      }
      if (kind === 'wheel' && ctx.wheelRadius) bakeWheelRadial(g, ctx.wheelRadius);
      const key = `${mat.uuid}|${Object.keys(g.attributes).sort().join(',')}`;
      const b = full.get(key) ?? { material: mat, kind, geos: [] };
      b.geos.push(g);
      full.set(key, b);
    } else untextured.push(lite);
  }
  const merge = async (geos: BufferGeometry[]): Promise<BufferGeometry | undefined> => {
    if (geos.length === 0) return undefined;
    await breather.rest();
    const m = geos.length === 1 ? geos[0]! : mergeGeometries(geos, false);
    if (m && geos.length > 1) for (const g of geos) g.dispose();
    m?.computeBoundingSphere();
    return m ?? undefined;
  };
  const parts = async (map: Map<string, { material: Material; kind: MaterialKind; geos: BufferGeometry[] }>): Promise<PartGeo[]> => {
    const out: PartGeo[] = [];
    for (const { material, kind, geos } of map.values()) {
      const geometry = await merge(geos);
      if (geometry) out.push({ geometry, material, kind, castShadow: castsShadow(geometry, material, 1 / unitsPerMeter) });
    }
    return out;
  };
  const countU = untextured.reduce((s, g) => s + g.getAttribute('position').count, 0);
  const lite = await merge([...untextured, ...textured]);
  let liteU: BufferGeometry | undefined;
  if (lite && textured.length > 0 && countU > 0) {
    // 정점 버퍼는 lite와 같이 쓰고 앞부분(텍스처 없는 재질)만 그린다.
    liteU = new (lite.constructor as new () => BufferGeometry)();
    for (const [name, attr] of Object.entries(lite.attributes)) liteU.setAttribute(name, attr);
    liteU.setDrawRange(0, countU);
    liteU.boundingSphere = lite.boundingSphere;
  }
  return { lite, liteU: textured.length > 0 ? liteU : lite, full: await parts(full), kept: await parts(kept), liteCastsShadow: true };
}

const templates = new Map<string, Promise<CarTemplate>>();
/** 그 가운데 다 받은 것. */
const arrived = new Map<string, CarTemplate>();
const templateKey = (car: CarSpec, fit: ModelFit): string => `${car.id}|${fit.url}`;

/**
 * 차종별 원본(한 번만 불러와 손보고 굽는다): 가벼운 버전(정점 굽기 한 덩어리)과 가까운 버전(텍스처 재질)을
 * 같이 들고 있어, 차들이 GPU 지오메트리·텍스처를 같이 쓰고 거리에 따라 그리는 쪽만 바꾼다.
 */
export function loadCarTemplate(car: CarSpec, fit: ModelFit): Promise<CarTemplate> {
  const key = templateKey(car, fit);
  let p = templates.get(key);
  if (!p) {
    p = buildTemplate(car, fit);
    templates.set(key, p);
    p.then((t) => arrived.set(key, t), () => templates.delete(key));
  }
  return p;
}

/** 이미 받아 둔 원본(누가 받았든). 아직이면 없다 — 기다릴 수 없는 출발 순간에 쓴다. */
export const carTemplateNow = (car: CarSpec, fit: ModelFit): CarTemplate | undefined => arrived.get(templateKey(car, fit));

async function buildTemplate(car: CarSpec, fit: ModelFit): Promise<CarTemplate> {
  const rig = await loadRig(car, fit);
  const breather = new Breather(SLICE_MS);
  const { root, body, pivots, spinners, placements } = rig;
  // 도장색은 차마다 유니폼(uPaint)으로 준다: 원본에는 흰색 표시만.
  const { kinds } = tuneModel(root, fit, rig, new Color(1, 1, 1));
  await breather.rest();
  root.updateMatrixWorld(true);
  const lampSide = lampSideOf(root, kinds, rig, fit);
  const toRoot = (g: Object3D) => new Matrix4().copy(root.matrixWorld).invert().multiply(g.matrixWorld);
  const bodySet = await buildPartSet(body, { kinds, toRoot: toRoot(body), lampSide }, pivots, 1, breather);
  const wheels: CarTemplate['wheels'][number][] = [];
  for (const [i, steer] of pivots.entries()) {
    const spin = spinners[i]!;
    const spinSet = await buildPartSet(spin, { kinds, toRoot: toRoot(spin), lampSide, wheelRadius: placements[i]!.radius }, [], 1, breather);
    const fixedSet = await buildPartSet(steer, { kinds, toRoot: toRoot(steer), lampSide }, [spin], 1, breather);
    fixedSet.liteCastsShadow = false;
    wheels.push({ position: steer.position.clone(), spin: spinSet, fixed: fixedSet });
  }
  // 원본 노드의 지오메트리는 다 구웠으니 버린다(재질·텍스처는 가까운 버전이 쓴다).
  root.traverse((o) => (o as Mesh).geometry?.dispose());
  return { id: car.id, body: bodySet, wheels, placements, zFront: rig.zFront, zRear: rig.zRear, tail: fit.tail };
}

/** 거리 단계(가벼운/가까운)를 바꿀 수 있는 AI 차 모델. */
export interface AiCarModel extends CarModel {
  /** 가까운 버전(텍스처 재질)으로 그리는 중인가. */
  readonly near: boolean;
  setNear(near: boolean): void;
  /** 지금 도장색. */
  readonly paint: Color;
  /** 다시 칠한다(null = 그 차의 기본 색). */
  setPaint(paint: number | null): void;
  /** 화면의 점무늬로 서서히 지운다(0 = 온전하다, 1 = 하나도 없다). 처음 지울 때 셰이더를 짓는다: 멈칫하면 안 되면 미리 한 번 지운 채로 컴파일해 둔다. */
  melt(k: number): void;
  /** 지우는 동안 그리는 것들(지금 보이는 부품만). 미리 한 번 그려 둘 때 쓴다. */
  dots(): Pick<Mesh, 'geometry' | 'material' | 'castShadow' | 'customDepthMaterial'>[];
}

/**
 * 점무늬로 지워지는 짝 재질: 점마다 다른 문턱값(이웃끼리 고르게 흩어진다 — interleaved gradient noise)이 uMelt보다 낮으면 그리지 않는다.
 * discard가 든 셰이더는 가려질 면까지 칠하게 되어 느리므로 원래 재질에 넣지 않고, 지우는 동안에만 갈아 끼운다.
 */
function meltingTwin(m: Material, uMelt: { value: number }): Material {
  const twin = m.clone();
  twin.defines = { ...m.defines };
  twin.onBeforeCompile = (shader, renderer) => {
    m.onBeforeCompile(shader, renderer);
    meltDots(shader, uMelt);
  };
  twin.customProgramCacheKey = () => `${m.customProgramCacheKey()}|melt`;
  return twin;
}

/** 그림자도 같은 점무늬로: 그림자의 부드러운 가장자리가 점을 고르게 섞어 옅어진다. 없으면 차를 치우는 순간 바닥이 튄다. */
function meltingShadow(uMelt: { value: number }): MeshDepthMaterial {
  const m = new MeshDepthMaterial();
  m.onBeforeCompile = (shader) => meltDots(shader, uMelt);
  m.customProgramCacheKey = () => 'melt';
  return m;
}

function meltDots(shader: Pick<WebGLProgramParametersWithUniforms, 'uniforms' | 'fragmentShader'>, uMelt: { value: number }): void {
  shader.uniforms['uMelt'] = uMelt;
  shader.fragmentShader = `uniform float uMelt;\n${shader.fragmentShader.replace(
    'void main() {',
    'void main() {\n  if (fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) < uMelt) discard;',
  )}`;
}

/** 차들이 같이 쓰는 재질의 짝(원본과 함께 산다). */
const sharedFaces = new WeakMap<Material, Faces>();

/**
 * 원본을 같이 쓰는 차 한 대: 도장색·불빛·램프 재질만 차마다 따로. 색을 주지 않으면 그 차의 기본 색이다.
 * split: 투명한 양면 재질을 뒷면 · 앞면 메시로 나눈다(twoFaces.ts). 재질을 통째로 갈아 끼우는 반투명한 차는 나누지 않는다 — 유리가 두 겹이 된다.
 */
export function createAiCar(t: CarTemplate, car: CarSpec, paint: number | null = null, { split = true }: { split?: boolean } = {}): AiCarModel {
  const root = new Group();
  root.name = `car:${car.id}:model`;
  const body = new Group();
  root.add(body);
  const lamp = createLampUniforms(t.tail?.lit);
  const stock = stockPaint(car.id);
  const color = new Color(paint ?? stock);
  const parts = createPartsMaterial({ paint: { value: color }, lampHead: lamp.uLampHead, lampTail: lamp.uLampTail, tailLit: lamp.uTailLit });
  const own: Material[] = [parts];
  const shared = new Set<Material>();
  const tail: MeshStandardMaterial[] = [];
  const head: MeshStandardMaterial[] = [];
  const nearOnly: Object3D[] = [];
  const liteOnly: Object3D[] = [];
  const cloned = new Map<Material, Material>();
  const instanceMaterial = (m: Material, kind: MaterialKind): Material => {
    if (kind !== 'lamp' && kind !== 'tailLens' && kind !== 'headLens') {
      shared.add(m);
      return m;
    }
    let c = cloned.get(m);
    if (!c) {
      c = tuneMaterial(m.clone(), kind, { metersPerUnit: 1, lamp });
      cloned.set(m, c);
      own.push(c);
      if (kind === 'tailLens') tail.push(c as MeshStandardMaterial);
      if (kind === 'headLens') head.push(c as MeshStandardMaterial);
    }
    return c;
  };
  const ownFaces = new Map<Material, Faces>();
  const facesFor = (m: Material): Faces => {
    const mine = own.includes(m);
    let f = mine ? ownFaces.get(m) : sharedFaces.get(m);
    if (!f) {
      f = facesOf(m);
      if (mine) {
        ownFaces.set(m, f);
        own.push(f.back, f.front);
        for (const lenses of [tail, head]) if (lenses.includes(m as MeshStandardMaterial)) lenses.push(f.back as MeshStandardMaterial, f.front as MeshStandardMaterial);
      } else sharedFaces.set(m, f);
    }
    if (!mine) shared.add(f.back).add(f.front);
    return f;
  };
  const add = (parent: Object3D, set: PartSet): void => {
    const mk = (geometry: BufferGeometry, material: Material, cast: boolean): Mesh => {
      const mesh = new Mesh(geometry, material);
      mesh.castShadow = cast;
      mesh.receiveShadow = true;
      parent.add(mesh);
      if (split && drawnTwice(material)) splitMesh(mesh, facesFor(material));
      return mesh;
    };
    if (set.lite && set.liteU === set.lite) mk(set.lite, parts, set.liteCastsShadow);
    else {
      if (set.lite) liteOnly.push(mk(set.lite, parts, set.liteCastsShadow));
      if (set.liteU) nearOnly.push(mk(set.liteU, parts, set.liteCastsShadow));
    }
    for (const p of set.full) nearOnly.push(mk(p.geometry, instanceMaterial(p.material, p.kind), p.castShadow));
    for (const p of set.kept) mk(p.geometry, instanceMaterial(p.material, p.kind), false);
  };
  add(body, t.body);
  const pivots: Group[] = [];
  const spinners: Group[] = [];
  for (const w of t.wheels) {
    const steer = new Group();
    steer.position.copy(w.position);
    root.add(steer);
    const spin = new Group();
    steer.add(spin);
    add(spin, w.spin);
    add(steer, w.fixed);
    pivots.push(steer);
    spinners.push(spin);
  }
  const baseY = pivots.map((p) => p.position.y);
  const shadow = contactShadow(root, car, t.zFront, t.zRear);
  const uMelt = { value: 0 };
  /** 메시마다 원래 재질과 지우는 동안의 짝(shade = 그림자의 것). 처음 지울 때 짓는다. */
  let twins: { readonly mesh: Mesh; readonly whole: Material; readonly dotted: Material; readonly shade: MeshDepthMaterial }[] | undefined;
  const pairUp = (): NonNullable<typeof twins> => {
    const shade = meltingShadow(uMelt);
    own.push(shade);
    const meshes: Mesh[] = [], made = new Map<Material, Material>();
    root.traverse((o) => {
      if ((o as Mesh).isMesh && (o as Mesh).material !== shadow.mat) meshes.push(o as Mesh);
    });
    // three는 재질 번호 차례로 그린다: 짝도 그 차례로 지어야 한 자리에 겹친 면의 앞뒤가 그대로다
    const all: Material[] = [...new Set(meshes.map((mesh) => mesh.material as Material & { readonly id: number }))].sort((x, y) => x.id - y.id);
    for (const whole of all) {
      const dotted = meltingTwin(whole, uMelt);
      made.set(whole, dotted);
      own.push(dotted);
      for (const lenses of [tail, head]) if (lenses.includes(whole as MeshStandardMaterial)) lenses.push(dotted as MeshStandardMaterial);
    }
    return meshes.map((mesh) => ({ mesh, whole: mesh.material as Material, dotted: made.get(mesh.material as Material)!, shade }));
  };
  let near = true;
  const model: AiCarModel = {
    root,
    body,
    spec: bodySpecFor(car),
    wheels: t.placements,
    exhausts: [new Vector3(0.22, 0.32, t.zRear + 0.05), new Vector3(-0.22, 0.32, t.zRear + 0.05)],
    get near() {
      return near;
    },
    setNear(v: boolean) {
      if (v === near) return;
      near = v;
      for (const o of nearOnly) o.visible = v;
      for (const o of liteOnly) o.visible = !v;
    },
    paint: color,
    setPaint(next) {
      color.set(next ?? stock);
    },
    melt(k) {
      const was = uMelt.value;
      uMelt.value = k;
      if (shadow.mat) shadow.mat.opacity = CONTACT_SHADE * (1 - k);
      if (k > 0 === was > 0) return;
      for (const { mesh, whole, dotted, shade } of (twins ??= pairUp())) {
        mesh.material = k > 0 ? dotted : whole;
        mesh.customDepthMaterial = k > 0 ? shade : undefined;
      }
    },
    dots() {
      // 앞면 메시(twoFaces.ts)는 뒷면 메시 아래에 달려 함께 숨는다
      const shown = ({ visible, parent }: Mesh): boolean => visible && !((parent as Mesh | null)?.isMesh && !parent!.visible);
      return (twins ??= pairUp()).flatMap(({ mesh, dotted, shade }) => (shown(mesh) ? { geometry: mesh.geometry, material: dotted, castShadow: mesh.castShadow, customDepthMaterial: shade } : []));
    },
    updateWheels(spin, steer, drop) {
      for (let i = 0; i < 4; i++) {
        const p = pivots[i]!;
        p.rotation.y = steer[i]!;
        p.position.y = baseY[i]! + drop[i]!;
        spinners[i]!.rotation.x = spin[i]!;
      }
    },
    setLights(l: BodyLights) {
      lightUp(lamp, { tail, head }, l, t.tail?.gain);
    },
    setEnvironment(map, intensity) {
      applyEnvironment(own, map, intensity);
      applyEnvironment(shared, map, intensity);
    },
    dispose() {
      // 지오메트리·공용 재질·텍스처는 차종 원본 몫이라 남긴다.
      for (const m of own) m.dispose();
      shadow.geo?.dispose();
      shadow.mat?.dispose();
    },
  };
  model.setNear(false);
  return model;
}
