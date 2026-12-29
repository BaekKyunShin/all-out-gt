import {
  BufferGeometry,
  Float32BufferAttribute,
  InstancedBufferAttribute,
  InstancedMesh,
  Matrix4,
  MeshDepthMaterial,
  MeshStandardMaterial,
  Quaternion,
  Vector3,
  Vector4,
  type DataArrayTexture,
  type Texture,
} from 'three';
import { assetUrl } from '../../../core/assetUrl';
import facadeMeta from '../../../data/facadeMeta.json';
import { patchMaterial } from '../../core/materialPatch';
import { sceneLoad } from '../../core/pendingLoads';
import { loadTextureArray } from '../../core/textureArray';
import { BUILDING_STYLE, type BuildingSpot } from './cityPlan';
import { ROOM_BACK, roomAtlas } from './interiorAtlas';
import type { MassBlock } from './massing';
import { ROOF_TEXTURE_GLSL, roofTextureUniforms } from './rooftopTextures';
import { SIGNS, signAtlas, signCategories } from './signAtlas';
import { blockShops } from './storefront';
import { ROOM_LAYERS, WINDOW_LOOK, WINDOW_ROOMS_GLSL, windowSpec } from './windowRooms';

/** 실사 외벽 창 배열: grid 창 칸 수, phase 창 중심을 칸 중심에 맞추는 이동(칸), open 칸 안 창 구멍 비율. */
export interface FacadeWindow {
  grid: [number, number];
  phase: [number, number];
  open: [number, number];
}

/** 실사 외벽(ambientCG) 층 순서 = facadeMeta.json 순서. */
export const FACADES = facadeMeta as unknown as { key: string; tile: [number, number]; window: FacadeWindow }[];
const FACADE_INDEX = Object.fromEntries(FACADES.map((f, i) => [f.key, i])) as Record<string, number>;

/** 건물 양식·시드 → 외벽 층 번호(무작위 상태를 더 쓰지 않아 도시 배치는 그대로). */
export function facadeFor(style: number, seed: number): number {
  const r = (seed * 7.31) % 1;
  const pick = (...keys: [string, number][]): number => {
    for (const [k, p] of keys) if (r < p) return FACADE_INDEX[k] ?? 0;
    return FACADE_INDEX[keys[keys.length - 1]![0]] ?? 0;
  };
  switch (style) {
    case 0:
      return pick(['glass', 0.7], ['office', 1]);
    case 1:
      return pick(['office', 0.45], ['stone', 0.75], ['glass', 1]);
    case 2:
      return pick(['brick', 0.4], ['pillar', 0.75], ['stone', 1]);
    case 3:
      return pick(['brick', 0.6], ['pillar', 1]);
    default:
      return FACADE_INDEX['office'] ?? 0;
  }
}

/** 파라펫: 안쪽 꼭짓점은 두께만큼 안으로, 지붕 꼭짓점은 높이만큼 아래로(미터 → 단위 상자). 그림자 재질과 같이 쓴다. */
const PARAPET_VERTEX = /* glsl */ `
vec3 bSize = vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz));
transformed.xz -= sign(position.xz) * aRim.x * aMass.z / bSize.xz;
transformed.y -= aRim.y * aMass.y / bSize.y;
`;

const VERTEX_HEADER = /* glsl */ `
attribute vec4 aStyle;
attribute vec3 aTint;
attribute vec3 aRim;
attribute vec4 aMass;
attribute vec4 aShop;
attribute vec4 aGlass;
varying vec4 vGlass;
varying vec3 vFacT;
varying vec3 vFacB;
varying vec3 vFacN;
varying vec3 vLocal;
varying vec3 vLocalN;
varying vec3 vSize;
varying vec4 vStyle;
varying vec3 vTint;
varying float vPart;
varying vec4 vMass;
varying vec4 vShop;
`;

const VERTEX = /* glsl */ `
${PARAPET_VERTEX}
vLocal = transformed * bSize;
vLocalN = normal;
vSize = bSize;
vStyle = aStyle;
vTint = aTint;
vPart = aRim.z;
vMass = aMass;
vShop = aShop;
vGlass = aGlass;
// 노멀맵용 접선(뷰 공간): 벽은 u = 벽면 가로(bF.x)·v = 위, 수평면은 u = 로컬 x·v = 로컬 z
bool fFlat = abs(normal.y) > 0.5;
vec3 fTanL = fFlat ? vec3(1.0, 0.0, 0.0) : abs(normal.x) > 0.5 ? vec3(0.0, 0.0, sign(normal.x)) : vec3(-sign(normal.z), 0.0, 0.0);
vec3 fBitL = fFlat ? vec3(0.0, 0.0, 1.0) : vec3(0.0, 1.0, 0.0);
mat3 fM = mat3(modelViewMatrix) * mat3(instanceMatrix);
vFacT = normalize(fM * fTanL);
vFacB = normalize(fM * fBitL);
vFacN = normalize(fM * normal);
`;

