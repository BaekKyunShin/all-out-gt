import {
  BufferGeometry,
  Euler,
  Float32BufferAttribute,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  Quaternion,
  SRGBColorSpace,
  Vector3,
  type Material,
  type Texture,
} from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { askAgain } from '../../core/askAgain';
import { assetUrl } from '../../core/assetUrl';
import { createRng } from '../../core/rng';
import type { Conditions } from '../../data/conditions';
import { patchMaterial } from '../core/materialPatch';
import { refill, sceneLoad, sceneTexture } from '../core/pendingLoads';
import { boundedGrid, groupByTile } from '../track/scenery/tiles';
import { photoTexture } from '../track/trackMaterials';
import { WET_GLSL } from '../weather/wetSurface';
import { seaState } from './seaState';
import type { ShoreField } from './shoreField';
import { SEA_WAVES, glf, waveTerms, wavesGlsl } from './waves';

/**
 * 실사 안벽(콘크리트 갓돌 + 수직 면 + 물 닿는 아랫단)과 앞바다 방파석.
 * 단면을 해안선(seaEdge — x 오름차순, 바다는 z가 작은 쪽)을 따라 쓸어 만든다. 갓돌 안쪽 보도(apron)는 지형 격자(12m)가
 * 해안선에서 바다 쪽 깊이(−8m)로 비스듬히 꺼져 안벽 뒤가 파여 보이던 곳을 덮는다(도시 바닥 재질을 그대로 써 이음매가 없다).
 * 벽면은 세계 좌표 uv(m)의 실사 콘크리트 + 높이별 변화: 물에 잠긴 곳·방금 파가 친 곳은 젖어 어둡고 매끈하며,
 * 물 닿는 높이 둘레는 이끼·따개비 띠. 젖은 선은 안벽 앞 파 높이(waves)를 따라 오르내린다.
 */

/** 단면 치수(m). */
export const SEAWALL = {
  /** 갓돌 폭(모서리 깎음 포함). */
  cap: 0.6,
  /** 갓돌이 보도보다 솟은 높이. */
  capRise: 0.12,
  /** 갓돌 바다 쪽 위 모서리를 45°로 깎은 길이. */
  chamfer: 0.06,
  /** 갓돌이 벽면 밖으로 나온 길이. */
  overhang: 0.06,
  /** 갓돌 앞면 높이. */
  capFace: 0.26,
  /** 갓돌 안쪽 보도 폭: 지형 격자 한 칸(12m)이 파인 곳을 넉넉히 덮는다. */
  apron: 14,
  /** 보도 물매(바다 쪽으로 내려감, 비율): 굽은 곳에서 겹친 보도가 같은 높이로 깜빡이지 않게도 한다. */
  apronFall: 0.004,
  /** 수면 아래로 내려가는 깊이. */
  depth: 3,
  /** 텍스처 한 장이 덮는 길이(m). */
  texTile: 2.5,
} as const;

/**
 * 단면 점 (s, y): s = 해안선에서 바다 쪽 거리(음수 = 육지), y = 높이. top = 보도 높이, level = 잔잔한 수면.
 * 0~2: 보도(안쪽 끝은 지형 밑으로 조금 숨긴다), 2~7: 갓돌(뒷면 → 윗면 → 깎은 모서리 → 앞면 → 밑), 7~8: 수직 면.
 */
export function seawallProfile(top: number, level: number): [number, number][] {
  const S = SEAWALL;
  const back = -(S.cap - S.overhang);
  const capTop = top + S.capRise;
  return [
    [-S.apron, top - 0.06],
    [-S.apron + 0.5, top + S.apronFall * (S.apron - 0.5 + back)],
    [back, top],
    [back, capTop],
    [S.overhang - S.chamfer, capTop],
    [S.overhang, capTop - S.chamfer],
    [S.overhang, capTop - S.capFace],
    [0, capTop - S.capFace - 0.03],
    [0, level - S.depth],
  ];
}

/** 단면에서 보도 부분(점 0~2)과 벽 부분(점 2~8). */
const APRON_POINTS = [0, 2] as const;
const WALL_POINTS = [2, 8] as const;

interface ShorePoint {
  x: number;
  z: number;
  /** 바다 쪽 단위 법선(꺾이는 곳은 두 변 평균) × 모서리 보정(1/cos, 1.6 이하). */
  nx: number;
  nz: number;
  /** 해안선을 따라 잰 거리(m). */
  u: number;
}

