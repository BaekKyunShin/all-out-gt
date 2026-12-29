import {
  BufferGeometry,
  Color,
  DoubleSide,
  Float32BufferAttribute,
  ImageBitmapLoader,
  InstancedBufferAttribute,
  InstancedMesh,
  Matrix4,
  MeshStandardMaterial,
  NoColorSpace,
  Sphere,
  SRGBColorSpace,
  Texture,
  Vector3,
  Vector4,
} from 'three';
import { assetUrl } from '../../../core/assetUrl';
import { createRng } from '../../../core/rng';
import crowdMeta from '../../../data/crowdMeta.json';
import { patchMaterial } from '../../core/materialPatch';
import { sceneLoad } from '../../core/pendingLoads';

/** 관중 한 명의 자리: 앉은 골반 아래 줄 바닥(= 발 높이) 위치, 바라보는 방향(+z가 yaw로 돈 쪽 = 트랙). */
export interface Spectator {
  x: number;
  y: number;
  z: number;
  yaw: number;
}

/** 틀 크기(m): 폭, 아래·위 끝(줄 바닥 = 0), 시점마다 틀 가로 가운데(앉은 골반 기준, 그 시점 화면 오른쪽 +). */
export interface CrowdRect {
  w: number;
  y0: number;
  y1: number;
  cx: number[];
}

/** 구운 관중 아틀라스(scripts/assets/crowd.mjs). 열 = 자세 × 시점, 행 = 사람. */
export interface CrowdAtlasMeta {
  /** 사람 정면에서 그 사람의 왼쪽(+)으로 돈 카메라 방위(도), 고른 간격. */
  views: number[];
  poses: string[];
  seated: boolean[];
  frame: number[];
  cols: number;
  rows: number;
  rect: { sit: CrowdRect; stand: CrowdRect };
  standForward: number;
  /** topLum = 윗옷 밝기 중앙값(선형): 옷 색을 바꿀 때 주름 밝기 기준. */
  people: { key: string; row: number; height: number; topLum: number }[];
}

export const CROWD_ATLAS = crowdMeta as CrowdAtlasMeta;

/** 아틀라스 자세 번호(crowd.mjs POSES 순서). */
export const CROWD_POSE = { sit: 0, clapA: 1, clapB: 2, stand: 3, cheerA: 4, cheerB: 5 } as const;

/** 거리별 비용: far(m)보다 먼 관중은 시점·자세를 섞지 않고 가장 가까운 프레임 하나만 읽는다. */
export const CROWD_LOD = { far: 70 } as const;

export function crowdFar(distance: number): boolean {
  return distance > CROWD_LOD.far;
}

export interface CrowdInstance extends Spectator {
  /** 아틀라스 행(사람). */
  person: number;
  /** 좌우를 뒤집어 그린다(같은 스캔도 다른 사람처럼). */
  mirror: boolean;
  /** 윗옷 색(선형 RGB), null이면 스캔 원래 옷. */
  tint: [number, number, number] | null;
  /** 키 배율. */
  scale: number;
  /** 행동 난수: 일어설 문턱, 박수 문턱, 위상, 박자(0~1). */
  r: [number, number, number, number];
}

const lin = (hex: number): [number, number, number] => {
  const c = new Color(hex);
  return [c.r, c.g, c.b];
};

/**
 * 윗옷 팔레트(선형) + 무게: 응원 팀 색(빨강·주황·남색·청록·초록·파랑·노랑)과 평상복(검정·흰색·회색·하늘·자주·분홍·베이지).
 * 실제 서킷 관중처럼 팀 색이 눈에 띄되 평상복이 바탕을 이룬다.
 */
const TINTS: readonly [[number, number, number], number][] = [
  [lin(0xc4101f), 12],
  [lin(0xff7300), 9],
  [lin(0x1c2752), 9],
  [lin(0x141414), 10],
  [lin(0xf0f0ee), 8],
  [lin(0x6e7175), 6],
  [lin(0x009e94), 5],
  [lin(0x0b5d43), 4],
  [lin(0x1d5fc4), 6],
  [lin(0xf2c200), 4],
  [lin(0x7fb2e0), 4],
  [lin(0x6a1b2e), 3],
  [lin(0xe0679b), 2],
  [lin(0xb8a27a), 2],
];
const TINT_TOTAL = TINTS.reduce((s, [, w]) => s + w, 0);
/** 윗옷 색을 바꾸는 비율(나머지는 스캔 원래 옷). */
const TINT_SHARE = 0.6;

/**
 * 자리 목록 → 그릴 관중(결정론적). 목록에서 이웃한 자리(옆자리)는 두 칸 앞까지 같은 스캔이 오지 않게 고른다.
 */
export function crowdInstances(spots: readonly Spectator[], atlas: CrowdAtlasMeta, seed: number): CrowdInstance[] {
  const rng = createRng((seed ^ 0xc20d) >>> 0);
  const n = atlas.people.length;
  const out: CrowdInstance[] = [];
  for (const [i, sp] of spots.entries()) {
    const avoid = new Set([out[i - 1]?.person, out[i - 2]?.person]);
    let person = rng.int(0, n - 1);
    for (let k = 0; avoid.has(person) && k < n; k++) person = (person + 1) % n;
    let tint: [number, number, number] | null = null;
    if (rng.chance(TINT_SHARE)) {
      let w = rng.next() * TINT_TOTAL;
      let pick = TINTS[TINTS.length - 1]![0];
      for (const [c, cw] of TINTS) {
        w -= cw;
        if (w <= 0) {
          pick = c;
          break;
        }
      }
      // 같은 팔레트 색도 천·빛바램에 따라 조금씩 다르게.
      const shade = rng.range(0.8, 1.12);
      tint = [Math.min(1, pick[0] * shade), Math.min(1, pick[1] * shade), Math.min(1, pick[2] * shade)];
    }
    out.push({
      x: sp.x,
      y: sp.y,
      z: sp.z,
      yaw: sp.yaw,
      person,
      mirror: rng.chance(0.5),
      tint,
      scale: rng.range(0.94, 1.06),
      r: [rng.next(), rng.next(), rng.next(), rng.next()],
    });
  }
  return out;
}