const FRAGMENT_HEADER = /* glsl */ `
varying vec3 vLocal;
varying vec3 vLocalN;
varying vec3 vSize;
varying vec4 vStyle;
varying vec3 vTint;
varying vec3 vFacT;
varying vec3 vFacB;
varying vec3 vFacN;
varying float vPart;
varying vec4 vMass;
varying vec4 vShop;
varying vec4 vGlass;
uniform highp sampler2DArray uFacadeColor;
uniform highp sampler2DArray uFacadeNormal;
uniform highp sampler2DArray uFacadeOrm;
uniform highp sampler2DArray uFacadeEmit;
uniform vec4 uFacadeTile[${Math.max(1, FACADES.length)}];
uniform vec4 uFacadeWin[${Math.max(1, FACADES.length)}];
uniform vec4 uFacadeOpen[${Math.max(1, FACADES.length)}];
uniform float uFacadeReady;
uniform highp sampler2DArray uRooms;
uniform float uRoomsReady;
uniform vec4 uRoomAvg[${ROOM_LAYERS}];
uniform vec4 uWinLook0;
uniform vec4 uWinLook1;
${ROOF_TEXTURE_GLSL}
uniform sampler2D uSigns;
uniform float uSignReady;
uniform float uSignCat[${SIGNS.length}];
float bHash(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
float bNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(bHash(i), bHash(i + vec2(1.0, 0.0)), u.x), mix(bHash(i + vec2(0.0, 1.0)), bHash(i + vec2(1.0, 1.0)), u.x), u.y);
}
${WINDOW_ROOMS_GLSL}
// 커튼 천 색(아이보리·베이지·회색·자주·남색·올리브)
vec3 curtainColor(float h) {
  return h < 0.3 ? vec3(0.78, 0.74, 0.66) : h < 0.5 ? vec3(0.66, 0.6, 0.5) : h < 0.65 ? vec3(0.5, 0.5, 0.5) : h < 0.78 ? vec3(0.42, 0.12, 0.1) : h < 0.9 ? vec3(0.14, 0.18, 0.3) : vec3(0.36, 0.38, 0.24);
}
// 상자 방 교차(면 좌표: x = 면 가로, y = 위, z = 바깥 +). 방: x 0~w, y 0~hgt, z -dep~0. 반환 xyz = 닿은 점, w = 거리.
vec4 roomBoxHit(vec3 ro, vec3 rd, float w, float dep, float hgt) {
  float sx = rd.x >= 0.0 ? 1.0 : -1.0;
  float sy = rd.y >= 0.0 ? 1.0 : -1.0;
  float tx = ((sx > 0.0 ? w : 0.0) - ro.x) / (sx * max(abs(rd.x), 1e-4));
  float ty = ((sy > 0.0 ? hgt : 0.0) - ro.y) / (sy * max(abs(rd.y), 1e-4));
  float tz = (-dep - ro.z) / min(rd.z, -1e-3);
  float t = min(tx, min(ty, tz));
  return vec4(ro + rd * t, t);
}
// 선반 위 상품(띠 높이 0.44m, 상품 폭 0.17m): 진열장 앞면 색. fine = 세부 표현 정도(멀거나 비스듬하면 0 → 평균색).
vec3 shopShelves(vec3 c, float along, float y, float id, float fine) {
  float zone = step(0.28, y) * step(y, 2.05);
  float row = fract((y - 0.28) / 0.44);
  vec2 cell = vec2(floor(along / 0.17), floor((y - 0.28) / 0.44));
  float h = bHash(cell + id * 37.0);
  vec3 prod = 0.25 + 0.65 * vec3(bHash(cell + 1.7), bHash(cell + 5.3), bHash(cell + 9.1));
  prod = mix(prod, vec3(dot(prod, vec3(0.33))), 0.35);
  vec3 detail = mix(c, prod * (0.6 + 0.4 * h), step(0.1, row) * step(row, 0.62 + 0.3 * h) * step(0.18, h));
  detail = mix(detail, vec3(0.2, 0.2, 0.21), step(row, 0.07));
  vec3 avg = mix(c, vec3(0.42, 0.4, 0.38), 0.55);
  return mix(c, mix(avg, detail, fine), zone);
}
// 가게 실내(유리 뒤 가짜 방): 면 좌표(x = 가게 안 가로, y = 거리에서 높이, z = 바깥쪽 +) 광선을
// 상자 방(폭 w, 깊이 dep, 높이 hgt)과 교차해 뒷벽·옆벽·바닥·천장을 칠한다. cat: 0 음식점 1 상점 2 부티크 3 사무.
// pix = 유리면에서 한 픽셀이 덮는 길이(m), drd = 픽셀당 광선 방향 변화. 닿은 면에서 픽셀이 덮는 길이를 어림해
// 크면 잔무늬를 평균색으로 바꾼다(비스듬히 볼 때 반짝임 방지).
vec3 shopInterior(vec3 ro, vec3 rd, float w, float dep, float hgt, float id, float cat, float pix, float drd) {
  float sx = rd.x >= 0.0 ? 1.0 : -1.0;
  float sy = rd.y >= 0.0 ? 1.0 : -1.0;
  float tx = ((sx > 0.0 ? w : 0.0) - ro.x) / (sx * max(abs(rd.x), 1e-4));
  float ty = ((sy > 0.0 ? hgt : 0.0) - ro.y) / (sy * max(abs(rd.y), 1e-4));
  float tz = (-dep - ro.z) / min(rd.z, -1e-3);
  float t = min(tx, min(ty, tz));
  vec3 p = ro + rd * t;
  float k = clamp(-p.z / dep, 0.0, 1.0);
  float facing = t == tz ? abs(rd.z) : t == tx ? abs(rd.x) : abs(rd.y);
  float foot = (pix + drd * t) / max(facing, 0.06);
  float fine = 1.0 - smoothstep(0.035, 0.09, foot);
  float warm = fract(id * 3.1);
  vec3 wallC = cat < 0.5 ? mix(vec3(0.36, 0.22, 0.13), vec3(0.72, 0.6, 0.46), warm) : cat < 1.5 ? vec3(0.66, 0.66, 0.64) : cat < 2.5 ? vec3(0.78, 0.76, 0.73) : mix(vec3(0.55, 0.6, 0.64), vec3(0.7, 0.69, 0.66), warm);
  vec3 c;
  float lamp = 0.0;
  if (t == tz || t == tx) {
    float along = t == tz ? p.x : -p.z;
    c = wallC * (t == tz ? 1.0 : 0.82);
    if (cat > 0.5 && cat < 1.5) c = shopShelves(c, along, p.y, id, fine);
    else if (cat < 0.5) {
      // 음식점: 아래 나무 벽판(계산대), 위 액자
      c = mix(c, vec3(0.22, 0.13, 0.08), step(p.y, 1.0));
      vec2 fr = vec2(fract(along / 1.7), p.y);
      float pic = step(0.25, fr.x) * step(fr.x, 0.75) * step(1.45, p.y) * step(p.y, 2.05) * step(0.4, warm);
      c = mix(c, mix(vec3(0.15), vec3(0.75, 0.6, 0.4), bHash(floor(vec2(along / 1.7, id * 9.0)))), pic * fine);
    } else if (cat < 2.5) {
      // 부티크: 옷걸이 줄(드문 색 줄)
      float slot = floor(along / 0.55);
      float rack = step(0.75, p.y) * step(p.y, 1.65) * step(0.35, bHash(vec2(slot, id)));
      vec3 cloth = 0.2 + 0.6 * vec3(bHash(vec2(slot, 2.0) + id), bHash(vec2(slot, 5.0) + id), bHash(vec2(slot, 8.0) + id));
      c = mix(c, mix(mix(c, vec3(0.45), 0.4), cloth, fine * step(0.55, fract(along / 0.55))), rack);
    } else {
      // 사무·은행: 낮은 창구 + 안내판
      c = mix(c, vec3(0.3, 0.27, 0.24), step(p.y, 1.05));
      c = mix(c, vec3(0.12, 0.2, 0.35), step(1.6, p.y) * step(p.y, 2.1) * step(0.3, fract(along / 3.0)) * step(fract(along / 3.0), 0.7));
    }
  } else if (sy < 0.0) {
    // 바닥: 나무(음식점·부티크) / 타일(상점·사무)
    vec2 q = vec2(p.x, p.z);
    if (cat < 0.5 || (cat > 1.5 && cat < 2.5)) c = vec3(0.32, 0.2, 0.12) * mix(0.95, 0.8 + 0.3 * bHash(vec2(floor(q.x / 0.18), floor(q.y / 1.2 + floor(q.x / 0.18) * 0.5))), fine);
    else {
      vec2 g = abs(fract(q / 0.6) - 0.5);
      c = vec3(0.62, 0.61, 0.58) * mix(0.87, 0.85 + 0.15 * step(0.47, max(g.x, g.y)), fine);
    }
  } else {
    // 천장 + 조명(음식점: 따뜻한 펜던트 점, 그 외: 사각 매입등). 멀면 번져 보이게.
    c = vec3(0.55, 0.55, 0.54);
    float blur = (1.0 - fine) * 0.12;
    if (cat < 0.5) {
      vec2 g = vec2(fract(p.x / 1.6) - 0.5, fract(p.z / 1.6) - 0.5);
      lamp = 1.0 - smoothstep(0.06, 0.13 + blur, length(g));
    } else {
      vec2 g = abs(vec2(fract(p.x / 2.2) - 0.5, fract(p.z / 2.4) - 0.5));
      lamp = (1.0 - smoothstep(0.12, 0.16 + blur, g.x)) * (1.0 - smoothstep(0.28, 0.32 + blur, g.y));
    }
    lamp = mix(cat < 0.5 ? 0.02 : 0.05, lamp, fine);
  }
  // 깊을수록·바닥 구석일수록 어둡게, 천장 등은 밝게.
  c *= mix(1.0, 0.45, k) * (0.75 + 0.25 * smoothstep(0.0, 0.8, p.y));
  return c + lamp * vec3(3.0);
}
`;

/**
 * 고층 창(상가 띠 위): 유리 + 실내 매핑 + 블라인드·커튼.
 * - 창 칸 = 방 하나의 앞면. 사진 외벽은 발광 지도에서 잰 창 배열(uFacadeWin), 계산 외벽은 층·기둥 격자.
 * - 유리 마스크 = 사진 밤 발광 지도(창 유리만 빛나고 창틀·벽은 0).
 * - 방: 같은 층 칸 몇 개를 한 방으로 묶고(roomWidthCells), 상자 방과 시선을 교차해 한 점 투시 방 그림(uRooms)을 읽는다.
 *   거리·화면 크기(interiorWeight)로 방 평균색과 섞는다. 그림 미분은 분기 밖에서 구한다(칸 경계 점프는 근사값으로).
 * - 낮: 방 반사율이 장면 빛을 받는다(diffuse). 밤: 켜진 방 빛 + 조명 기구 + 뒤에서 비치는 덮개(emissive, 프레넬은 발광 단계).
 * 결과: gGlass(유리 비율), gDay(유리 뒤 반사율), gNight(유리 뒤 빛), gF0·gRough(유리 표면).
 */
