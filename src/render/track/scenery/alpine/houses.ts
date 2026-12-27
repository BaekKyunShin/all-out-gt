import { Group, InstancedBufferAttribute, InstancedMesh, Matrix4, MeshStandardMaterial, Quaternion, Vector3, type BufferGeometry, type Mesh, type Texture } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import housesJson from '../../../../data/alpsHouses.json';
import type { Conditions } from '../../../../data/conditions';
import { patchMaterial } from '../../../core/materialPatch';
import { shadedSunBegin } from '../land/shadedSun';
import { alpsUrl } from './meta';
import { createVeil, veiled, type VeilUniforms } from '../land/veil';

/** 집 하나의 바이트 수(묶는 쪽은 bake/houses.ts의 packHouses). */
export const HOUSE_BYTES = 16;

export type HouseKind = 'farm' | 'chalet' | 'barn';
const KINDS: readonly HouseKind[] = ['farm', 'chalet', 'barn'];

export interface HouseSpot {
  x: number;
  y: number;
  z: number;
  /** 앞(박공)이 보는 쪽(+z에서 +x로 도는 각). */
  yaw: number;
  length: number;
  width: number;
  /** 바닥에서 용마루까지. */
  height: number;
  kind: HouseKind;
  /** 시간대마다 해가 닿는 정도(산 그림자, 낮·노을·밤). */
  lit: readonly [number, number, number];
}

export function unpackHouses(bytes: Uint8Array, meta: { count: number; origin: readonly number[]; step: number }): HouseSpot[] {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return Array.from({ length: meta.count }, (_, k) => {
    const o = k * HOUSE_BYTES;
    const at = (c: number): number => meta.origin[c]! + v.getUint16(o + c * 2, true) * meta.step;
    const lit = (c: number): number => v.getUint8(o + 12 + c) / 255;
    return {
      x: at(0),
      y: at(1),
      z: at(2),
      yaw: (v.getUint16(o + 6, true) / 65536) * 2 * Math.PI,
      length: 2 + v.getUint8(o + 8) / 10,
      width: 2 + v.getUint8(o + 9) / 10,
      height: 1 + v.getUint8(o + 10) / 10,
      kind: KINDS[v.getUint8(o + 11)]!,
      lit: [lit(0), lit(1), lit(2)],
    };
  });
}

/** 구운 모델의 크기(m): 벽 너비·용마루 길이·바닥에서 용마루까지. */
export interface HouseModel {
  width: number;
  length: number;
  height: number;
  triangles: number;
}

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

/**
 * 모델을 실제 집 크기에 맞춘다: 가로·세로·높이를 따로 늘이되 창문이 찌그러져 보이지 않을 만큼만.
 * 그래도 모델이 실제보다 높으면 밑을 땅에 묻어 용마루를 실제 높이에 둔다.
 */
export function standOn(h: HouseSpot, m: HouseModel): { y: number; scale: [number, number, number] } {
  const [wide, long] = [h.width / m.width, h.length / m.length];
  const base = Math.sqrt(wide * long);
  const sx = clamp(wide, base * 0.77, base * 1.3);
  const sz = clamp(long, base * 0.77, base * 1.3);
  const sy = clamp(h.height / m.height, Math.sqrt(sx * sz) * 0.8, Math.sqrt(sx * sz) * 1.3);
  return { y: h.y - Math.max(0, sy * m.height - h.height), scale: [sx, sy, sz] };
}

export interface Houses {
  group: Group;
  applyConditions(c: Conditions): void;
  dispose(): void;
}

const VERTEX = /* glsl */ `
/** 시간대마다 해가 닿는 정도(낮·노을·밤) · 집마다 다른 값. */
attribute vec4 aHouse;
uniform vec3 uHouseSun;
/** 해가 닿는 정도 · 집마다 다른 값 · 바닥에서의 높이(m) · 월드 노멀의 위쪽. */
varying vec4 vHouse;
/** 창이 있는 방: 어느 벽 · 벽을 따라간 자리 · 높이(모델 m). */
varying vec3 vPane;
`;