/** 사람 정면 기준 카메라 방위(도) → 구운 시점 둘(k0, k1)과 섞는 비율 t. 범위 밖은 끝 시점. 셰이더 crowdView와 같은 식. */
export function crowdView(phiDeg: number, views: readonly number[]): { k0: number; k1: number; t: number } {
  const n = views.length;
  const step = (views[n - 1]! - views[0]!) / (n - 1);
  const f = Math.min(n - 1, Math.max(0, (phiDeg - views[0]!) / step));
  const k0 = Math.min(Math.floor(f), n - 1);
  return { k0, k1: Math.min(k0 + 1, n - 1), t: f - k0 };
}

const fract = (x: number) => x - Math.floor(x);
const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** 자세 규칙 손잡이(셰이더 상수와 같은 값). */
export const CROWD_BEHAVIOR = {
  /** 사람마다 흥분도가 느리게 오르내리는 폭·빠르기(rad/s). */
  wander: 0.07,
  wanderRate: 0.23,
  /** 일어설 문턱 = standMin + standSpan × 난수. 문턱 근처 ±standBlend에서 앉음 ↔ 섬을 섞는다. */
  standMin: 0.24,
  standSpan: 0.82,
  standBlend: 0.012,
  /** 박수 문턱 = clapMin + clapSpan × 난수, 박수 빠르기(회/초). */
  clapMin: 0.12,
  clapSpan: 0.8,
  clapRate: [1.7, 2.9],
  /** 선 사람이 문턱보다 이만큼 더 흥분하면 환호(팔 흔들기·제자리 뛰기). */
  cheerOver: 0.1,
  cheerRate: [1.2, 2.0],
  bob: 0.05,
} as const;

/**
 * 흥분도(0~1)·시각(초)·행동 난수 → 이번 프레임 자세. 앉음↔섬 문턱 근처에서만 from(앉음)·to(섬)를 t로 섞고,
 * 그 밖에는 from = to(박수·환호는 두 프레임을 번갈아 보인다). bob = 환호하며 제자리 뛰는 높이(m).
 * 셰이더(VERTEX_HEADER crowdPose)와 같은 규칙.
 */
export function crowdPose(hype: number, time: number, r: readonly number[]): { from: number; to: number; t: number; bob: number } {
  const B = CROWD_BEHAVIOR;
  const [rs, rc, ph, tempo] = r as [number, number, number, number];
  const h = hype + B.wander * Math.sin(time * B.wanderRate + ph * 40);
  const standAt = B.standMin + B.standSpan * rs;
  const st = smooth(standAt - B.standBlend, standAt + B.standBlend, h);
  const clapRate = B.clapRate[0] + (B.clapRate[1] - B.clapRate[0]) * tempo;
  const clapping = h > B.clapMin + B.clapSpan * rc;
  const seated = clapping ? (fract(time * clapRate + ph) < 0.5 ? CROWD_POSE.clapA : CROWD_POSE.clapB) : CROWD_POSE.sit;
  const cheering = h > standAt + B.cheerOver;
  const cheerPhase = fract(time * (B.cheerRate[0] + (B.cheerRate[1] - B.cheerRate[0]) * tempo) + ph * 3.1);
  const standing = cheering ? (cheerPhase < 0.5 ? CROWD_POSE.cheerA : CROWD_POSE.cheerB) : CROWD_POSE.stand;
  const bob = cheering ? B.bob * Math.max(0, Math.sin(cheerPhase * Math.PI * 2)) * st : 0;
  if (st <= 0) return { from: seated, to: seated, t: 0, bob: 0 };
  if (st >= 1) return { from: standing, to: standing, t: 0, bob };
  return { from: seated, to: standing, t: st, bob };
}

/** 연출 단계(src/app/showtime.ts ShowPhase와 같은 이름). */
export type CrowdMoment = 'intro' | 'grid' | 'race' | 'finish' | 'results';

/** 단계별 관중 흥분도 목표. lights = 켜진 출발 신호등 수(0~5): 켜질수록 술렁인다. */
export function crowdHypeTarget(moment: CrowdMoment, lights: number): number {
  switch (moment) {
    case 'intro':
      return 0.38;
    case 'grid':
      return 0.36 + 0.04 * Math.min(5, Math.max(0, lights));
    case 'race':
      return 0.17;
    case 'finish':
      return 0.96;
    case 'results':
      return 0.86;
  }
}

/** 흥분도 따라가기: 오를 때는 빠르게(초당 0.6), 가라앉을 때는 천천히(초당 0.12). */
export function stepCrowdHype(current: number, target: number, dt: number): number {
  if (target > current) return Math.min(target, current + 0.6 * dt);
  return Math.max(target, current - 0.12 * dt);
}

/** 모든 관중이 함께 쓰는 흥분도(게임이 연출 단계에 맞춰 바꾼다, 0~1). */
export const CROWD_HYPE = { value: crowdHypeTarget('race', 0) };

const VIEW_STEP = (CROWD_ATLAS.views[CROWD_ATLAS.views.length - 1]! - CROWD_ATLAS.views[0]!) / (CROWD_ATLAS.views.length - 1);
const glf = (x: number) => (Number.isInteger(x) ? `${x}.0` : `${x}`);
const glArr = (a: readonly number[]) => a.map(glf).join(', ');
const B = CROWD_BEHAVIOR;