const WINDOW_COLOR = /* glsl */ `
vec2 gCs = fMask > 0.0 ? fTile.xy / fWin.xy : vec2(colW, bFloor);
vec2 gC = fMask > 0.0 ? fUv * fWin.xy + fWin.zw : bG;
vec2 gOpen = fMask > 0.0 ? uFacadeOpen[int(fLayer)].xy : vec2(1.0) - 2.0 * bM;
vec2 gCell = floor(gC);
vec2 gIn = fract(gC);
// 창 구멍 안 좌표(0~1): 블라인드·커튼·판 휨
vec2 gWl = clamp((gIn - 0.5) / gOpen + 0.5, 0.0, 1.0);
float gCellPx = min(gCs.x, gCs.y) / max(sPix, 1e-4);
// 유리 마스크: 가까우면 발광 지도 경계, 멀면(밉맵 평균) 면적 비율 그대로
float gE = max(fEmit.r, max(fEmit.g, fEmit.b));
float gGlass = fMask > 0.0 ? fMask * mix(smoothstep(0.08, 0.4, gE), clamp(gE / 0.8, 0.0, 1.0), smoothstep(6.0, 2.0, gCellPx)) : bWin;
// 유리 종류(건물마다) + 판마다 조금씩 다른 반사율(제조 묶음 차이) + 면 전체 큰 얼룩
int gType = int(vGlass.x + 0.5);
vec3 gF0 = GLASS_F0[gType];
vec3 gT = GLASS_T[gType];
float gRough = GLASS_ROUGH[gType];
float gKind = vGlass.y;
float gFace = (sideX ? 3.0 : 7.0) + sign(bN.x + bN.z) * 11.0;
float gPane = bHash(gCell + vec2(bSeed * 61.0, gFace * 5.0));
gF0 *= (0.86 + 0.28 * gPane) * (0.92 + 0.16 * bNoise(gCell * 0.23 + bSeed * 9.0));
// 방: 같은 층 칸 gN개 = 방 하나. 방마다 그림·불·밝기·전등 색이 다르다.
float gN = roomWidthCells(gCell.y + gFace * 31.0, bSeed, gKind, gCs.x / gCs.y);
float gRoomX = floor(gCell.x / gN);
float gRh = bHash(vec2(gRoomX + gFace * 17.0, gCell.y + bSeed * 53.0));
float gLayer = roomLayerOf(fract(gRh * 3.31), gKind);
vec4 gAvg = uRoomAvg[int(gLayer)];
// 켜진 방: 밤엔 건물 점유율, 낮엔 사무실 일부(켜 둔 형광등)
float gOnP = mix(gKind < 0.5 ? 0.45 : 0.03, vGlass.z * (gKind < 0.5 ? 0.7 : 0.62), uWindowLights);
float gOn = step(fract(gRh * 13.7), gOnP);
float gLvl = 0.55 + 0.55 * fract(gRh * 29.3);
float gTk = fract(gRh * 7.9 + vGlass.w * 0.37);
// 전등 색: 사무 = 차가운 흰빛·중성 흰빛·따뜻한 흰빛, 집 = 백열등 주황(2700K)·따뜻한 흰빛, 가끔 형광등 흰빛
vec3 gLightC = gKind < 0.5 ? (gTk < 0.45 ? vec3(0.86, 0.93, 1.0) : gTk < 0.85 ? vec3(1.0, 0.94, 0.84) : vec3(1.0, 0.82, 0.62)) : (gTk < 0.7 ? vec3(1.0, 0.7, 0.42) : gTk < 0.92 ? vec3(1.0, 0.82, 0.6) : vec3(0.85, 0.92, 1.0));
// 칸이 몇 픽셀보다 작으면(먼 스카이라인) 방마다 켜고 끄지 않고 평균으로(반짝임 방지)
float gTiny = smoothstep(2.5, 0.8, gCellPx);
gOn = mix(gOn, gOnP, gTiny);
gLvl = mix(gLvl, 0.82, gTiny);
gLightC = mix(gLightC, gKind < 0.5 ? vec3(0.93, 0.93, 0.92) : vec3(1.0, 0.75, 0.5), gTiny);
// 실내 매핑 비중(거리·화면 크기)
float gDist = length(vViewPosition);
float gWI = interiorWeight(gDist, gCellPx) * uRoomsReady * step(0.001, gGlass);
// 상자 방(분기 밖에서 계산해 그림 좌표 미분을 구한다)
float gW = gN * gCs.x;
float gH = gCs.y;
float gD = roomDepthM(fract(gRh * 7.13), gKind, gH);
vec4 gHit = roomBoxHit(vec3((gCell.x - gRoomX * gN + gIn.x) * gCs.x, gIn.y * gH, 0.0), sRd, gW, gD, gH);
float gZ01 = clamp(-gHit.z / gD, 0.0, 1.0);
float gK = 1.0 / (1.0 + gZ01 * (1.0 / ${ROOM_BACK.toFixed(3)} - 1.0));
// 면 좌표 u는 바깥에서 볼 때 왼쪽으로 커지므로 방 그림은 좌우를 뒤집어 읽는다.
vec2 gUv = 0.5 + (vec2(1.0 - gHit.x / gW, gHit.y / gH) - 0.5) * gK;
vec2 gGx = dFdx(gUv);
vec2 gGy = dFdy(gUv);
vec2 gGa = vec2(length(sDx / vec2(gW, gH)), length(sDy / vec2(gW, gH))) * gK;
if (dot(gGx, gGx) > 0.01 + 16.0 * gGa.x * gGa.x) gGx = vec2(gGa.x, 0.0);
if (dot(gGy, gGy) > 0.01 + 16.0 * gGa.y * gGa.y) gGy = vec2(0.0, gGa.y);
vec3 gAlb = gAvg.rgb;
float gL = gAvg.a;
float gZ = 0.5;
float gFix = 0.0;
if (gWI > 0.0) {
  vec4 gTex = textureGrad(uRooms, vec3(gUv, gLayer), gGx, gGy);
  gAlb = mix(gAvg.rgb, gTex.rgb, gWI);
  gL = mix(gAvg.a, gTex.a * gTex.a, gWI);
  gZ = mix(0.5, gZ01, gWI);
  gFix = smoothstep(0.93, 1.0, gTex.a) * gWI;
}
// 창 면 덮개: 사무실 베니션 블라인드, 집 커튼(양쪽 주름)·망사·롤 블라인드. 창마다 다르다.
// 잔무늬는 픽셀이 무늬 주기의 1/3보다 커지기 전에 평균으로(블라인드 살 5cm, 커튼 주름 14cm).
float gSlatF = 1.0 - smoothstep(0.006, 0.016, sPix);
float gFine = 1.0 - smoothstep(0.025, 0.05, sPix);
float gCh = bHash(gCell * 1.31 + vec2(bSeed * 77.0, gFace * 3.0));
float gCr = fract(gCh * 7.7);
// 위에서 내린 비율: 대부분 일부만(0.15·0.3·0.5), 가끔 거의 다(0.8)
float gDropK = floor(fract(gCh * 3.1) * 4.0);
float gDrop = gDropK < 0.5 ? 0.15 : gDropK < 1.5 ? 0.3 : gDropK < 2.5 ? 0.5 : 0.8;
float gCov = 0.0;
vec3 gCovC = vec3(0.0);
float gCovT = 0.0;
if (gKind < 0.5) {
  if (gCr < 0.45) {
    float slat = 0.5 + 0.5 * cos(gWl.y * gCs.y * gOpen.y * 125.66);
    gCov = step(1.0 - gDrop, gWl.y) * mix(0.82, 0.62 + 0.38 * slat, gSlatF);
    gCovC = vec3(0.7, 0.7, 0.68) * (0.85 + 0.2 * fract(gCh * 13.1));
    gCovT = 0.4;
  }
} else if (gCr < 0.36) {
  float wl = 0.12 + 0.32 * fract(gCh * 5.3);
  float wr = 0.12 + 0.32 * fract(gCh * 9.7);
  float fold = 0.72 + 0.28 * cos(gWl.x * gCs.x * gOpen.x * 44.9);
  gCov = max(step(gWl.x, wl), step(1.0 - wr, gWl.x)) * 0.97;
  gCovC = curtainColor(fract(gCh * 17.3)) * mix(0.86, fold, gFine);
  gCovT = 0.28;
} else if (gCr < 0.52) {
  gCov = 0.55;
  gCovC = vec3(0.84, 0.83, 0.8);
  gCovT = 0.65;
} else if (gCr < 0.68) {
  gCov = step(1.0 - gDrop * 0.9, gWl.y) * 0.98;
  gCovC = curtainColor(fract(gCh * 23.9)) * 0.95;
  gCovT = 0.35;
}
gCov = mix(gCov, 0.3, gTiny);
gCovC = mix(gCovC, vec3(0.7, 0.68, 0.64), gTiny);
gCovT = mix(gCovT, 0.4, gTiny);
// 낮: 방 반사율(창에서 멀수록 어둡게) + 덮개, 유리 투과색. 장면 빛(해·하늘)을 받는다.
// 밤에는 줄인다: 가로등 같은 가까운 점광원이 유리 면의 '방'을 곧바로 비추면 창 전체가 허옇게 뜬다(실제 빛은 방 깊이로 흩어진다).
// 해를 받는 면: 직사광은 방 바닥 일부만 비추고 벽·천장은 간접광이라, 외벽 법선 기준 직사광을 방 전체에 주면
// 유리 상자처럼 허옇게 뜬다. 해 쪽일수록 방 반사율을 줄인다.
float gSunNL = 0.0;
#if NUM_DIR_LIGHTS > 0
  gSunNL = max(dot(normalize(vFacN), directionalLights[0].direction), 0.0);
#endif
float gSee = 1.0 - gCov;
vec3 gDay = (gAlb * mix(1.0, 0.32, gZ) * uWinLook0.x / (1.0 + 1.5 * gSunNL) * gSee + gCovC * gCov * uWinLook1.x) * gT * (1.0 - 0.85 * uWindowLights);
// 밤(+ 낮에 켜 둔 사무실): 방 빛 + 조명 기구 + 뒤에서 비치는 덮개. 유리 프레넬은 발광 단계에서 곱한다.
float gPow = gOn * gLvl * mix(uWinLook0.w, 1.0, uWindowLights);
vec3 gRoomL = gAlb * gL * uWinLook0.y + gFix * uWinLook0.z;
vec3 gNight = gLightC * gPow * (gRoomL * gSee + gCovC * gCov * gCovT * gAvg.a * uWinLook0.y * uWinLook1.y) * gT;
gNight *= mix(uWinLook1.z, 1.0, gWI);
`;