function shorePoints(seaEdge: readonly (readonly [number, number])[]): ShorePoint[] {
  const n = seaEdge.length;
  const seg: [number, number][] = [];
  for (let k = 0; k < n - 1; k++) {
    const [x0, z0] = seaEdge[k]!;
    const [x1, z1] = seaEdge[k + 1]!;
    const l = Math.hypot(x1 - x0, z1 - z0) || 1;
    // 진행 방향 (dx, dz)의 바다 쪽(−z 쪽) 법선 = (dz, −dx).
    seg.push([(z1 - z0) / l, -(x1 - x0) / l]);
  }
  const out: ShorePoint[] = [];
  let u = 0;
  for (let k = 0; k < n; k++) {
    if (k > 0) u += Math.hypot(seaEdge[k]![0] - seaEdge[k - 1]![0], seaEdge[k]![1] - seaEdge[k - 1]![1]);
    const a = seg[Math.max(0, k - 1)]!;
    const b = seg[Math.min(seg.length - 1, k)]!;
    let nx = a[0] + b[0];
    let nz = a[1] + b[1];
    const l = Math.hypot(nx, nz) || 1;
    nx /= l;
    nz /= l;
    const miter = Math.min(1.6, 1 / Math.max(1e-3, nx * b[0] + nz * b[1]));
    out.push({ x: seaEdge[k]![0], z: seaEdge[k]![1], nx: nx * miter, nz: nz * miter, u });
  }
  return out;
}