/** 사람마다 흥분도 → 자세(crowd.ts crowdPose와 같은 규칙). 관중 판·깃발 셰이더가 같이 쓴다. */
const POSE_GLSL = /* glsl */ `
float crowdExcite(float hype, float time, vec4 r) {
  return hype + ${glf(B.wander)} * sin(time * ${glf(B.wanderRate)} + r.z * 40.0);
}
float crowdStandAt(vec4 r) {
  return ${glf(B.standMin)} + ${glf(B.standSpan)} * r.x;
}
float crowdCheerPhase(float time, vec4 r) {
  return fract(time * (${glf(B.cheerRate[0])} + ${glf(B.cheerRate[1] - B.cheerRate[0])} * r.w) + r.z * 3.1);
}
// 반환: x from, y to, z 섞기, w 제자리 뛰기(m).
vec4 crowdPose(float hype, float time, vec4 r) {
  float h = crowdExcite(hype, time, r);
  float standAt = crowdStandAt(r);
  float st = smoothstep(standAt - ${glf(B.standBlend)}, standAt + ${glf(B.standBlend)}, h);
  float clapRate = ${glf(B.clapRate[0])} + ${glf(B.clapRate[1] - B.clapRate[0])} * r.w;
  bool clapping = h > ${glf(B.clapMin)} + ${glf(B.clapSpan)} * r.y;
  float seated = clapping ? (fract(time * clapRate + r.z) < 0.5 ? 1.0 : 2.0) : 0.0;
  bool cheering = h > standAt + ${glf(B.cheerOver)};
  float cheerPhase = crowdCheerPhase(time, r);
  float standing = cheering ? (cheerPhase < 0.5 ? 4.0 : 5.0) : 3.0;
  float bob = cheering ? ${glf(B.bob)} * max(0.0, sin(cheerPhase * 6.28318531)) * st : 0.0;
  if (st <= 0.0) return vec4(seated, seated, 0.0, 0.0);
  if (st >= 1.0) return vec4(standing, standing, 0.0, bob);
  return vec4(seated, standing, st, bob);
}
`;

/**
 * 정점: 판을 카메라 쪽으로 세로축 회전, 자세(흥분도) → 이번에 읽을 프레임 둘(자세·시점)과 섞는 비율,
 * 두 프레임 틀을 덮는 판 크기, 프레임마다 틀 안 좌표(0~1). 판은 카메라 쪽으로 조금 당겨 자기 좌석 등받이에 묻히지 않게 한다.
 */
const VERTEX_HEADER = /* glsl */ `
attribute vec4 aCrowd;
attribute vec4 aCrowdR;
attribute vec4 aTint;
uniform float uCrowdHype;
uniform vec4 uCrowdGrid;
varying vec4 vCrowdUv;
varying vec4 vCrowdCell;
varying vec4 vCrowdMix;
varying vec4 vCrowdTint;
varying float vCrowdYaw;
const float C_VIEWS = ${glf(CROWD_ATLAS.views.length)};
const float C_VIEW0 = ${glf((CROWD_ATLAS.views[0]! * Math.PI) / 180)};
const float C_VSTEP = ${glf((VIEW_STEP * Math.PI) / 180)};
const vec3 C_SIT = vec3(${glArr([CROWD_ATLAS.rect.sit.w, CROWD_ATLAS.rect.sit.y0, CROWD_ATLAS.rect.sit.y1])});
const vec3 C_STAND = vec3(${glArr([CROWD_ATLAS.rect.stand.w, CROWD_ATLAS.rect.stand.y0, CROWD_ATLAS.rect.stand.y1])});
const float C_CX_SIT[${CROWD_ATLAS.views.length}] = float[](${glArr(CROWD_ATLAS.rect.sit.cx)});
const float C_CX_STAND[${CROWD_ATLAS.views.length}] = float[](${glArr(CROWD_ATLAS.rect.stand.cx)});
// 틀: x0, x1(가로 범위), y0, y1. 자세 0~2는 앉은 틀.
vec4 crowdRect(float pose, float view) {
  int k = int(view + 0.5);
  if (pose < 2.5) return vec4(C_CX_SIT[k] - C_SIT.x * 0.5, C_CX_SIT[k] + C_SIT.x * 0.5, C_SIT.y, C_SIT.z);
  return vec4(C_CX_STAND[k] - C_STAND.x * 0.5, C_CX_STAND[k] + C_STAND.x * 0.5, C_STAND.y, C_STAND.z);
}
` + POSE_GLSL;