const PLACE = /* glsl */ `
vHouse = vec4(dot(aHouse.xyz, uHouseSun), aHouse.w, transformed.y * length(instanceMatrix[1].xyz), normalize(mat3(instanceMatrix) * (objectNormal / vec3(dot(instanceMatrix[0].xyz, instanceMatrix[0].xyz), dot(instanceMatrix[1].xyz, instanceMatrix[1].xyz), dot(instanceMatrix[2].xyz, instanceMatrix[2].xyz)))).y);
vPane = vec3(objectNormal.x * 2.0 + objectNormal.z, abs(objectNormal.z) > 0.5 ? transformed.x : transformed.z, transformed.y);
`;

const FRAGMENT = /* glsl */ `
varying vec4 vHouse;
varying vec3 vPane;
float hPane;
float hSnow;
float houseHash(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
`;

/** 집마다 다른 색(지붕 기와·나무·회벽) · 땅에 닿는 곳의 때 · 젖음 · 지붕에 쌓인 눈. 그림의 알파는 유리 자리다. */
const SURFACE = /* glsl */ `
{
  hPane = clamp((1.0 - diffuseColor.a) * 1.545, 0.0, 1.0);
  diffuseColor.a = 1.0;
  float s = vHouse.y;
  vec3 c = diffuseColor.rgb;
  float roofed = smoothstep(0.55, 0.75, vHouse.w);
  float wood = (1.0 - roofed) * smoothstep(0.25, 0.6, (c.r - c.b) / max(c.r, 1e-3));
  vec3 tile = mix(vec3(0.82, 0.84, 0.88), mix(vec3(1.0, 0.86, 0.76), vec3(0.76, 0.65, 0.57), fract(s * 17.3)), step(0.45, fract(s * 5.7)));
  vec3 timber = mix(vec3(0.78, 0.77, 0.76), vec3(1.45, 1.32, 1.15), fract(s * 11.1));
  vec3 plaster = mix(vec3(0.95, 0.95, 0.94), vec3(0.93, 0.87, 0.76), fract(s * 7.9));
  c *= mix(mix(plaster, timber, wood), tile * (0.85 + 0.3 * fract(s * 23.7)), roofed);
  // 꼭짓점 색: 밝기(처마 밑은 늘 그늘) · 지붕 끝에 쌓인 눈의 두께.
  c *= vColor.r;
  c *= mix(0.72, 1.0, smoothstep(-0.2, 1.3, vHouse.z));
  c *= 1.0 - 0.32 * uWetness;
  hSnow = uSnow * max(smoothstep(0.35, 0.7, vHouse.w), smoothstep(0.3, 0.45, vColor.g));
  diffuseColor.rgb = mix(c, vec3(0.80, 0.83, 0.88), hSnow * 0.96);
}
`;

const ROUGHNESS = /* glsl */ `
roughnessFactor = mix(mix(0.9, 0.55, uWetness * smoothstep(0.3, 0.8, vHouse.w)), 0.12, hPane);
roughnessFactor = mix(roughnessFactor, 0.85, hSnow);
`;

/** 밤의 창: 방마다 따로 켜진다(반쯤). 유리 그림의 밝기를 조금 남겨 창마다 커튼과 물건이 비친다. */
const WINDOWS = /* glsl */ `
{
  vec2 room = vec2(floor(vPane.y / 3.3) + 9.0 * floor(vPane.x + 0.5), step(2.2, vPane.z) + step(4.9, vPane.z));
  float on = houseHash(room * 13.7 + floor(vHouse.y * 255.0 + 0.5) * 3.7);
  float inside = 0.25 + min(1.1, 9.0 * dot(sampledDiffuseColor.rgb, vec3(0.3, 0.5, 0.2)));
  totalEmissiveRadiance += mix(vec3(1.0, 0.34, 0.07), vec3(1.0, 0.5, 0.18), fract(on * 53.0)) * hPane * step(0.5, on) * inside * (0.35 + 0.95 * fract(on * 37.0)) * uWindowLights * mix(1.2, 0.36, uWindowLights);
}
`;

const SUN: Record<Conditions['time'], [number, number, number]> = { day: [1, 0, 0], sunset: [0, 1, 0], night: [0, 0, 1] };