/** 단면 점 범위 [p0, p1]를 해안선을 따라 쓴다(단면 한 변마다 정점을 따로 둬 모서리가 각지게). uv = (해안선 거리, 단면 길이) / texTile. */
function sweep(pts: ShorePoint[], profiles: [number, number][][], range: readonly [number, number]): BufferGeometry {
  const pos: number[] = [];
  const nor: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  const T = SEAWALL.texTile;
  const prof0 = profiles[0]!;
  // 단면 길이(점마다 누적) — 첫 단면 기준(높이가 조금 달라도 uv는 거의 같다).
  const arc: number[] = [0];
  for (let j = 1; j < prof0.length; j++) arc.push(arc[j - 1]! + Math.hypot(prof0[j]![0] - prof0[j - 1]![0], prof0[j]![1] - prof0[j - 1]![1]));
  for (let j = range[0]; j < range[1]; j++) {
    const base = pos.length / 3;
    for (let k = 0; k < pts.length; k++) {
      const p = pts[k]!;
      const a = profiles[k]![j]!;
      const b = profiles[k]![j + 1]!;
      const ds = b[0] - a[0];
      const dy = b[1] - a[1];
      const l = Math.hypot(ds, dy) || 1;
      // 단면 변의 바깥 법선(s, y) = (−dy, ds) / l → 세계: 바다 쪽 법선 × s + 위 × y.
      const ns = -dy / l;
      const ny = ds / l;
      const m = Math.hypot(p.nx, p.nz) || 1;
      let wx = (p.nx / m) * ns;
      let wy = ny;
      let wz = (p.nz / m) * ns;
      const wl = Math.hypot(wx, wy, wz) || 1;
      wx /= wl;
      wy /= wl;
      wz /= wl;
      for (const [s, y, v] of [
        [a[0], a[1], arc[j]!],
        [b[0], b[1], arc[j + 1]!],
      ] as const) {
        pos.push(p.x + p.nx * s, y, p.z + p.nz * s);
        nor.push(wx, wy, wz);
        uv.push(p.u / T, v / T);
      }
    }
    for (let k = 0; k < pts.length - 1; k++) {
      const a0 = base + k * 2;
      const b0 = a0 + 1;
      const a1 = a0 + 2;
      const b1 = a0 + 3;
      idx.push(a0, a1, b0, a1, b1, b0);
    }
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeBoundingSphere();
  return g;
}

/** 해안선을 따라 쓴 안벽(갓돌·수직 면)과 갓돌 안쪽 보도. topAt(x, z) = 그 해안선 점의 보도 높이. */
export function seawallGeometry(
  seaEdge: readonly (readonly [number, number])[],
  topAt: (x: number, z: number) => number,
  level: number,
): { wall: BufferGeometry; apron: BufferGeometry } {
  const pts = shorePoints(seaEdge);
  const profiles = pts.map((p) => seawallProfile(topAt(p.x, p.z), level));
  return { wall: sweep(pts, profiles, WALL_POINTS), apron: sweep(pts, profiles, APRON_POINTS) };
}

// ── 방파석 ─────────────────────────────────────────────

export interface RockSpot {
  x: number;
  /** 바위 가운데 높이(m): 수면 아래로 반쯤 잠긴다. */
  y: number;
  z: number;
  /** 가장 긴 변(m). */
  size: number;
  /** 회전(오일러 XYZ, rad). */
  rx: number;
  ry: number;
  rz: number;
  /** 바위 모델 번호(0, 1). */
  type: 0 | 1;
}

export interface RockOptions {
  seed: number;
  /** 놓지 않을 곳(관중석·피트 앞 등). */
  excluded?: (x: number, z: number) => boolean;
  /** 덩어리가 놓일 확률(50m 구간마다). */
  coverage?: number;
}

/** 덩어리를 둘지 정하는 해안선 구간 길이(m). */
const ROCK_BLOCK = 50;

/**
 * 안벽 앞 물속 방파석(사석 더미): 해안선을 50m 구간으로 나눠 coverage 확률로 덩어리(18~34m)를 두고, 그 안에 1~1.7m마다
 * 바위를 1~3줄(안벽에 기대 쌓인 것 → 앞 → 맨 앞에 떨어진 것, 가운데일수록 두껍게) 놓는다. 크기 1.2~2.8m, 아무렇게나 돌려
 * 물 위로 드러나게 반쯤 잠근다.
 */
export function planRocks(seaEdge: readonly (readonly [number, number])[], level: number, opts: RockOptions): RockSpot[] {
  const rng = createRng(opts.seed);
  const coverage = opts.coverage ?? 0.3;
  const pts = shorePoints(seaEdge);
  const total = pts[pts.length - 1]!.u;
  const out: RockSpot[] = [];
  /** 해안선 거리 u의 점과 바다 쪽 단위 법선. */
  const at = (u: number): [number, number, number, number] => {
    let k = 0;
    while (k < pts.length - 2 && pts[k + 1]!.u < u) k++;
    const a = pts[k]!;
    const b = pts[k + 1]!;
    const t = Math.min(1, Math.max(0, (u - a.u) / Math.max(1e-6, b.u - a.u)));
    const nx = a.nx + (b.nx - a.nx) * t;
    const nz = a.nz + (b.nz - a.nz) * t;
    const l = Math.hypot(nx, nz) || 1;
    return [a.x + (b.x - a.x) * t, a.z + (b.z - a.z) * t, nx / l, nz / l];
  };
  for (let block = 0; block * ROCK_BLOCK < total; block++) {
    const on = rng.next() < coverage;
    const len = rng.range(18, 34);
    const start = block * ROCK_BLOCK + rng.range(0, ROCK_BLOCK - len);
    if (!on) continue;
    for (let u = start; u < Math.min(total, start + len); u += rng.range(1.0, 1.7)) {
      // 덩어리 양 끝은 성기고 가운데는 2~3줄로 쌓인다.
      const mid = 1 - Math.abs((u - start) / len - 0.5) * 2;
      const rows = 1 + (rng.next() < 0.35 + 0.6 * mid ? 1 : 0) + (rng.next() < 0.45 * mid ? 1 : 0);
      for (let row = 0; row < rows; row++) {
        const size = rng.range(1.2, row === 0 ? 2.8 : 2.2);
        // 안벽에 기댄 줄(바위 반쯤이 벽에 닿게) → 그 앞 → 맨 앞에 떨어진 것
        const d = row === 0 ? size * 0.42 + rng.range(0.05, 0.35) : row === 1 ? rng.range(1.9, 3.3) : rng.range(3.4, 5.2);
        const [px, pz, nx, nz] = at(u + rng.range(-0.5, 0.5));
        const x = px + nx * d;
        const z = pz + nz * d;
        const rx = rng.range(-0.6, 0.6);
        const ry = rng.range(0, Math.PI * 2);
        const rz = rng.range(-0.6, 0.6);
        // 안쪽 줄일수록 물 위로 더 드러난다(벽에 기대 쌓임).
        const sink = rng.range(0.0, 0.2) + row * 0.08;
        const type: 0 | 1 = rng.next() < 0.6 ? 0 : 1;
        if (opts.excluded?.(x, z)) continue;
        out.push({ x, y: level - size * sink, z, size, rx, ry, rz, type });
      }
    }
  }
  return out;
}

/**
 * 해안 거리장 표본(x)마다 그 자리 바위의 바깥 끝(해안 거리, m). 바위가 없으면 0.
 * 바다 재질이 이 거리까지 물거품을 넓혀 바위 둘레에 파가 부서지는 거품을 만든다.
 */
export function rockReach(field: ShoreField, rocks: readonly RockSpot[]): Float32Array {
  const out = new Float32Array(field.count);
  for (const r of rocks) {
    const reach = field.distance(r.x, r.z) + r.size * 0.5;
    // 바위 옆으로는 둥글게 줄어든다(덩어리 끝에서 거품이 네모나게 끊기지 않게).
    const spread = r.size * 0.5 + reach;
    const i0 = Math.max(0, Math.floor((r.x - spread - field.x0) / field.step));
    const i1 = Math.min(field.count - 1, Math.ceil((r.x + spread - field.x0) / field.step));
    for (let i = i0; i <= i1; i++) {
      const dx = Math.max(0, Math.abs(field.x0 + i * field.step - r.x) - r.size * 0.5);
      const v = Math.sqrt(Math.max(0, reach * reach - dx * dx));
      if (v > 0.05) out[i] = Math.max(out[i]!, v);
    }
  }
  return out;
}

// ── 화면 ─────────────────────────────────────────────

/** 안벽·바위가 함께 쓰는 높이별 젖음·이끼 띠(GLSL). seaWet(세계 위치) → (젖음 0~1, 이끼·따개비 띠 0~1). */
function wetGlsl(): string {
  const ampSum = waveTerms(SEA_WAVES).reduce((s, w) => s + w.a, 0);
  return /* glsl */ `
${wavesGlsl(SEA_WAVES)}
uniform float uSeaAmp;
uniform float uSeaLevel;
vec2 seaWet(vec3 wp) {
  // 안벽 앞 파(진폭은 안벽 앞 감쇠만큼): 지금 물 높이와 최근 파가 친 높이.
  vec3 n;
  float amp = uSeaAmp * seaShoreFade(0.0);
  float water = uSeaLevel + seaDisplace(wp.xz, uTime, amp, n).y;
  // 최근 파가 친 높이: 파고 + 물보라(불규칙한 위 경계). 그 위는 마른 콘크리트.
  float splash = uSeaLevel + amp * ${glf(ampSum)} + 0.3 + 0.35 * rNoise(vec2(dot(wp.xz, vec2(0.71, 0.7)) * 0.45, 3.0)) + 0.12 * rNoise(wp.xz * 2.3);
  float wetNow = 1.0 - smoothstep(water + 0.02, water + 0.35, wp.y);
  float wetRecent = 1.0 - smoothstep(splash - 0.25, splash + 0.15, wp.y);
  float wet = max(wetNow, 0.8 * wetRecent);
  // 물 닿는 높이 둘레(잔잔한 수면 −0.6 ~ +0.55): 이끼·따개비.
  float band = smoothstep(uSeaLevel + 0.65 + 0.2 * rNoise(wp.xz * 0.7), uSeaLevel + 0.1, wp.y) * smoothstep(uSeaLevel - 1.4, uSeaLevel - 0.5, wp.y);
  return vec2(wet, band);
}
`;
}

/**
 * 높이별 변화(prefix = 재질 varying 접두사, q = 표면 위 2차원 좌표(m) — 이끼·따개비 무늬용).
 * 따개비는 부드러운 잡음 점으로(계단 해시는 멀리서 바둑판처럼 깨진다), 화면 한 픽셀보다 작아지면 옅게 사라진다.
 */
const WET_PARTS = (prefix: string, q: string, barnacles = 1) => /* glsl */ `
vec2 ${prefix}Wet = seaWet(${prefix}W);
// 무늬 좌표를 돌려 쓴다(값 잡음 격자가 가로세로 계단으로 보이지 않게).
vec2 ${prefix}Q = mat2(0.8, -0.6, 0.6, 0.8) * (${q});
float ${prefix}Fp = length(fwidth(${prefix}Q));
// 이끼: 부드러운 얼룩(문턱을 넓게, 두 축척을 섞어 경계가 둥글게).
float ${prefix}MossN = rNoise(${prefix}Q * 1.3) * 0.6 + rNoise(${prefix}Q * 3.7 + 2.1) * 0.4;
float ${prefix}Moss = ${prefix}Wet.y * smoothstep(0.3, 0.72, ${prefix}MossN);
// 따개비: 9cm 칸마다 둥근 점(가운데·크기 무작위). 칸이 화면 한 픽셀에 가까워지면 평균(회색 기운)으로 넘긴다.
vec2 ${prefix}Bc = ${prefix}Q * 11.0;
vec2 ${prefix}Bi = floor(${prefix}Bc);
vec2 ${prefix}Bo = vec2(rHash(${prefix}Bi + 3.1), rHash(${prefix}Bi + 7.7)) * 0.6 + 0.2;
float ${prefix}Br = 0.08 + 0.14 * rHash(${prefix}Bi + 11.3);
float ${prefix}Bd = length(fract(${prefix}Bc) - ${prefix}Bo);
float ${prefix}Bpx = ${prefix}Fp * 11.0;
float ${prefix}Dot = (1.0 - smoothstep(${prefix}Br - ${prefix}Bpx, ${prefix}Br + ${prefix}Bpx, ${prefix}Bd)) * step(0.62, rHash(${prefix}Bi + 5.5));
${prefix}Dot = mix(${prefix}Dot, 0.06, smoothstep(0.25, 0.8, ${prefix}Bpx));
float ${prefix}Barn = ${glf(barnacles)} * ${prefix}Wet.y * ${prefix}Dot * smoothstep(0.35, 0.7, rNoise(${prefix}Q * 0.8 + 5.0)) * smoothstep(uSeaLevel - 0.3, uSeaLevel + 0.3, ${prefix}W.y);
// 띠 바탕: 젖은 콘크리트보다 어두운 갈녹색 물때, 그 위에 이끼(짙은 녹색)·따개비(흰 회색).
diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.55, 0.56, 0.45), ${prefix}Wet.y);
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.045, 0.06, 0.03), ${prefix}Moss * 0.85);
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.3, 0.3, 0.28), ${prefix}Barn * 0.45);
diffuseColor.rgb *= mix(1.0, 0.45, ${prefix}Wet.x);
`;

const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);