const VERTEX = /* glsl */ `
vec3 cBase = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
float cScale = length(instanceMatrix[0].xyz);
vec3 cTo = cameraPosition - cBase;
float cDist = length(cTo);
cTo.y = 0.0;
float cLen = length(cTo);
cTo = cLen > 1e-4 ? cTo / cLen : vec3(0.0, 0.0, 1.0);
vec3 cRight = vec3(cTo.z, 0.0, -cTo.x);
// 사람 정면(F)·왼쪽(L) 기준 카메라 방위. 뒤집은 사람은 반대 방위의 프레임을 좌우로 뒤집어 쓴다.
float cYaw = aCrowd.x;
vec3 cF = vec3(sin(cYaw), 0.0, cos(cYaw));
vec3 cL = vec3(cos(cYaw), 0.0, -sin(cYaw));
float cM = aCrowd.w > 0.5 ? -1.0 : 1.0;
float cPhi = atan(dot(cTo, cL), dot(cTo, cF)) * cM;
float cFv = clamp((cPhi - C_VIEW0) / C_VSTEP, 0.0, C_VIEWS - 1.0);
float cK0 = min(floor(cFv), C_VIEWS - 1.0);
float cK1 = min(cK0 + 1.0, C_VIEWS - 1.0);
// 시점 섞기를 가운데로 몰아 두 프레임이 겹쳐 보이는(이중상) 각을 줄인다.
float cTv = smoothstep(0.15, 0.85, cFv - cK0);
float cNear = floor(cFv + 0.5);
vec4 cPose = crowdPose(uCrowdHype, uTime, aCrowdR);
// 읽을 프레임 둘: 앉음↔섬을 섞는 동안은 가까운 시점 하나에서 두 자세, 아니면 한 자세의 이웃 시점 둘.
float cP0 = cPose.x;
float cP1 = cPose.x;
float cV0 = cK0;
float cV1 = cK1;
float cMix = cTv;
if (cPose.z > 0.0) {
  cP1 = cPose.y;
  cV0 = cNear;
  cV1 = cNear;
  cMix = cPose.z;
}
// 먼 관중: 가장 가까운 프레임 하나만(조각 셰이더가 두 번째를 읽지 않는다).
if (cDist > ${glf(CROWD_LOD.far)}) {
  cV0 = cNear;
  cV1 = cNear;
  cP0 = cMix > 0.5 ? cP1 : cP0;
  cP1 = cP0;
  cMix = 0.0;
}
if (cP0 == cP1 && cV0 == cV1) cMix = 0.0;
vec4 cR0 = crowdRect(cP0, cV0);
vec4 cR1 = crowdRect(cP1, cV1);
// 판 = 두 틀을 덮는 범위. 틀 가로 좌표 cFx = 판 가로 × cM(뒤집은 사람은 반대) — 정점을 뒤집지 않아 삼각형 앞면이 그대로다.
float cX0 = min(cR0.x, cR1.x);
float cX1 = max(cR0.y, cR1.y);
float cY0 = min(cR0.z, cR1.z);
float cY1 = max(cR0.w, cR1.w);
float cBx = cM > 0.0 ? mix(cX0, cX1, position.x + 0.5) : mix(-cX1, -cX0, position.x + 0.5);
float cFx = cBx * cM;
float cFy = mix(cY0, cY1, position.y);
vCrowdUv = vec4((cFx - cR0.x) / (cR0.y - cR0.x), (cFy - cR0.z) / (cR0.w - cR0.z), (cFx - cR1.x) / (cR1.y - cR1.x), (cFy - cR1.z) / (cR1.w - cR1.z));
vCrowdCell = vec4(cP0 * C_VIEWS + cV0, aCrowd.y, cP1 * C_VIEWS + cV1, aCrowd.y);
vCrowdMix = vec4(cMix, cM, aCrowd.y, cFy);
vCrowdTint = aTint;
vCrowdYaw = cYaw;
// 가만히 앉은 사람은 윗몸이 아주 조금 흔들린다(위로 갈수록).
float cSway = cPose.x < 0.5 && cPose.z == 0.0 ? sin(uTime * (0.55 + aCrowdR.w * 0.5) + aCrowdR.z * 31.0) * 0.012 * max(0.0, cFy - 0.5) : 0.0;
transformed = cRight * (cBx + cSway) + vec3(0.0, cFy + cPose.w / cScale, 0.0);
// 카메라 쪽으로 당긴다(자기 좌석 등받이·옆 사람 판에 묻히지 않게, 화면 크기는 그대로).
vec3 cToCam = cameraPosition - cBase;
transformed += normalize(cToCam) * (0.32 / cScale);
`;

const FRAGMENT_HEADER = /* glsl */ `
uniform sampler2D uCrowdColor;
uniform sampler2D uCrowdNormal;
uniform vec4 uCrowdGrid;
uniform float uCrowdLum[${CROWD_ATLAS.people.length}];
uniform vec4 uCrowdLook;
varying vec4 vCrowdUv;
varying vec4 vCrowdCell;
varying vec4 vCrowdMix;
varying vec4 vCrowdTint;
varying float vCrowdYaw;
vec3 cNormalW = vec3(0.0, 0.0, 1.0);
float cAo = 1.0;
vec3 crowdOct(vec2 f) {
  vec3 n = vec3(f.x, f.y, 1.0 - abs(f.x) - abs(f.y));
  float t = max(-n.z, 0.0);
  n.x += n.x >= 0.0 ? -t : t;
  n.y += n.y >= 0.0 ? -t : t;
  return normalize(n);
}
vec2 crowdAtlas(vec2 cell, vec2 uv) {
  return vec2((cell.x + clamp(uv.x, 0.0, 1.0)) / uCrowdGrid.x, (cell.y + 1.0 - clamp(uv.y, 0.0, 1.0)) / uCrowdGrid.y);
}
float crowdInside(vec2 uv) {
  return step(0.0, uv.x) * step(uv.x, 1.0) * step(0.0, uv.y) * step(uv.y, 1.0);
}
`;

/**
 * 색·노멀 프레임 읽기 → 바탕색(윗옷은 팔레트 색으로 바꿀 수 있다), 덮임, 사람 기준 노멀 → 월드 노멀.
 * 두 프레임은 덮임 가중으로 섞는다(한쪽만 덮인 가장자리에서 빈 곳 색이 끼지 않게).
 */