function houseMaterial(map: Texture, sun: { value: Vector3 }): MeshStandardMaterial {
  return patchMaterial(new MeshStandardMaterial({ map, vertexColors: true, roughness: 0.9, metalness: 0 }), {
    key: 'alps-house',
    uniforms: { uHouseSun: sun },
    vertexHeader: VERTEX,
    fragmentHeader: FRAGMENT,
    vertexAfter: [['#include <begin_vertex>', PLACE]],
    fragmentAfter: [
      ['#include <map_fragment>', SURFACE],
      ['#include <roughnessmap_fragment>', ROUGHNESS],
      ['#include <emissivemap_fragment>', WINDOWS],
    ],
    fragmentReplace: [['#include <color_fragment>', ''], ['#include <lights_fragment_begin>', shadedSunBegin('vHouse.x')]],
  });
}

/** 집마다 다른 값(0~1). 자리 차례가 같으면 늘 같다. */
const seedOf = (k: number): number => (k * 0.61803398875) % 1;

function village(kind: HouseKind, spots: readonly HouseSpot[], near: number, geometry: BufferGeometry, material: MeshStandardMaterial): InstancedMesh {
  const mesh = new InstancedMesh(geometry, material, spots.length);
  const extra = new Uint8Array(spots.length * 4);
  const at = new Matrix4();
  const turn = new Quaternion();
  const up = new Vector3(0, 1, 0);
  spots.forEach((h, k) => {
    const { y, scale } = standOn(h, housesJson.models[kind]);
    at.compose(new Vector3(h.x, y, h.z), turn.setFromAxisAngle(up, h.yaw), new Vector3(...scale));
    mesh.setMatrixAt(k, at);
    extra.set([...h.lit, seedOf(k + 1)].map((v) => Math.round(v * 255)), k * 4);
  });
  geometry.setAttribute('aHouse', new InstancedBufferAttribute(extra, 4, true));
  mesh.name = kind;
  mesh.receiveShadow = true;
  // 그림자는 길가 집만(가까운 집이 앞에 있다): 그림자맵에 그리는 동안만 수를 줄인다.
  mesh.castShadow = near > 0;
  mesh.onBeforeShadow = () => void (mesh.count = near);
  mesh.onAfterShadow = () => void (mesh.count = spots.length);
  // 집에 가려진 땅의 비싼 픽셀을 깊이 시험이 건너뛰게 땅보다 먼저.
  mesh.renderOrder = 0.5;
  mesh.matrixAutoUpdate = false;
  mesh.userData['probeWorthy'] = false;
  mesh.computeBoundingSphere();
  return mesh;
}

/** 골짜기의 집: 실제 자리에 농가·샬레·헛간 세 모델(그리기 세 번). */
export async function loadHouses(veil: VeilUniforms = createVeil().uniforms, signal?: AbortSignal): Promise<Houses> {
  const loader = new GLTFLoader();
  const [bytes, ...models] = await Promise.all([
    fetch(alpsUrl('houses.bin'), { signal }).then(async (r) => {
      if (!r.ok) throw new Error(`houses.bin: ${r.status}`);
      return new Uint8Array(await r.arrayBuffer());
    }),
    ...KINDS.map((kind) => loader.loadAsync(alpsUrl(`chalet_${kind}.glb`))),
  ]);
  const spots = unpackHouses(bytes, housesJson.spots);
  const sun = { value: new Vector3(...SUN.day) };
  const group = new Group();
  group.name = 'houses';
  const owned: { dispose(): void }[] = [];
  KINDS.forEach((kind, m) => {
    let source: Mesh | undefined;
    models[m]!.scene.traverse((o) => {
      if ('isMesh' in o) source = o as Mesh;
    });
    const loaded = source!.material as MeshStandardMaterial;
    const map = loaded.map!;
    map.anisotropy = 8;
    loaded.dispose();
    const material = veiled(houseMaterial(map, sun), veil);
    const mine = spots.filter((h) => h.kind === kind);
    const near = spots.slice(0, housesJson.spots.near).filter((h) => h.kind === kind).length;
    const mesh = village(kind, mine, near, source!.geometry, material);
    owned.push(mesh, mesh.geometry, material, map);
    group.add(mesh);
  });
  return {
    group,
    applyConditions: (c) => void sun.value.fromArray(SUN[c.time]),
    dispose() {
      for (const o of owned) o.dispose();
      owned.length = 0;
    },
  };
}