/**
 * 외벽: 층·기둥 격자 창문, 1층 상가(쇼윈도·문·간판·가짜 실내), 파라펫·지붕(사진 텍스처), 고층 창(WINDOW_COLOR).
 * 먼 곳은 평균 색으로 바꿔 모아레를 막는다.
 */
const COLOR = /* glsl */ `
vec3 bN = normalize(vLocalN);
float bPart = floor(vPart + 0.5);
float bTop = step(0.5, bPart);
float bRoof = step(2.5, bPart);
bool sideX = abs(bN.x) > 0.5;
vec2 bF = sideX ? vec2(vLocal.z * sign(bN.x), vLocal.y) : vec2(-vLocal.x * sign(bN.z), vLocal.y);
float bFaceW = sideX ? vSize.z : vSize.x;
float bStyle = floor(vStyle.x + 0.5);
float bSeed = vStyle.y;
float bFloor = vStyle.z;
// 원래 건물 바닥 기준 높이: 셋백 덩어리도 아래 덩어리와 층 줄·사진 외벽이 이어진다.
float bY = bF.y + vMass.x;
// 외벽 맨 위 파라펫 띠(코핑 아래)
float bParTop = vSize.y - vMass.y - 0.15;
float colW = bStyle == 0.0 ? 1.7 : bStyle == 1.0 ? 2.4 : bStyle == 2.0 ? 3.1 : bStyle == 3.0 ? 5.5 : 4.2;
vec2 bG = vec2((bF.x + bFaceW * 0.5) / colW, bY / bFloor);
vec2 bCell = floor(bG);
vec2 bQ = fract(bG);
vec2 bM = bStyle == 0.0 ? vec2(0.05, 0.09) : bStyle == 1.0 ? vec2(0.17, 0.24) : bStyle == 2.0 ? vec2(0.24, 0.3) : bStyle == 3.0 ? vec2(0.3, 0.4) : vec2(0.04, 0.12);
vec2 bFw = fwidth(bG) + 1e-4;
float wx = smoothstep(bM.x - bFw.x, bM.x + bFw.x, bQ.x) * (1.0 - smoothstep(1.0 - bM.x - bFw.x, 1.0 - bM.x + bFw.x, bQ.x));
float wy = smoothstep(bM.y - bFw.y, bM.y + bFw.y, bQ.y) * (1.0 - smoothstep(1.0 - bM.y - bFw.y, 1.0 - bM.y + bFw.y, bQ.y));
float bFar = smoothstep(0.22, 0.55, max(bFw.x, bFw.y));
float bWin = mix(wx * wy, (1.0 - 2.0 * bM.x) * (1.0 - 2.0 * bM.y), bFar);
bWin *= step(0.7, bFaceW * 0.5 - abs(bF.x)) * step(bF.y, bParTop - 0.5) * step(0.4, bY);
if (bStyle == 3.0) bWin *= step(0.6, bQ.y) * step(1.0, mod(bCell.x, 3.0));
// 1층 상가 띠(땅에 닿은 덩어리, 창고 제외)
float bGround = (1.0 - step(4.4, bF.y)) * vMass.w * (1.0 - bTop);
bWin *= (1.0 - bGround) * (1.0 - bTop);

vec3 bWall = vTint;
if (bStyle == 1.0 || bStyle == 2.0) bWall *= 1.0 - (1.0 - smoothstep(0.0, 0.07, bQ.y)) * 0.25 * (1.0 - bFar);
if (bStyle == 3.0) bWall *= 0.85 + 0.15 * step(0.5, fract(bF.x * 2.0));
// 유리: 밝은 금속성 반사(하늘·주변 반사맵이 비친다). 칸마다 살짝 다른 색·블라인드.
float bPane = bHash(bCell + bSeed * 31.0);
vec3 bGlass = mix(vec3(0.42, 0.5, 0.58), vec3(0.62, 0.68, 0.72), bPane) * mix(vec3(1.0), vTint * 2.2 + 0.25, 0.35);
bGlass *= mix(1.0, 1.35, step(0.82, bPane) * (1.0 - bFar));
vec3 bCol = mix(bWall, bGlass, bWin);
if (bStyle == 0.0) bCol = mix(bGlass * 0.55, bGlass, bWin);
if (bStyle == 4.0) bCol = mix(vec3(0.82), bGlass, bWin);
bCol *= 0.8 + 0.2 * smoothstep(0.0, 14.0, bY);
bCol *= 1.0 - uWetness * 0.25 * (1.0 - bWin);
// 파라펫 띠: 유리 타워는 어두운 금속 패널, 나머지는 밝은 돌림띠 + 그 아래 그늘 줄.
float bBand = step(bParTop, bF.y) * (1.0 - bTop);
vec3 bBandCol = bStyle == 0.0 ? vec3(0.2, 0.21, 0.23) : mix(vTint, vec3(0.74, 0.72, 0.68), 0.5);
bCol = mix(bCol, bBandCol, bBand);
bCol *= 1.0 - 0.4 * (1.0 - bTop) * (1.0 - bBand) * smoothstep(bParTop - 0.3, bParTop, bF.y);

// 실사 외벽: 1층(상가 띠) 위쪽 벽면은 사진 텍스처로 덮는다.
// 창 격자를 면 가운데에 맞추고(양쪽 모서리가 같게), 상가 띠 바로 위가 창 사이 벽이 되게 민다(반쪽 창 방지).
float fLayer = floor(vStyle.w + 0.5);
vec4 fTile = uFacadeTile[int(fLayer)];
vec4 fWin = uFacadeWin[int(fLayer)];
vec2 fUv = vec2(bF.x / fTile.x + (0.5 - fWin.z) / fWin.x, (bY - 4.4) / fTile.y - fWin.w / fWin.y);
float fMask = uFacadeReady * (1.0 - bTop) * step(4.4, bY) * step(bF.y, bParTop);
vec3 fOrm = vec3(1.0, 0.8, 0.0);
vec3 fEmit = vec3(0.0);
if (fMask > 0.0) {
  vec3 fCol = texture(uFacadeColor, vec3(fUv, fLayer)).rgb;
  fOrm = texture(uFacadeOrm, vec3(fUv, fLayer)).rgb;
  fEmit = texture(uFacadeEmit, vec3(fUv, fLayer)).rgb;
  fCol *= 0.82 + 0.3 * fract(bSeed * 17.3);
  fCol *= mix(1.0, fOrm.r, 0.8);
  fCol = mix(fCol, vec3(0.86, 0.89, 0.93), uSnow * 0.15);
  fCol *= 1.0 - uWetness * 0.2;
  bCol = mix(bCol, fCol, fMask);
}

// 지붕·파라펫: 사진 텍스처(자갈·콘크리트) + 지붕마다 다른 마감(자갈 / 밝은 방수 시트 / 콘크리트 판).
// 텍스처 좌표·미분은 분기 밖에서 구한다(분기 안 암시적 미분은 칸 경계에서 깨져 반짝인다).
float rType = fract(bSeed * 23.7 + 0.13);
float rLayer = bRoof > 0.5 && rType < 0.5 ? RL_ROOF : RL_CONCRETE;
vec2 rUv = bRoof > 0.5 ? vLocal.xz / (rType < 0.5 ? 2.6 : 3.4) + vec2(bSeed * 17.0, bSeed * 5.0) : (bPart < 1.5 ? vLocal.xz : bF) / 1.8 + bSeed * 3.0;
vec2 rDx = dFdx(rUv);
vec2 rDy = dFdy(rUv);
vec3 rOrm = vec3(1.0, 0.9, 0.0);
float rNs = 0.0;
if (bTop > 0.5) {
  vec3 rTex = vec3(0.45);
  if (uRoofReady > 0.5) {
    rTex = textureGrad(uRoofColor, vec3(rUv, rLayer), rDx, rDy).rgb;
    rOrm = textureGrad(uRoofOrm, vec3(rUv, rLayer), rDx, rDy).rgb;
  }
  vec3 rc;
  if (bRoof > 0.5) {
    float rEdge = min(vSize.x * 0.5 - vMass.z - abs(vLocal.x), vSize.z * 0.5 - vMass.z - abs(vLocal.z));
    float rStain = bNoise(vLocal.xz * 0.12 + bSeed * 40.0);
    if (rType < 0.5) {
      rc = rTex * (0.8 + 0.35 * fract(bSeed * 7.7));
      rNs = 1.0;
    } else if (rType < 0.78) {
      float seam = abs(fract(vLocal.x / 1.83 + 0.5) - 0.5) * 1.83;
      float seamL = (1.0 - smoothstep(0.012, 0.035 + abs(rDx.x) * 3.4 + abs(rDy.x) * 3.4, seam)) * (1.0 - smoothstep(0.05, 0.15, (abs(rDx.x) + abs(rDy.x)) * 3.4));
      rc = mix(vec3(0.6, 0.61, 0.6), rTex, 0.3) * (1.0 - 0.2 * seamL);
      // 물 고였던 얼룩·때(밝은 시트일수록 잘 보인다)
      rc *= 1.0 - 0.28 * smoothstep(0.55, 0.85, bNoise(vLocal.xz * 0.33 + bSeed * 21.0));
      rOrm.g = 0.55;
      rNs = 0.2;
    } else {
      vec2 jq = abs(fract(vLocal.xz / 0.6 + 0.5) - 0.5) * 0.6;
      float jw = (length(rDx) + length(rDy)) * 3.4;
      float joint = (1.0 - smoothstep(0.008, 0.022 + jw, min(jq.x, jq.y))) * (1.0 - smoothstep(0.04, 0.12, jw));
      rc = rTex * (0.72 + 0.16 * bHash(floor(vLocal.xz / 0.6) + bSeed * 13.0)) * (1.0 - 0.45 * joint);
      rNs = 0.6;
    }
    rc *= 0.78 + 0.22 * smoothstep(0.0, 1.0, rEdge);
    rc *= 0.85 + 0.25 * rStain;
  } else if (bPart < 1.5) {
    rc = bStyle == 0.0 ? vec3(0.5, 0.52, 0.55) : rTex * 1.08;
    rNs = 0.5;
  } else {
    // 파라펫 안쪽: 콘크리트, 아래 35cm는 방수 시트가 말려 올라온다.
    float rUp = 1.0 - step(0.35, vLocal.y - (vSize.y - vMass.y));
    rc = mix(rTex * 0.82, vec3(0.19, 0.19, 0.2), rUp * 0.85);
    rNs = 0.5;
  }
  rc = mix(rc, vec3(0.86, 0.89, 0.93), uSnow * (bN.y > 0.5 ? 0.95 : 0.3));
  rc *= 1.0 - uWetness * 0.3;
  bCol = rc;
}

// 1층 상가: 칸마다 쇼윈도(틀·멀리언)·문·간판 띠, 유리 뒤는 가짜 실내. 칸 사이는 돌 기둥.
// 칸 배치와 미분은 분기 밖에서(간판·돌 텍스처는 textureGrad로).
vec3 sEmit = vec3(0.0);
float sRough = 0.75;
float sMetal = 0.0;
float sStone = 0.0;
float sShutter = 0.0;
float sZ = bF.y - 0.6;
float sU = bF.x + bFaceW * 0.5;
vec2 sDx = dFdx(vec2(sU, sZ));
vec2 sDy = dFdy(vec2(sU, sZ));
float sPix = max(length(sDx), length(sDy));
vec2 sStoneUv = vec2(sU, bF.y) / 1.6 + bSeed * 7.0;
vec2 sLay = sideX ? vShop.xy : vShop.zw;
float sK = floor((sU - sLay.x) / max(sLay.y, 0.01));
float sPil = 0.24 + 0.1 * fract(bSeed * 41.0);
float sW = sLay.y - 2.0 * sPil;
float sLu = sU - sLay.x - sK * sLay.y - sPil;
vec3 sRdv = normalize(-vViewPosition);
vec3 sRd = vec3(dot(sRdv, normalize(vFacT)), dot(sRdv, normalize(vFacB)), min(dot(sRdv, normalize(vFacN)), -0.03));
float sDrd = max(length(dFdx(sRd)), length(dFdy(sRd)));
if (bGround > 0.5) {
  float sIn = step(sLay.x, sU) * step(sU, bFaceW - sLay.x) * step(0.5, sLay.y);
  float sOpen = sIn * step(0.0, sLu) * step(sLu, sW);
  float sId = bHash(vec2(sK * 1.37 + 3.1, bSeed * 97.0 + (sideX ? 13.0 : 29.0) + sign(bN.x + bN.z) * 7.0));
  // 돌 마감(기둥·띠·하부): 콘크리트 사진 × 건물 색
  vec3 stone = uRoofReady > 0.5 ? textureGrad(uRoofColor, vec3(sStoneUv, RL_CONCRETE), sDx / 1.6, sDy / 1.6).rgb : vec3(0.55);
  vec3 stoneTint = bStyle == 2.0 ? vTint * 1.15 : mix(vec3(0.6, 0.58, 0.55), vTint, 0.35) * (0.65 + 0.55 * fract(bSeed * 3.3));
  vec3 sCol = stone * stoneTint * 1.3;
  sStone = 1.0;
  // 상가 위 돌림띠 아래 그늘 줄
  sCol *= 1.0 - 0.35 * smoothstep(3.95, 3.8, sZ) * step(3.7, sZ);
  float lw = sPix * 1.5 + 0.004;
  if (sOpen > 0.5 && sZ < 3.72) {
    sStone = 0.0;
    float fc = fract(sId * 7.13);
    vec3 frameCol = fc < 0.35 ? vec3(0.025) : fc < 0.55 ? vec3(0.085, 0.065, 0.05) : fc < 0.75 ? vec3(0.5, 0.51, 0.53) : fc < 0.87 ? vec3(0.04, 0.1, 0.07) : vec3(0.3, 0.035, 0.035);
    float frameMetal = (fc >= 0.55 && fc < 0.75) ? 0.85 : 0.15;
    float sSign = floor(fract(sId * 13.37) * ${SIGNS.length}.0);
    float cat = uSignCat[int(sSign)];
    float closed = step(fract(sId * 29.3), mix(0.05, 0.28, uWindowLights));
    float dPos = floor(fract(sId * 3.71) * 3.0);
    float dW = 1.05;
    float dU0 = dPos < 0.5 ? 0.3 : dPos < 1.5 ? (sW - dW) * 0.5 : sW - 0.3 - dW;
    float inDoor = step(dU0, sLu) * step(sLu, dU0 + dW) * step(sZ, 2.4);
    if (sZ > 3.06) {
      // 간판 띠: 아틀라스 간판을 가운데, 나머지는 같은 바탕색
      vec2 cell = vec2(mod(sSign, 4.0), floor(sSign / 4.0));
      float gh = 0.58;
      float gw = min(sW - 0.16, gh * 4.0);
      // 면 좌표 u는 바깥에서 볼 때 왼쪽으로 커지므로 간판 글자는 좌우를 뒤집어 읽히게 한다.
      float gu = 1.0 - (sLu - (sW - gw) * 0.5) / gw;
      float gv = (sZ - 3.1) / gh;
      float inG = step(0.0, gu) * step(gu, 1.0) * step(0.0, gv) * step(gv, 1.0);
      vec2 auv = vec2((cell.x + clamp(gu, 0.004, 0.996)) / 4.0, 1.0 - (cell.y + 1.0 - clamp(gv, 0.02, 0.98)) / 16.0);
      vec2 gdx = vec2(sDx.x / (4.0 * gw), sDx.y / (16.0 * gh));
      vec2 gdy = vec2(sDy.x / (4.0 * gw), sDy.y / (16.0 * gh));
      vec2 bgUv = vec2((cell.x + 0.02) / 4.0, 1.0 - (cell.y + 0.5) / 16.0);
      vec3 signC = textureGrad(uSigns, auv, gdx, gdy).rgb;
      float signG = textureGrad(uSigns, auv - vec2(0.0, 0.5), gdx, gdy).r;
      vec3 bgC = textureLod(uSigns, bgUv, 0.0).rgb;
      float bgG = textureLod(uSigns, bgUv - vec2(0.0, 0.5), 0.0).r;
      vec3 fascia = mix(bgC, signC, inG);
      float glow = mix(bgG, signG, inG);
      // 간판 테두리 틀
      float edge = 1.0 - smoothstep(0.03, 0.03 + lw, min(min(sLu, sW - sLu), min(sZ - 3.06, 3.72 - sZ)));
      sCol = mix(fascia, frameCol, edge) * uSignReady + vec3(0.3) * (1.0 - uSignReady);
      sRough = 0.45;
      sMetal = edge * frameMetal;
      sEmit += fascia * glow * (1.0 - edge) * uSignReady * (0.1 + 1.6 * uWindowLights) * (1.0 - closed * 0.7);
    } else if (sZ > 2.8) {
      // 유리 위 헤드 틀(차양이 붙는 자리) + 셔터 통
      sCol = frameCol;
      sRough = 0.4;
      sMetal = frameMetal;
    } else if (closed > 0.5) {
      // 닫힌 가게: 셔터(가로 골, 멀면 평균)
      sShutter = 1.0 - smoothstep(0.02, 0.05, sPix);
      float rib = 0.5 + 0.5 * cos(sZ * 6.2832 / 0.09);
      sCol = vec3(0.3, 0.31, 0.32) * (0.82 + 0.18 * mix(0.5, rib, sShutter)) * (0.85 + 0.3 * bNoise(vec2(sLu * 0.7, sZ * 2.0) + sId * 9.0));
      sRough = 0.45;
      sMetal = 0.6;
    } else if (sZ < 0.42 && inDoor < 0.5) {
      // 쇼윈도 아래 하부 판
      sCol = mix(frameCol, stone * 0.3, 0.45);
      sRough = 0.5;
      sMetal = frameMetal * 0.6;
    } else {
      // 유리 칸: 멀리언·문틀 + 유리 뒤 실내
      float nPane = max(1.0, floor(sW / (1.3 + 0.6 * fract(sId * 5.3)) + 0.5));
      float pw = sW / nPane;
      float dm = abs(sLu - floor(sLu / pw + 0.5) * pw);
      float frame = (1.0 - smoothstep(0.028, 0.028 + lw, dm)) * (1.0 - inDoor);
      frame = max(frame, 1.0 - smoothstep(0.05, 0.05 + lw, min(sLu, sW - sLu)));
      frame = max(frame, (1.0 - smoothstep(0.03, 0.03 + lw, abs(sZ - 0.44))) * (1.0 - inDoor));
      float transom = step(0.5, fract(sId * 11.1));
      frame = max(frame, (1.0 - smoothstep(0.03, 0.03 + lw, abs(sZ - 2.42))) * max(transom, inDoor));
      float dEdge = min(abs(sLu - dU0), abs(sLu - dU0 - dW));
      frame = max(frame, (1.0 - smoothstep(0.075, 0.075 + lw, dEdge)) * step(sZ, 2.42));
      frame = max(frame, inDoor * (1.0 - step(0.16, sZ)));
      // 문 손잡이(세로 막대)
      float hx = dPos > 1.5 ? dU0 + 0.16 : dU0 + dW - 0.16;
      frame = max(frame, inDoor * (1.0 - smoothstep(0.018, 0.018 + lw, abs(sLu - hx))) * step(0.85, sZ) * step(sZ, 1.45));
      // 멀면 가는 틀이 깜빡이지 않게 옅게
      frame *= mix(1.0, 0.55, smoothstep(0.03, 0.09, sPix));
      float dep = 4.0 + 5.0 * fract(sId * 9.1);
      vec3 room = shopInterior(vec3(sLu, sZ, 0.0), sRd, sW, dep, 3.3, sId, cat, sPix, sDrd);
      vec3 lightC = cat < 0.5 ? vec3(1.0, 0.74, 0.5) : cat < 1.5 ? vec3(1.0, 0.92, 0.82) : cat < 2.5 ? vec3(1.0, 0.86, 0.7) : vec3(0.86, 0.93, 1.0);
      float lit = step(0.12, fract(sId * 17.9));
      vec3 glass = room * lightC * mix(0.16, 0.42, uWindowLights) * mix(0.3, 1.0, lit);
      // 유리 일부에 반투명 띠(시트)
      float frost = step(0.85, fract(sId * 23.3)) * step(1.05, sZ) * step(sZ, 1.3) * (1.0 - inDoor);
      glass = mix(glass, vec3(0.45, 0.47, 0.48) * mix(0.12, 0.5, uWindowLights), frost * 0.6);
      sCol = mix(vec3(0.015, 0.018, 0.018) + frost * 0.2, frameCol, frame);
      sRough = mix(0.05, 0.4, frame);
      sMetal = frame * frameMetal;
      sEmit += glass * (1.0 - frame);
    }
  }
  bCol = mix(bCol, sCol, bGround);
}
${WINDOW_COLOR}
diffuseColor.rgb = mix(bCol, gDay, gGlass);
`;