const COLOR = /* glsl */ `
vec2 cA0 = crowdAtlas(vCrowdCell.xy, vCrowdUv.xy);
vec4 cC0 = texture2D(uCrowdColor, cA0);
vec4 cN0 = texture2D(uCrowdNormal, cA0);
float cW0 = cC0.a * crowdInside(vCrowdUv.xy);
vec4 cC = vec4(cC0.rgb * cW0, cW0);
vec4 cN = vec4(crowdOct(cN0.rg * 2.0 - 1.0) * cW0, cN0.b * cW0);
float cAlpha = cW0;
if (vCrowdMix.x > 0.001) {
  vec2 cA1 = crowdAtlas(vCrowdCell.zw, vCrowdUv.zw);
  vec4 cC1 = texture2D(uCrowdColor, cA1);
  vec4 cN1 = texture2D(uCrowdNormal, cA1);
  float cW1 = cC1.a * crowdInside(vCrowdUv.zw);
  float b = vCrowdMix.x;
  cC = cC * (1.0 - b) + vec4(cC1.rgb * cW1, cW1) * b;
  cN = cN * (1.0 - b) + vec4(crowdOct(cN1.rg * 2.0 - 1.0) * cW1, cN1.b * cW1) * b;
  cAlpha = cC.a;
}
vec3 cAlbedo = cC.rgb / max(cC.a, 1e-4);
float cMask = cN.a / max(cC.a, 1e-4);
vec3 cNl = normalize(cN.xyz + vec3(0.0, 0.0, 1e-4));
// 윗옷 색 바꾸기: 원래 옷 밝기(사람별 중앙값) 대비 주름 밝기를 살려 팔레트 색에 곱한다.
float cLumP = uCrowdLum[int(vCrowdMix.z + 0.5)];
float cL = dot(cAlbedo, vec3(0.2126, 0.7152, 0.0722));
vec3 cRe = vCrowdTint.rgb * clamp(cL / max(cLumP, 0.006), 0.2, 2.2);
cAlbedo = mix(cAlbedo, cRe, smoothstep(0.15, 0.5, cMask) * vCrowdTint.a);
// 뒤집은 사람은 노멀 x도 뒤집고, 바라보는 방향(yaw)으로 돌려 월드로.
cNl.x *= vCrowdMix.y;
float cCy = cos(vCrowdYaw);
float cSy = sin(vCrowdYaw);
cNormalW = normalize(vec3(cNl.x * cCy + cNl.z * cSy, cNl.y, -cNl.x * cSy + cNl.z * cCy));
// 아래쪽(다리·무릎)은 앞줄 등받이·옆 사람에 가려 빛을 덜 받는다.
cAo = mix(uCrowdLook.x, 1.0, smoothstep(0.15, 1.05, vCrowdMix.w));
diffuseColor.rgb *= cAlbedo * (1.0 - uWetness * 0.12);
diffuseColor.a = cAlpha;
// 시험용(uCrowdLook.w): 1 = 빛만(회색 바탕).
if (uCrowdLook.w > 0.5) diffuseColor.rgb = vec3(0.5);
`;

const NORMAL = /* glsl */ `
normal = normalize((viewMatrix * vec4(cNormalW, 0.0)).xyz);
// 판 그림에서는 시선 반대쪽 면이 보일 수 없다: 스치는 각의 흰 반사가 생기지 않게 시선 쪽으로 당긴다.
vec3 cV = normalize(vViewPosition);
normal = normalize(normal + cV * max(0.0, 0.3 - dot(normal, cV)));
`;

const ROUGHNESS = /* glsl */ `
roughnessFactor = mix(0.86, 0.5, uWetness * 0.6);
`;

/**
 * 가림: 아래쪽(다리)일수록 간접광을 덜 받고, 관중석 지붕이 위쪽 하늘을 가려 위를 보는 면(어깨·손등·허벅지 윗면)은
 * 하늘빛을 덜 받는다(하늘빛은 트인 앞쪽에서 온다).
 */
const LIGHTING = /* glsl */ `
if (uCrowdLook.w > 1.5) {
  reflectedLight.directDiffuse = vec3(0.0);
  reflectedLight.directSpecular = vec3(0.0);
  reflectedLight.indirectDiffuse = vec3(0.0);
  reflectedLight.indirectSpecular = vec3(0.0);
}
float cRoof = mix(1.0, uCrowdLook.z, smoothstep(0.1, 0.85, cNormalW.y));
reflectedLight.indirectDiffuse *= cAo * cRoof;
reflectedLight.indirectSpecular *= cAo * cAo * cRoof;
reflectedLight.directDiffuse *= mix(1.0, cAo, 0.5);
`;

const EMISSIVE = /* glsl */ `
{
  float cYawF = vCrowdYaw;
  vec3 cFlood = normalize(vec3(sin(cYawF) * 0.55, 0.85, cos(cYawF) * 0.55));
  float cLit = 0.12 + 0.88 * max(0.0, dot(cNormalW, cFlood));
  // 노을(0.6)에는 약하게, 밤(1)에 제대로.
  totalEmissiveRadiance += diffuseColor.rgb * uStreetLights * uStreetLights * uCrowdLook.y * cLit * mix(0.6, 1.0, cAo);
}
// 시험용(uCrowdLook.w): 2 = 바탕색만(빛 없이).
if (uCrowdLook.w > 1.5) totalEmissiveRadiance = cAlbedo;
`;

/**
 * 깃발 무늬(선형 RGB 세 줄): 서킷 관중석에서 흔히 보이는 나라 깃발과 주황 응원기.
 * pattern 0 = 가로 줄(위 → 아래), 1 = 세로 줄(깃대 쪽 → 끝).
 */