/** 바위 텍스처는 한 번만 받아 같이 쓴다(트랙을 바꿔 안벽을 다시 지어도 GPU 텍스처가 늘지 않게, trackMaterials.photoTexture와 같은 방식). */
const rockTextures = new Map<string, Texture>();
function rockTexture(key: string, map: 'color' | 'normal' | 'orm'): Texture {
  const id = `${key}_${map}`;
  const hit = rockTextures.get(id);
  if (hit) return refill(hit);
  const t = sceneTexture(assetUrl(`assets/props/tex/${id}.webp`));
  t.anisotropy = 4;
  if (map === 'color') t.colorSpace = SRGBColorSpace;
  rockTextures.set(id, t);
  return t;
}

export interface SeawallOptions {
  seaEdge: readonly (readonly [number, number])[];
  level: number;
  /** 해안선 점의 보도 높이. */
  topAt: (x: number, z: number) => number;
  /** 갓돌 안쪽 보도 재질(주변 바닥과 같은 것). */
  apronMaterial: Material;
  rocks: readonly RockSpot[];
}

export interface Seawall {
  group: Group;
  applyConditions(c: Conditions): void;
  dispose(): void;
}

const ROCK_KEYS = ['rock_a', 'rock_b'] as const;
/** 방파석 구역: 해안선을 따라 늘어선 범위를 3×3 칸 이하(한 변 500m 이상)로 나눠 화면 밖 칸은 그리지 않는다(scenery/tiles.ts). */
const ROCK_TILING = { divisions: 3, minSize: 500 };