const ROUGHNESS = /* glsl */ `
roughnessFactor = mix(bStyle == 0.0 ? 0.12 : 0.86, 0.04 + 0.08 * bPane, bWin);
roughnessFactor = mix(roughnessFactor, fOrm.g, fMask);
roughnessFactor = mix(roughnessFactor, mix(0.9, rOrm.g, uRoofReady), bTop);
roughnessFactor = mix(roughnessFactor, sRough, bGround);
roughnessFactor = mix(roughnessFactor, 0.12, uWetness * 0.5 * (1.0 - bTop));
roughnessFactor = mix(roughnessFactor, 0.3, uWetness * 0.6 * bTop);
// 사진의 창틀·띠는 거칠기 0으로 찍혀 있어 검은 거울이 된다: 알루미늄 정도로
roughnessFactor = mix(roughnessFactor, max(roughnessFactor, 0.3), fMask * (1.0 - gGlass));
roughnessFactor = mix(roughnessFactor, gRough + 0.02 * uWetness, gGlass);
`;

const METALNESS = /* glsl */ `
metalnessFactor = mix(bStyle == 0.0 ? 0.85 : 0.0, 0.88, bWin) * (1.0 - bTop);
metalnessFactor = mix(metalnessFactor, fOrm.b, fMask);
metalnessFactor = mix(metalnessFactor, sMetal, bGround);
if (bTop > 0.5 && bPart < 1.5 && bStyle == 0.0) metalnessFactor = 0.6;
// 유리는 유전체(반사율은 아래 GLASS_PBR에서 유리 종류별로)
metalnessFactor = mix(metalnessFactor, 0.0, gGlass);
`;