const FLAGS: readonly { colors: [number, number, number][]; pattern: 0 | 1 }[] = [
  { colors: [lin(0xae1c28), lin(0xf2f2f2), lin(0x21468b)], pattern: 0 },
  { colors: [lin(0x009246), lin(0xf2f2f2), lin(0xce2b37)], pattern: 1 },
  { colors: [lin(0x141414), lin(0xdd0000), lin(0xffce00)], pattern: 0 },
  { colors: [lin(0x0055a4), lin(0xf2f2f2), lin(0xef4135)], pattern: 1 },
  { colors: [lin(0x141414), lin(0xfdda24), lin(0xef3340)], pattern: 1 },
  { colors: [lin(0xc8102e), lin(0xf2f2f2), lin(0xc8102e)], pattern: 0 },
  { colors: [lin(0x006847), lin(0xf2f2f2), lin(0xce1126)], pattern: 1 },
  { colors: [lin(0xc60b1e), lin(0xffc400), lin(0xc60b1e)], pattern: 0 },
  { colors: [lin(0xce2939), lin(0xf2f2f2), lin(0x477050)], pattern: 0 },
  { colors: [lin(0x169b62), lin(0xf2f2f2), lin(0xff883e)], pattern: 1 },
  { colors: [lin(0xff7300), lin(0xff7300), lin(0x1c1c1c)], pattern: 0 },
];

export interface FlagBearer {
  /** crowdInstances 목록 번호. */
  index: number;
  colors: [number, number, number][];
  pattern: 0 | 1;
  /** 깃대를 드는 쪽(그 사람의 왼쪽 +1, 오른쪽 −1). */
  side: 1 | -1;
}

/** 깃발 든 관중(결정론적): 흥분하면 먼저 일어서는 사람(일어설 문턱 난수 < 0.3) 중 일부, 목록에서 4칸 이상 떨어지게. */
export function crowdFlagBearers(list: readonly CrowdInstance[], seed: number): FlagBearer[] {
  const rng = createRng((seed ^ 0xf1a6) >>> 0);
  const out: FlagBearer[] = [];
  let last = -Infinity;
  for (const [i, c] of list.entries()) {
    if (c.r[0] >= 0.3 || i - last < 4) continue;
    if (!rng.chance(0.11)) continue;
    const f = FLAGS[rng.int(0, FLAGS.length - 1)]!;
    out.push({ index: i, colors: f.colors, pattern: f.pattern, side: rng.chance(0.5) ? 1 : -1 });
    last = i;
  }
  return out;
}

/** 깃발 한 장: 천(가로 8 × 세로 4칸) + 깃대(판 1장). position = (u, v, 종류 0 천 · 1 깃대). */
const FLAG_COLS = 8;
const FLAG_ROWS = 4;
function flagGeometry(): BufferGeometry {
  const pos: number[] = [];
  const idx: number[] = [];
  for (let j = 0; j <= FLAG_ROWS; j++) for (let i = 0; i <= FLAG_COLS; i++) pos.push(i / FLAG_COLS, j / FLAG_ROWS, 0);
  for (let j = 0; j < FLAG_ROWS; j++) {
    for (let i = 0; i < FLAG_COLS; i++) {
      const a = j * (FLAG_COLS + 1) + i;
      idx.push(a, a + 1, a + FLAG_COLS + 1, a + 1, a + FLAG_COLS + 2, a + FLAG_COLS + 1);
    }
  }
  const p0 = pos.length / 3;
  pos.push(0, 0, 1, 1, 0, 1, 0, 1, 1, 1, 1, 1);
  idx.push(p0, p0 + 1, p0 + 2, p0 + 2, p0 + 1, p0 + 3);
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new Float32BufferAttribute(pos.map((_, k) => (k % 3 === 2 ? 1 : 0)), 3));
  g.setIndex(idx);
  g.boundingSphere = new Sphere(new Vector3(0, 2.6, 0), 1.9);
  return g;
}

/** 8비트 선형 RGB 셋을 실수 하나에(24비트 정수라 float32에 정확히 들어간다). */
const packRgb = (c: readonly number[]) => Math.round(c[0]! * 255) * 65536 + Math.round(c[1]! * 255) * 256 + Math.round(c[2]! * 255);

/**
 * 깃발: 든 사람이 일어나 환호할 때만 솟아(아니면 한 점으로 접혀 그려지지 않는다) 환호 박자에 맞춰 좌우로 흔들고,
 * 천은 끝으로 갈수록 크게 물결친다.
 */
const FLAG_VERTEX_HEADER =
  /* glsl */ `
attribute vec4 aFlag;
attribute vec4 aFlagR;
attribute vec3 aFlagC;
uniform float uCrowdHype;
varying vec4 vFlag;
varying vec3 vFlagC0;
varying vec3 vFlagC1;
varying vec3 vFlagC2;
vec3 flagUnpack(float p) {
  float r = floor(p / 65536.0);
  float g = floor((p - r * 65536.0) / 256.0);
  return vec3(r, g, p - r * 65536.0 - g * 256.0) / 255.0;
}
` + POSE_GLSL;