export function buildSeawall(opts: SeawallOptions): Seawall {
  const group = new Group();
  group.name = 'seawall';
  const { wall, apron } = seawallGeometry(opts.seaEdge, opts.topAt, opts.level);
  const shared = { uSeaAmp: { value: 1 }, uSeaLevel: { value: opts.level } };
  const photo = typeof document !== 'undefined';
  const orm = photo ? photoTexture('concrete', 'orm') : null;
  const concrete = new MeshStandardMaterial({
    map: photo ? photoTexture('concrete', 'color') : null,
    normalMap: photo ? photoTexture('concrete', 'normal') : null,
    roughnessMap: orm,
    aoMap: orm,
    aoMapIntensity: 0.7,
    // 원본 콘크리트 사진이 누런 편이라 회색 쪽으로(항만 안벽은 회색 콘크리트).
    color: 0x8f969c,
    roughness: 1,
    metalness: 0,
  });
  patchMaterial(concrete, {
    key: 'apex-seawall',
    uniforms: shared,
    vertexHeader: 'varying vec3 vWallW;\nvarying vec2 vWallUv;',
    vertexAfter: [['#include <begin_vertex>', `vWallW = (modelMatrix * vec4(position, 1.0)).xyz; vWallUv = uv * ${glf(SEAWALL.texTile)};`]],
    fragmentHeader: WET_GLSL + 'varying vec3 vWallW;\nvarying vec2 vWallUv;\n' + wetGlsl(),
    fragmentAfter: [
      [
        '#include <map_fragment>',
        /* glsl */ `
// 갓돌 아래로 흘러내린 얼룩(세로 줄)과 소금기 낀 밝은 얼룩.
float wStreak = rNoise(vec2(vWallUv.x * 3.1, vWallW.y * 0.25)) * smoothstep(uSeaLevel + 0.4, uSeaLevel + 1.4, vWallW.y);
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(dot(diffuseColor.rgb, vec3(0.3, 0.55, 0.15))), 0.5);
diffuseColor.rgb *= 0.86 + 0.2 * rNoise(vWallUv * 0.37) - 0.12 * wStreak;
// 벽면 신축 이음(6m마다 세로 줄눈, 화면에서 가늘어지면 흐리게).
float wJw = fwidth(vWallUv.x) + 1e-4;
float wJoint = (1.0 - smoothstep(0.012, 0.012 + wJw, abs(fract(vWallUv.x / 6.0 + 0.5) - 0.5) * 6.0)) * step(abs(normalize(vNormal).y), 0.5);
diffuseColor.rgb *= 1.0 - 0.45 * wJoint;
${WET_PARTS('vWall', 'vWallUv')}
`,
      ],
      ['#include <roughnessmap_fragment>', 'roughnessFactor = mix(roughnessFactor, 0.16, vWallWet.x * (1.0 - vWallMoss * 0.5));'],
    ],
  });
  const wallMesh = new Mesh(wall, concrete);
  wallMesh.name = 'seawall-wall';
  wallMesh.receiveShadow = true;
  const apronMesh = new Mesh(apron, opts.apronMaterial);
  apronMesh.name = 'seawall-apron';
  apronMesh.receiveShadow = true;
  group.add(wallMesh, apronMesh);

  // 방파석: 모델 두 가지 × 인스턴싱(그림자는 드리우지 않는다 — 물가 낮은 바위라 티가 안 나고 그림자 패스가 무거워진다).
  const rockMats: MeshStandardMaterial[] = [];
  const rockMeshes: InstancedMesh[] = [];
  const loadedGeos: BufferGeometry[] = [];
  const m4 = new Matrix4();
  const q = new Quaternion();
  const e = new Euler();
  const p = new Vector3();
  const s = new Vector3();
  ROCK_KEYS.forEach((key, type) => {
    const spots = opts.rocks.filter((r) => r.type === type);
    if (!spots.length) return;
    const rorm = photo ? rockTexture(key, 'orm') : null;
    const mat = new MeshStandardMaterial({
      map: photo ? rockTexture(key, 'color') : null,
      normalMap: photo ? rockTexture(key, 'normal') : null,
      roughnessMap: rorm,
      aoMap: rorm,
      // 원본은 갈색 풍화암: 방파제 사석(화강암·콘크리트)처럼 회색 쪽으로.
      color: 0xb6bcc0,
      roughness: 1,
      metalness: 0,
    });
    patchMaterial(mat, {
      key: 'apex-rock',
      uniforms: shared,
      vertexHeader: 'varying vec3 vRockW;\nvarying vec3 vRockL;\nvarying vec3 vRockLN;',
      vertexAfter: [
        [
          '#include <worldpos_vertex>',
          // 바위 자기 좌표(m): 키운 크기만큼 늘여 바위에 붙은 세부 무늬(삼면 투영)를 실제 크기로.
          'vRockW = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;\nvRockL = transformed * length(instanceMatrix[0].xyz);\nvRockLN = normal;',
        ],
      ],
      fragmentHeader: WET_GLSL + 'varying vec3 vRockW;\nvarying vec3 vRockL;\nvarying vec3 vRockLN;\n' + wetGlsl(),
      fragmentAfter: [
        [
          '#include <map_fragment>',
          /* glsl */ `
#ifdef USE_MAP
// 작은 돌(20~50cm)을 1~3m로 키워 원래 uv 텍스처가 늘어져 보이므로, 같은 사진을 바위 자기 좌표로 삼면 투영(0.7m 한 장)해 섞는다.
{
  vec3 rw = pow(abs(normalize(vRockLN)), vec3(4.0));
  rw /= rw.x + rw.y + rw.z;
  vec3 rTri = texture2D(map, vRockL.yz / 0.7).rgb * rw.x + texture2D(map, vRockL.xz / 0.7 + 0.37).rgb * rw.y + texture2D(map, vRockL.xy / 0.7 + 0.71).rgb * rw.z;
  diffuseColor.rgb = mix(diffuseColor.rgb, diffuse * rTri, 0.6);
}
#endif
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(dot(diffuseColor.rgb, vec3(0.3, 0.55, 0.15))), 0.6);
` + WET_PARTS('vRock', 'vec2(vRockW.x + vRockW.y * 0.7, vRockW.z - vRockW.y * 0.7)', 0),
        ],
        ['#include <roughnessmap_fragment>', 'roughnessFactor = mix(roughnessFactor, 0.32, vRockWet.x);'],
      ],
    });
    rockMats.push(mat);
    // 해안선을 따라 길게 늘어선 바위를 구역으로 나눠(scenery/tiles.ts) 화면 밖 구역은 통째로 건너뛴다. 바위·순서는 그대로다.
    const xs = spots.map((r) => r.x);
    const zs = spots.map((r) => r.z);
    const tiles = groupByTile(xs, zs, boundedGrid(Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs), ROCK_TILING.divisions, ROCK_TILING.minSize));
    const meshes = tiles.map((ids, k) => {
      const mesh = new InstancedMesh(new BufferGeometry(), mat, ids.length);
      mesh.name = tiles.length > 1 ? `seawall-${key}:tile${k}` : `seawall-${key}`;
      mesh.castShadow = false;
      mesh.receiveShadow = true;
      ids.forEach((id, i) => {
        const r = spots[id]!;
        q.setFromEuler(e.set(r.rx, r.ry, r.rz));
        m4.compose(p.set(r.x, r.y, r.z), q, s.set(r.size, r.size, r.size));
        mesh.setMatrixAt(i, m4);
      });
      mesh.instanceMatrix.needsUpdate = true;
      // 모델이 오기 전에는 그리지 않는다.
      mesh.count = 0;
      rockMeshes.push(mesh);
      group.add(mesh);
      return { mesh, n: ids.length };
    });
    if (photo) {
      void sceneLoad(
        askAgain(() => loader.loadAsync(assetUrl(`assets/props/${key}.glb`))).then((gltf) => {
          let geo: BufferGeometry | undefined;
          gltf.scene.traverse((o) => {
            const m = o as Mesh;
            if (m.isMesh && !geo) geo = m.geometry;
          });
          if (!geo) return;
          loadedGeos.push(geo);
          for (const { mesh, n } of meshes) {
            mesh.geometry.dispose();
            mesh.geometry = geo;
            mesh.count = n;
            mesh.computeBoundingSphere();
          }
        }),
      );
    }
  });

  return {
    group,
    applyConditions(c: Conditions) {
      shared.uSeaAmp.value = seaState(c).amp;
    },
    dispose() {
      wall.dispose();
      apron.dispose();
      concrete.dispose();
      for (const m of rockMats) m.dispose();
      for (const m of rockMeshes) m.geometry.dispose();
      for (const g of loadedGeos) g.dispose();
    },
  };
}