/** 유리 표면: 정면 반사율(F0)을 유리 종류별로. 비스듬할수록 1로 오르는 프레넬은 three 조명식이 한다. */
const GLASS_PBR = /* glsl */ `
material.specularColor = mix(material.specularColor, gF0, gGlass);
material.specularColorBlended = mix(material.specularColorBlended, gF0, gGlass);
`;

/**
 * 유리에 비친 맞은편 건물: 반사 광선이 길 건너 벽(가짜 평면)에 닿으면 그 벽(창 격자·밤 불빛·하늘빛·햇빛)을,
 * 지붕선 위나 건물 사이 틈이면 반사맵(하늘)을 그대로 쓴다. 판마다 휜 법선 덕에 비친 격자가 판마다 어긋난다.
 */
const GLASS_REFLECT = /* glsl */ `
#if defined( USE_ENVMAP ) && defined( RE_IndirectSpecular )
if (gGlass > 0.001 && gDist < 900.0) {
  vec3 oT = normalize(vFacT);
  vec3 oB = normalize(vFacB);
  vec3 oN = normalize(vFacN);
  vec3 oR = reflect(-geometryViewDir, geometryNormal);
  float oRn = dot(oR, oN);
  if (oRn > 0.02) {
    float oDist = 24.0 + 30.0 * bHash(vec2(bSeed * 19.0, gFace));
    float oT1 = oDist / oRn;
    float oY = bY + dot(oR, oB) * oT1;
    float oX = bF.x + dot(oR, oT) * oT1;
    // 픽셀이 맞은편 벽에서 덮는 길이: 스치듯 비칠수록(oRn 작을수록) 길어진다
    float oFoot = (sPix + sDrd * oT1) / max(oRn, 0.04);
    float oSegF = oX / 34.0 + bSeed * 7.0;
    float oSeg = floor(oSegF);
    float oH = 16.0 + 84.0 * bHash(vec2(oSeg, gFace + bSeed * 3.0));
    // 지붕선·건물 사이 틈(경계는 발자국만큼 부드럽게: 판마다 기울어도 얼룩지지 않게)
    float oEdge = 0.6 + 2.0 * oFoot;
    float oGapW = min(0.45, oEdge / 34.0);
    float oHit = (1.0 - smoothstep(0.86 - oGapW, 0.86 + oGapW, fract(oSegF))) * (1.0 - smoothstep(oH - oEdge, oH + oEdge, oY)) * step(-2.0, oY);
    if (oHit > 0.0) {
      // 창 격자(멀면 평균)
      vec2 oC = vec2(oX / 3.3, oY / 3.4);
      vec2 oI = fract(oC);
      float oFine = 1.0 - smoothstep(0.08, 0.2, oFoot / 3.3);
      float oWin = mix(0.42, step(0.2, oI.x) * step(oI.x, 0.8) * step(0.22, oI.y) * step(oI.y, 0.84), oFine);
      vec3 oWall = mix(vec3(0.42, 0.4, 0.37), vec3(0.28, 0.3, 0.33), bHash(vec2(oSeg, 5.0)));
      vec3 oAlb = mix(oWall, vec3(0.05, 0.06, 0.07), oWin);
      vec3 oIrr = getIBLIrradiance(-oN);
      #if NUM_HEMI_LIGHTS > 0
        oIrr += getHemisphereLightIrradiance(hemisphereLights[0], -oN);
      #endif
      #if NUM_DIR_LIGHTS > 0
        oIrr += directionalLights[0].color * max(dot(-oN, directionalLights[0].direction), 0.0) * 0.6;
      #endif
      vec3 oCol = oAlb * oIrr * RECIPROCAL_PI;
      // 밤: 맞은편 창 불빛(칸마다 켜짐/꺼짐, 멀면 평균)
      vec2 oCell = floor(oC);
      float oLit = step(bHash(oCell + oSeg * 7.3), 0.36 * uWindowLights);
      vec3 oLc = mix(vec3(1.0, 0.72, 0.45), vec3(0.85, 0.92, 1.0), step(0.7, bHash(oCell * 1.3 + 2.0)));
      oCol += mix(vec3(0.95, 0.82, 0.65) * 0.36 * uWindowLights * 0.42 * 0.7, oLc * oLit * oWin * (0.5 + 0.5 * bHash(oCell + 9.0)), oFine) * uWinLook1.w;
      #ifdef USE_FOG
        #ifdef FOG_EXP2
          oCol = mix(oCol, fogColor, 1.0 - exp(-fogDensity * fogDensity * oT1 * oT1));
        #endif
      #endif
      radiance = mix(radiance, oCol, oHit * gGlass);
    }
  }
}
#endif
`;