const FLAG_VERTEX = /* glsl */ `
vec3 fF = vec3(sin(aFlag.x), 0.0, cos(aFlag.x));
vec3 fL = vec3(cos(aFlag.x), 0.0, -sin(aFlag.x));
float fSide = aFlag.y;
float fH = crowdExcite(uCrowdHype, uTime, aFlagR);
float fCheer = crowdStandAt(aFlagR) + ${glf(B.cheerOver)};
float fUp = smoothstep(fCheer - 0.015, fCheer + 0.015, fH);
float fPhase = crowdCheerPhase(uTime, aFlagR);
float fBob = ${glf(B.bob)} * max(0.0, sin(fPhase * 6.28318531)) * fUp;
// 깃대: 손(머리 위)에서 바깥쪽으로 기울이고 환호 박자에 맞춰 좌우로 흔든다.
float fSway = fSide * (0.25 + 0.32 * sin(fPhase * 6.28318531));
vec3 fD = normalize(vec3(0.0, cos(fSway), 0.0) + fL * sin(fSway));
vec3 fW = normalize(cross(fD, fF)) * fSide;
vec3 fHand = vec3(0.0, 1.95 + fBob, 0.0);
vec3 fPos;
vec3 fN;
if (position.z > 0.5) {
  vec3 fBase = (modelMatrix * instanceMatrix * vec4(fHand, 1.0)).xyz;
  vec3 fCam = normalize(cameraPosition - fBase);
  vec3 fAcross = normalize(cross(fD, fCam) + vec3(1e-5));
  fPos = fHand + fD * mix(-0.35, 1.2, position.y) + fAcross * (position.x - 0.5) * 0.03;
  fN = fCam;
} else {
  float fT = uTime * (5.5 + 2.5 * aFlagR.w) + aFlagR.z * 20.0;
  float u = position.x;
  float fWave = (sin(u * 6.0 - fT) * 0.11 + sin(u * 11.0 - fT * 1.6) * 0.03) * u;
  float fSlope = (cos(u * 6.0 - fT) * 0.66 + cos(u * 11.0 - fT * 1.6) * 0.33) * u + (sin(u * 6.0 - fT) * 0.11 + sin(u * 11.0 - fT * 1.6) * 0.03);
  fPos = fHand + fD * (1.2 - position.y * 0.55) + fW * (u * 0.85) + fF * fWave - vec3(0.0, 0.05 * u * u, 0.0);
  fN = normalize(fF - fW * fSlope / 0.85);
}
// 서 있지 않으면 한 점으로 접는다(삼각형이 사라진다).
fPos = mix(fHand, fPos, fUp);
vFlag = vec4(position.xy, position.z, aFlag.z);
vFlagC0 = flagUnpack(aFlagC.x);
vFlagC1 = flagUnpack(aFlagC.y);
vFlagC2 = flagUnpack(aFlagC.z);
`;

const FLAG_FRAGMENT_HEADER = /* glsl */ `
varying vec4 vFlag;
varying vec3 vFlagC0;
varying vec3 vFlagC1;
varying vec3 vFlagC2;
`;

const FLAG_COLOR = /* glsl */ `
{
  float s = vFlag.w > 0.5 ? vFlag.x : vFlag.y;
  vec3 c = s < 0.3333 ? vFlagC0 : s < 0.6667 ? vFlagC1 : vFlagC2;
  diffuseColor.rgb = vFlag.z > 0.5 ? vec3(0.04) : c * (1.0 - uWetness * 0.15);
}
`;

const FLAG_EMISSIVE = /* glsl */ `
totalEmissiveRadiance += diffuseColor.rgb * uStreetLights * uStreetLights * 0.25;
`;

function buildFlags(list: readonly CrowdInstance[], seed: number): { mesh: InstancedMesh; material: MeshStandardMaterial } | null {
  const bearers = crowdFlagBearers(list, seed);
  if (bearers.length === 0) return null;
  const material = new MeshStandardMaterial({ color: 0xffffff, roughness: 0.75, metalness: 0, side: DoubleSide });
  patchMaterial(material, {
    key: 'apex-crowd-flag',
    uniforms: { uCrowdHype: CROWD_HYPE },
    vertexHeader: FLAG_VERTEX_HEADER,
    fragmentHeader: FLAG_FRAGMENT_HEADER,
    vertexAfter: [
      ['#include <beginnormal_vertex>', FLAG_VERTEX + '\nobjectNormal = fN;'],
      ['#include <begin_vertex>', 'transformed = fPos;'],
    ],
    fragmentAfter: [
      ['#include <color_fragment>', FLAG_COLOR],
      ['#include <emissivemap_fragment>', FLAG_EMISSIVE],
      // 관중과 같이 지붕 아래: 위쪽 하늘빛을 덜 받는다.
      ['#include <aomap_fragment>', 'reflectedLight.indirectDiffuse *= 0.7;\nreflectedLight.indirectSpecular *= 0.5;'],
    ],
  });
  const mesh = new InstancedMesh(flagGeometry(), material, bearers.length);
  const a = new Float32Array(bearers.length * 4);
  const r = new Float32Array(bearers.length * 4);
  const col = new Float32Array(bearers.length * 3);
  const m4 = new Matrix4();
  const fwd = CROWD_ATLAS.standForward;
  bearers.forEach((b, k) => {
    const c = list[b.index]!;
    // 일어선 자리(앉은 골반에서 앞으로) + 깃대를 쥔 손 쪽으로 조금.
    const fx = Math.sin(c.yaw);
    const fz = Math.cos(c.yaw);
    const lx = Math.cos(c.yaw) * b.side;
    const lz = -Math.sin(c.yaw) * b.side;
    m4.makeScale(c.scale, c.scale, c.scale).setPosition(c.x + (fx * fwd + lx * 0.16) * c.scale, c.y, c.z + (fz * fwd + lz * 0.16) * c.scale);
    mesh.setMatrixAt(k, m4);
    a.set([c.yaw, b.side, b.pattern, 0], k * 4);
    r.set(c.r, k * 4);
    col.set(b.colors.map(packRgb), k * 3);
  });
  mesh.geometry.setAttribute('aFlag', new InstancedBufferAttribute(a, 4));
  mesh.geometry.setAttribute('aFlagR', new InstancedBufferAttribute(r, 4));
  mesh.geometry.setAttribute('aFlagC', new InstancedBufferAttribute(col, 3));
  mesh.computeBoundingSphere();
  mesh.name = 'venue:flags';
  mesh.castShadow = false;
  mesh.receiveShadow = true;
  mesh.visible = false;
  return { mesh, material };
}

export interface Crowd {
  mesh: InstancedMesh;
  material: MeshStandardMaterial;
  /** 깃발(관중이 없으면 null). 관중 아틀라스가 오면 같이 보인다. */
  flags: InstancedMesh | null;
  materials: MeshStandardMaterial[];
}


let textures: Promise<[Texture, Texture]> | undefined;