const NORMAL = /* glsl */ `
if (fMask > 0.0) {
  vec3 fN = texture(uFacadeNormal, vec3(fUv, fLayer)).xyz * 2.0 - 1.0;
  normal = normalize(mix(normal, mat3(normalize(vFacT), normalize(vFacB), normal) * fN, fMask));
}
if (uRoofReady > 0.5 && (rNs > 0.0 || sStone * bGround > 0.5)) {
  bool rIsStone = bTop < 0.5;
  vec3 rN = rIsStone ? textureGrad(uRoofNormal, vec3(sStoneUv, RL_CONCRETE), sDx / 1.6, sDy / 1.6).xyz : textureGrad(uRoofNormal, vec3(rUv, rLayer), rDx, rDy).xyz;
  rN = rN * 2.0 - 1.0;
  rN.xy *= rIsStone ? 0.6 : rNs;
  normal = normalize(mat3(normalize(vFacT), normalize(vFacB), normal) * rN);
}
if (sShutter * bGround > 0.0) normal = normalize(normal + normalize(vFacB) * sin(sZ * 6.2832 / 0.09) * 0.35 * sShutter);
// 유리 판: 판마다 살짝 기울고(반사가 판마다 어긋남) 가운데가 볼록·오목(휜 반사). 판이 화면에서 작으면 약하게.
if (gGlass > 0.0) {
  float gT1 = smoothstep(1.5, 4.0, gCellPx);
  float gT2 = smoothstep(4.0, 14.0, gCellPx);
  vec2 gTilt = (vec2(bHash(gCell + vec2(3.7, bSeed * 13.0)), bHash(gCell + vec2(9.1, bSeed * 7.0))) - 0.5) * 0.012 * gT1;
  float gBow = (gPane > 0.5 ? 1.0 : -1.0) * (0.003 + 0.007 * fract(gPane * 7.3)) * gT2;
  vec2 gSlope = gTilt + (gWl - 0.5) * 2.0 * gBow;
  normal = normalize(normal + (normalize(vFacT) * gSlope.x + normalize(vFacB) * gSlope.y) * gGlass);
}
`;

const EMISSIVE = /* glsl */ `
// 유리 뒤 빛은 비스듬할수록 덜 보인다(프레넬 반사만큼 줄어듦).
vec3 gFr = gF0 + (1.0 - gF0) * pow(1.0 - clamp(dot(normal, normalize(vViewPosition)), 0.0, 1.0), 5.0);
totalEmissiveRadiance += gNight * (1.0 - gFr) * gGlass + sEmit;
`;

/** 고층 창 밝기 조절값(WINDOW_LOOK) → 유니폼 두 개. 재질의 userData.windowLook으로 실행 중에도 바꿀 수 있다. */
function windowLookUniforms(): { uWinLook0: { value: Vector4 }; uWinLook1: { value: Vector4 } } {
  const L = WINDOW_LOOK;
  return {
    uWinLook0: { value: new Vector4(L.interiorDay, L.nightGain, L.fixtureGain, L.dayLights) },
    uWinLook1: { value: new Vector4(L.coverDay, L.coverGlow, L.farGlow, L.oppGlow) },
  };
}

type FacadeArrays = [DataArrayTexture, DataArrayTexture, DataArrayTexture, DataArrayTexture];
let facadeLoad: Promise<FacadeArrays> | undefined;

/**
 * 외벽 사진 배열(색·법선·ORM·창 불빛). 한 번만 받아 모든 건물 재질이 같이 쓴다
 * (옥상 텍스처·방 그림과 같은 방식: 트랙을 바꿀 때 다시 받거나 GPU에 쌓이지 않게). 못 받으면 다음에 다시 시도한다.
 */
function facadeArrays(): Promise<FacadeArrays> {
  if (facadeLoad) return facadeLoad;
  const url = (k: string, map: string) => assetUrl(`assets/facades/${k}_${map}.jpg`);
  const keys = FACADES.map((f) => f.key);
  const load: Promise<FacadeArrays> = Promise.all([
    loadTextureArray(keys.map((k) => url(k, 'color')), 1024, true),
    loadTextureArray(keys.map((k) => url(k, 'normal')), 1024, false),
    loadTextureArray(keys.map((k) => url(k, 'orm')), 1024, false),
    loadTextureArray(keys.map((k) => url(k, 'emit')), 512, true),
  ]);
  facadeLoad = load;
  load.catch(() => {
    if (facadeLoad === load) facadeLoad = undefined;
  });
  return load;
}

export function createBuildingMaterial(): MeshStandardMaterial {
  const m = new MeshStandardMaterial({ color: 0xffffff, roughness: 0.8, metalness: 0 });
  const signs: Texture | undefined = signAtlas();
  const look = windowLookUniforms();
  const uniforms = {
    uFacadeColor: { value: null as DataArrayTexture | null },
    uFacadeNormal: { value: null as DataArrayTexture | null },
    uFacadeOrm: { value: null as DataArrayTexture | null },
    uFacadeEmit: { value: null as DataArrayTexture | null },
    uFacadeTile: { value: FACADES.map((f) => new Vector4(f.tile[0], f.tile[1], 0, 0)) },
    uFacadeWin: { value: FACADES.map((f) => new Vector4(f.window.grid[0], f.window.grid[1], f.window.phase[0], f.window.phase[1])) },
    uFacadeOpen: { value: FACADES.map((f) => new Vector4(f.window.open[0], f.window.open[1], 0, 0)) },
    uFacadeReady: { value: 0 },
    // 방 그림(실내 매핑): 다 그리기 전에는 방 평균색만 쓴다.
    uRooms: { value: null as DataArrayTexture | null },
    uRoomsReady: { value: 0 },
    uRoomAvg: { value: Array.from({ length: ROOM_LAYERS }, () => new Vector4(0.45, 0.43, 0.4, 0.25)) },
    ...look,
    uSigns: { value: signs ?? null },
    uSignReady: { value: signs ? 1 : 0 },
    uSignCat: { value: signCategories() },
    ...roofTextureUniforms(),
  };
  m.userData.windowLook = look;
  if (typeof document !== 'undefined') {
    // 이것만 장면이 다 섰는지(sceneLoad)에 넣지 않는다: 받는 것이 아니라 CPU로 1~2초 그리는 것이라 첫 화면이 0.6초 늦어진다. 다른 서킷에서 넘어올 것은 Game이 메뉴가 한가할 때 미리 그린다.
    void roomAtlas().then(({ texture, avg }) => {
      uniforms.uRooms.value = texture;
      avg.forEach((a, i) => uniforms.uRoomAvg.value[i]!.set(a[0], a[1], a[2], a[3]));
      uniforms.uRoomsReady.value = 1;
    });
  }
  // 사진 텍스처는 비동기로 받고, 오기 전에는 계산 외벽을 그린다.
  if (typeof document !== 'undefined' && FACADES.length > 0) {
    void sceneLoad(
      facadeArrays().then(([color, normal, orm, emit]) => {
        uniforms.uFacadeColor.value = color;
        uniforms.uFacadeNormal.value = normal;
        uniforms.uFacadeOrm.value = orm;
        uniforms.uFacadeEmit.value = emit;
        uniforms.uFacadeReady.value = 1;
      }),
    ).catch(() => undefined);
  }
  return patchMaterial(m, {
    key: 'apex-building',
    uniforms,
    vertexHeader: VERTEX_HEADER,
    fragmentHeader: FRAGMENT_HEADER,
    vertexAfter: [['#include <begin_vertex>', VERTEX]],
    fragmentAfter: [
      ['#include <color_fragment>', COLOR],
      ['#include <roughnessmap_fragment>', ROUGHNESS],
      ['#include <metalnessmap_fragment>', METALNESS],
      ['#include <normal_fragment_maps>', NORMAL],
      ['#include <emissivemap_fragment>', EMISSIVE],
      ['#include <lights_physical_fragment>', GLASS_PBR],
      ['#include <lights_fragment_maps>', GLASS_REFLECT],
    ],
  });
}

/** 그림자 깊이 재질: 파라펫 변형을 같이 해야 지붕이 제 그림자에 덮이지 않는다. */
function createBuildingDepthMaterial(): MeshDepthMaterial {
  const m = new MeshDepthMaterial();
  m.onBeforeCompile = (shader) => {
    shader.vertexShader = 'attribute vec3 aRim;\nattribute vec4 aMass;\n' + shader.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>\n${PARAPET_VERTEX}`);
  };
  m.customProgramCacheKey = () => 'apex-building-depth';
  return m;
}

/**
 * 파라펫이 있는 단위 상자(바닥 없음, 위 = 지붕). 꼭짓점 속성 aRim = (안쪽으로 들일지, 아래로 내릴지, 부위).
 * 부위: 0 외벽, 1 파라펫 윗면, 2 파라펫 안쪽 벽, 3 지붕 바닥. 실제 두께·높이는 인스턴스 속성(미터)으로 셰이더가 정한다.
 * parapet = false: 먼 스카이라인용 평지붕 상자(외벽 + 지붕만, 삼각형 10개).
 */
export function buildingGeometry(parapet = true): BufferGeometry {
  const pos: number[] = [];
  const nor: number[] = [];
  const rim: number[] = [];
  type V = [number, number, number, number, number];
  // 꼭짓점: [x, y, z, 안쪽, 아래]
  const quad = (a: V, b: V, c: V, d: V, n: [number, number, number], part: number) => {
    // 감김 방향은 미리보기 위치(안쪽 0.1, 아래 0.1)로 법선과 맞춘다.
    const pv = (v: V) => [v[0] * (1 - v[3] * 0.2), v[1] - v[4] * 0.1, v[2] * (1 - v[3] * 0.2)];
    const [pa, pb, pc] = [pv(a), pv(b), pv(c)];
    const e1 = [pb[0]! - pa[0]!, pb[1]! - pa[1]!, pb[2]! - pa[2]!];
    const e2 = [pc[0]! - pa[0]!, pc[1]! - pa[1]!, pc[2]! - pa[2]!];
    const cr = [e1[1]! * e2[2]! - e1[2]! * e2[1]!, e1[2]! * e2[0]! - e1[0]! * e2[2]!, e1[0]! * e2[1]! - e1[1]! * e2[0]!];
    const flip = cr[0]! * n[0] + cr[1]! * n[1] + cr[2]! * n[2] < 0;
    const tris = flip ? [a, c, b, a, d, c] : [a, b, c, a, c, d];
    for (const v of tris) {
      pos.push(v[0], v[1], v[2]);
      nor.push(n[0], n[1], n[2]);
      rim.push(v[3], v[4], part);
    }
  };
  const C: [number, number][] = [
    [-0.5, -0.5],
    [0.5, -0.5],
    [0.5, 0.5],
    [-0.5, 0.5],
  ];
  for (let k = 0; k < 4; k++) {
    const [x0, z0] = C[k]!;
    const [x1, z1] = C[(k + 1) % 4]!;
    // 바깥 법선: 변 중점 방향
    const mx = (x0 + x1) / 2;
    const mz = (z0 + z1) / 2;
    const n: [number, number, number] = [Math.sign(mx), 0, Math.sign(mz)];
    const inward: [number, number, number] = [-n[0], 0, -n[2]];
    quad([x0, 0, z0, 0, 0], [x1, 0, z1, 0, 0], [x1, 1, z1, 0, 0], [x0, 1, z0, 0, 0], n, 0);
    if (!parapet) continue;
    quad([x0, 1, z0, 0, 0], [x1, 1, z1, 0, 0], [x1, 1, z1, 1, 0], [x0, 1, z0, 1, 0], [0, 1, 0], 1);
    quad([x0, 1, z0, 1, 0], [x1, 1, z1, 1, 0], [x1, 1, z1, 1, 1], [x0, 1, z0, 1, 1], inward, 2);
  }
  const r = parapet ? 1 : 0;
  quad([-0.5, 1, -0.5, r, r], [0.5, 1, -0.5, r, r], [0.5, 1, 0.5, r, r], [-0.5, 1, 0.5, r, r], [0, 1, 0], 3);
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new Float32BufferAttribute(nor, 3));
  g.setAttribute('aRim', new Float32BufferAttribute(rim, 3));
  g.computeBoundingSphere();
  return g;
}

const PARAPET_DEFAULT: Record<number, [number, number]> = {
  [BUILDING_STYLE.glass]: [1.1, 0.3],
  [BUILDING_STYLE.office]: [1.0, 0.35],
  [BUILDING_STYLE.residential]: [1.1, 0.35],
  [BUILDING_STYLE.warehouse]: [0.8, 0.25],
  [BUILDING_STYLE.pit]: [0.9, 0.3],
};

const m4 = new Matrix4();
const q = new Quaternion();
const p = new Vector3();
const s = new Vector3();
const UP = new Vector3(0, 1, 0);

/**
 * 건물(덩어리) 목록 → 파라펫 상자 하나를 인스턴싱한 메시(그리기 1회 + 그림자 1회).
 * parapet = false면 평지붕 상자(먼 스카이라인: 파라펫 높이·두께 0).
 */
export function buildingInstances(spots: readonly (BuildingSpot | MassBlock)[], material: MeshStandardMaterial, parapet = true): InstancedMesh {
  const geo = buildingGeometry(parapet);
  const mesh = new InstancedMesh(geo, material, Math.max(1, spots.length));
  const n = spots.length;
  const style = new Float32Array(n * 4);
  const tint = new Float32Array(n * 3);
  const mass = new Float32Array(n * 4);
  const shop = new Float32Array(n * 4);
  const glass = new Float32Array(n * 4);
  spots.forEach((b, i) => {
    q.setFromAxisAngle(UP, b.yaw);
    p.set(b.x, b.y, b.z);
    s.set(b.w, b.h, b.d);
    m4.compose(p, q, s);
    mesh.setMatrixAt(i, m4);
    const mb = b as Partial<MassBlock>;
    const facade = mb.facade !== undefined && FACADE_INDEX[mb.facade] !== undefined ? FACADE_INDEX[mb.facade]! : facadeFor(b.style, b.seed);
    style.set([b.style, b.seed, b.floorH, facade], i * 4);
    tint.set(b.tint, i * 3);
    const [ph, pt] = !parapet ? [0, 0] : mb.parapetH !== undefined && mb.parapetT !== undefined ? [mb.parapetH, mb.parapetT] : (PARAPET_DEFAULT[b.style] ?? [1, 0.3]);
    const base = mb.base ?? 0;
    const shops = base === 0 && b.style !== BUILDING_STYLE.warehouse && b.style !== BUILDING_STYLE.pit;
    mass.set([base, Math.min(ph, b.h * 0.3), pt, shops ? 1 : 0], i * 4);
    const bays = blockShops(b);
    shop.set([bays.x.margin, bays.x.bay, bays.z.margin, bays.z.bay], i * 4);
    // 고층 창: 유리 종류·방 종류·밤 점유율·전등 색 쪽(원래 건물 시드 기준이라 덩어리끼리 같다)
    const w = windowSpec(b.style, b.seed, FACADES[facade]?.key ?? 'office');
    glass.set([w.glass, w.kind, w.occupancy, w.warmth], i * 4);
  });
  mesh.count = n;
  geo.setAttribute('aStyle', new InstancedBufferAttribute(style, 4));
  geo.setAttribute('aTint', new InstancedBufferAttribute(tint, 3));
  geo.setAttribute('aMass', new InstancedBufferAttribute(mass, 4));
  geo.setAttribute('aShop', new InstancedBufferAttribute(shop, 4));
  geo.setAttribute('aGlass', new InstancedBufferAttribute(glass, 4));
  mesh.customDepthMaterial = createBuildingDepthMaterial();
  mesh.computeBoundingSphere();
  return mesh;
}