/** 관중 아틀라스 두 장(색 · 노멀). 처음 부를 때 한 번 받아 모두가 나눠 쓴다. */
export function crowdTextures(): Promise<[Texture, Texture]> {
  if (!textures) {
    // 이미지 비트맵(알파 미리곱 없음): 투명한 곳에 번져 둔 색이 지워지지 않아 밉맵 가장자리가 검게 물들지 않는다.
    const loader = new ImageBitmapLoader().setOptions({ premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
    const load = (file: string, srgb: boolean) =>
      loader.loadAsync(assetUrl(`assets/crowd/${file}`)).then((bitmap) => {
        const t = new Texture(bitmap as ImageBitmap);
        t.flipY = false;
        t.colorSpace = srgb ? SRGBColorSpace : NoColorSpace;
        t.anisotropy = 4;
        t.needsUpdate = true;
        return t;
      });
    textures = Promise.all([load('crowd_color.webp', true), load('crowd_normal.jpg', false)]);
  }
  return textures;
}

/**
 * 관중: 실제 사람 스캔(Renderpeople·in3D)을 자세·시점별로 구운 사진 판(임포스터)을 자리마다 세운다.
 * 인스턴싱 한 번으로 전부 그린다(삼각형 = 관중 수 × 2, 그림자는 받기만). 아틀라스가 오기 전에는 숨긴다.
 * 흥분도(CROWD_HYPE)에 따라 앉아 보기 → 박수 → 일어서기 → 환호(팔 흔들기·제자리 뛰기)로 바뀐다.
 */
export function buildCrowd(spots: readonly Spectator[], seed: number): Crowd {
  const atlas = CROWD_ATLAS;
  const list = crowdInstances(spots, atlas, seed);
  const geo = new BufferGeometry();
  geo.setAttribute('position', new Float32BufferAttribute([-0.5, 0, 0, 0.5, 0, 0, -0.5, 1, 0, 0.5, 1, 0], 3));
  geo.setAttribute('normal', new Float32BufferAttribute([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1], 3));
  geo.setIndex([0, 1, 2, 2, 1, 3]);
  // 판은 세로축으로 돌고 틀 크기가 자세마다 다르므로 가장 큰 틀(선 자세)을 어느 방향이든 덮는 구.
  const big = atlas.rect.stand;
  geo.boundingSphere = new Sphere(new Vector3(0, (big.y0 + big.y1) / 2, 0), Math.hypot(big.w / 2 + 0.4, (big.y1 - big.y0) / 2) + 0.4);

  const uniforms = {
    uCrowdColor: { value: null as Texture | null },
    uCrowdNormal: { value: null as Texture | null },
    uCrowdGrid: { value: new Vector4(atlas.cols, atlas.rows, atlas.views.length, 0) },
    uCrowdLum: { value: atlas.people.map((p) => p.topLum) },
    // x 아래쪽 최소 밝기(가림), y 밤 투광등 세기, z 지붕이 가린 위쪽 하늘빛 비율
    uCrowdLook: { value: new Vector4(0.5, 0.3, 0.45, 0) },
    uCrowdHype: CROWD_HYPE,
  };
  const material = new MeshStandardMaterial({ color: 0xffffff, roughness: 0.86, metalness: 0, alphaTest: 0.5, alphaToCoverage: true });
  patchMaterial(material, {
    key: 'apex-crowd',
    uniforms,
    vertexHeader: VERTEX_HEADER,
    fragmentHeader: FRAGMENT_HEADER,
    vertexAfter: [['#include <begin_vertex>', VERTEX]],
    fragmentAfter: [
      ['#include <color_fragment>', COLOR],
      ['#include <roughnessmap_fragment>', ROUGHNESS],
      ['#include <normal_fragment_maps>', NORMAL],
      ['#include <emissivemap_fragment>', EMISSIVE],
      ['#include <aomap_fragment>', LIGHTING],
    ],
  });
  const n = Math.max(1, list.length);
  const mesh = new InstancedMesh(geo, material, n);
  const crowd = new Float32Array(n * 4);
  const rand = new Float32Array(n * 4);
  const tint = new Float32Array(n * 4);
  const m4 = new Matrix4();
  list.forEach((c, i) => {
    m4.makeScale(c.scale, c.scale, c.scale).setPosition(c.x, c.y, c.z);
    mesh.setMatrixAt(i, m4);
    crowd.set([c.yaw, atlas.people[c.person]!.row, 0, c.mirror ? 1 : 0], i * 4);
    rand.set(c.r, i * 4);
    tint.set(c.tint ? [...c.tint, 1] : [1, 1, 1, 0], i * 4);
  });
  mesh.count = list.length;
  geo.setAttribute('aCrowd', new InstancedBufferAttribute(crowd, 4));
  geo.setAttribute('aCrowdR', new InstancedBufferAttribute(rand, 4));
  geo.setAttribute('aTint', new InstancedBufferAttribute(tint, 4));
  mesh.computeBoundingSphere();
  mesh.name = 'venue:crowd';
  mesh.castShadow = false;
  mesh.receiveShadow = true;
  // 랩·시험에서 조명 손잡이를 바로 바꿔 본다.
  mesh.userData.tune = uniforms.uCrowdLook;
  mesh.visible = false;
  const flags = buildFlags(list, seed);
  if (typeof createImageBitmap !== 'undefined' && list.length > 0) {
    void sceneLoad(
      crowdTextures().then(([color, normal]) => {
        uniforms.uCrowdColor.value = color;
        uniforms.uCrowdNormal.value = normal;
        mesh.visible = true;
        if (flags) flags.mesh.visible = true;
      }),
    ).catch(() => undefined);
  }
  return { mesh, material, flags: flags?.mesh ?? null, materials: flags ? [material, flags.material] : [material] };
}
