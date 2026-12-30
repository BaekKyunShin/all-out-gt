import { MeshStandardMaterial, type DataArrayTexture, type Texture } from 'three';
import { assetUrl } from '../../../core/assetUrl';
import { patchMaterial } from '../../core/materialPatch';
import { sceneLoad } from '../../core/pendingLoads';
import { loadTextureArray } from '../../core/textureArray';
import { STAND } from './venueLayout';

/**
 * 구조물 실사 텍스처 층(순서 = 셰이더 층 번호). tile = 텍스처 한 장이 덮는 실제 크기(m, Poly Haven 표기).
 * concrete는 방호벽과 같은 사진(public/assets/textures), 나머지는 scripts/assets/venue.mjs로 만든다.
 */
export const VENUE_LAYERS = [
  { key: 'concrete', dir: 'textures', tile: 2.7 },
  { key: 'formwork', dir: 'venue', tile: 2.3 },
  { key: 'steel', dir: 'venue', tile: 2.5 },
  { key: 'roof', dir: 'venue', tile: 2.7 },
  { key: 'shutter', dir: 'venue', tile: 2 },
] as const;

/** 층 번호(GeoBuilder Paint.layer). */
export const LAYER = { concrete: 0, formwork: 1, steel: 2, roof: 3, shutter: 4 } as const;

const N = VENUE_LAYERS.length;

const VERTEX_HEADER = /* glsl */ `
attribute vec3 aVMat;
attribute vec4 aVEmit;
varying vec3 vVMat;
varying vec4 vVEmit;
varying vec2 vVUv;
varying vec3 vVPos;
varying vec3 vVNor;
`;

const VERTEX = /* glsl */ `
vVMat = aVMat;
vVEmit = aVEmit;
vVUv = uv;
vVPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
vVNor = normalize(mat3(modelMatrix) * objectNormal);
`;

const FRAGMENT_HEADER = /* glsl */ `
varying vec3 vVMat;
varying vec4 vVEmit;
varying vec2 vVUv;
varying vec3 vVPos;
varying vec3 vVNor;
uniform highp sampler2DArray uVColor;
uniform highp sampler2DArray uVNormal;
uniform highp sampler2DArray uVOrm;
uniform sampler2D uVSign;
uniform float uVTile[${N}];
uniform float uVReady;
float vHash(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
float vNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(vHash(i), vHash(i + vec2(1.0, 0.0)), u.x), mix(vHash(i + vec2(0.0, 1.0)), vHash(i + vec2(1.0, 1.0)), u.x), u.y);
}
`;

/**
 * 칠: 텍스처 층이면 사진 색 × 칠 색(칠의 거칠기·금속성은 ORM 값에 곱함), FLAT은 칠 그대로,
 * SIGN은 간판 아틀라스, SEAT는 좌석 칸 무늬. 이어서 얼룩·빗물 자국(타일 반복 깨기), 젖음, 눈.
 */
const COLOR = /* glsl */ `
float vLayer = floor(vVMat.x + 0.5);
vec2 vTUv = vVUv / uVTile[int(clamp(vLayer, 0.0, ${N - 1}.0))];
// 미분은 분기 밖에서(층이 바뀌는 경계에서도 밉맵이 튀지 않게 textureGrad로 쓴다).
vec2 vDx = dFdx(vTUv);
vec2 vDy = dFdy(vTUv);
vec2 vSDx = dFdx(vVUv);
vec2 vSDy = dFdy(vVUv);
float vSq = vVUv.x / ${STAND.seatPitch.toFixed(3)};
float vSw = fwidth(vSq) * 1.5 + 1e-4;
vec3 vQ0 = dFdx(-vViewPosition);
vec3 vQ1 = dFdy(-vViewPosition);
bool vTex = vLayer > -0.5 && uVReady > 0.5;
float vRough = vVMat.y;
float vMetal = vVMat.z;
float vAo = 1.0;
if (vTex) {
  vec3 tCol = textureGrad(uVColor, vec3(vTUv, vLayer), vDx, vDy).rgb;
  vec3 tOrm = textureGrad(uVOrm, vec3(vTUv, vLayer), vDx, vDy).rgb;
  diffuseColor.rgb *= tCol;
  vRough = clamp(tOrm.g * vVMat.y, 0.04, 1.0);
  vMetal = clamp(tOrm.b * vVMat.z, 0.0, 1.0);
  vAo = mix(1.0, tOrm.r, 0.8);
  diffuseColor.rgb *= mix(1.0, tOrm.r, 0.35);
  // 큰 얼룩(타일 반복 깨기) + 세로 빗물 자국(벽면)
  float vMacro = vNoise(vVPos.xz * 0.11 + vVPos.y * 0.07) * 0.6 + vNoise(vVPos.xz * 0.37 - vVPos.y * 0.21) * 0.4;
  diffuseColor.rgb *= 0.86 + 0.26 * vMacro;
  float vWall = 1.0 - smoothstep(0.35, 0.6, abs(vVNor.y));
  float vAlong = dot(vVPos.xz, normalize(vec2(-vVNor.z, vVNor.x) + 1e-5));
  float vStreak = smoothstep(0.55, 0.95, vNoise(vec2(vAlong * 2.3, vVPos.y * 0.09))) * vWall;
  diffuseColor.rgb *= 1.0 - 0.22 * vStreak * (vLayer < 1.5 ? 1.0 : 0.5);
} else if (vLayer < -1.5 && vLayer > -2.5) {
  diffuseColor.rgb *= textureGrad(uVSign, vVUv, vSDx, vSDy).rgb;
} else if (vLayer < -2.5) {
  // 좌석: 칸마다 이음새(어두운 틈)와 위로 갈수록 밝아지는 등받이 곡면. 멀면 평균으로.
  float sx = fract(vSq);
  float seat = smoothstep(0.05 - vSw, 0.05 + vSw, sx) * (1.0 - smoothstep(0.95 - vSw, 0.95 + vSw, sx));
  seat = mix(seat, 0.9, smoothstep(0.25, 0.6, vSw));
  diffuseColor.rgb *= (0.72 + 0.4 * vVUv.y) * (0.92 + 0.16 * vHash(vec2(floor(vSq), floor(vVPos.y * 2.0))));
  diffuseColor.rgb = mix(diffuseColor.rgb * 0.15, diffuseColor.rgb, seat);
}
float vUp = smoothstep(0.55, 0.9, vVNor.y);
diffuseColor.rgb *= 1.0 - uWetness * 0.28;
vRough = mix(vRough, min(vRough, 0.18), uWetness * (0.35 + 0.65 * vUp));
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.86, 0.89, 0.93), uSnow * vUp * 0.9);
vRough = mix(vRough, 0.85, uSnow * vUp);
`;

const ROUGHNESS = /* glsl */ `
roughnessFactor = vRough;
`;

const METALNESS = /* glsl */ `
metalnessFactor = vMetal;
`;

/** 노멀맵: 화면 미분으로 접선 공간을 만든다(임의 모양에도 맞음). */
const NORMAL = /* glsl */ `
if (vTex) {
  vec3 vMapN = textureGrad(uVNormal, vec3(vTUv, vLayer), vDx, vDy).xyz * 2.0 - 1.0;
  vec3 vQ1p = cross(vQ1, normal);
  vec3 vQ0p = cross(normal, vQ0);
  vec3 vT = vQ1p * vDx.x + vQ0p * vDy.x;
  vec3 vB = vQ1p * vDx.y + vQ0p * vDy.y;
  float vDet = max(dot(vT, vT), dot(vB, vB));
  float vSc = vDet == 0.0 ? 0.0 : inversesqrt(vDet);
  normal = normalize(mat3(vT * vSc, vB * vSc, normal) * vMapN);
}
`;

/** 발광 방식(GeoBuilder EMIT): 1 LED, 2 등(밤), 3 실내 불빛, 4 조명 받는 면, 5 아틀라스 화면, 6 아틀라스 실내(밤). */
const EMISSIVE = /* glsl */ `
float vEm = floor(vVEmit.w + 0.5);
vec3 vEc = vVEmit.rgb;
if (vEm == 1.0) totalEmissiveRadiance += vEc * (0.75 + uStreetLights * 1.1);
else if (vEm == 2.0) totalEmissiveRadiance += vEc * uStreetLights;
else if (vEm == 3.0) totalEmissiveRadiance += vEc * uWindowLights;
else if (vEm == 4.0) totalEmissiveRadiance += diffuseColor.rgb * vEc * uStreetLights;
else if (vEm == 5.0) totalEmissiveRadiance += textureGrad(uVSign, vVUv, vSDx, vSDy).rgb * vEc * (0.75 + uStreetLights * 1.1);
else if (vEm == 6.0) totalEmissiveRadiance += textureGrad(uVSign, vVUv, vSDx, vSDy).rgb * vEc * (0.12 + uWindowLights);
`;

const AO = /* glsl */ `
reflectedLight.indirectDiffuse *= vAo;
reflectedLight.indirectSpecular *= vAo;
`;

/** 구조물 공용 재질(그리기 1회로 콘크리트·강철·지붕·셔터·유리·간판·좌석·발광을 모두 그린다). */
export function createVenueMaterial(sign: Texture | null): { material: MeshStandardMaterial; textures: () => Texture[] } {
  const m = new MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 0 });
  const uniforms = {
    uVColor: { value: null as DataArrayTexture | null },
    uVNormal: { value: null as DataArrayTexture | null },
    uVOrm: { value: null as DataArrayTexture | null },
    uVSign: { value: sign },
    uVTile: { value: VENUE_LAYERS.map((l) => l.tile) },
    uVReady: { value: 0 },
  };
  // 사진 텍스처는 비동기로 받고, 오기 전에는 칠 색만으로 그린다.
  if (typeof document !== 'undefined') {
    const url = (l: (typeof VENUE_LAYERS)[number], map: string) => assetUrl(`assets/${l.dir}/${l.key}_${map}.jpg`);
    void sceneLoad(
      Promise.all([
        loadTextureArray(VENUE_LAYERS.map((l) => url(l, 'color')), 1024, true),
        loadTextureArray(VENUE_LAYERS.map((l) => url(l, 'normal')), 1024, false),
        loadTextureArray(VENUE_LAYERS.map((l) => url(l, 'orm')), 512, false),
      ]).then(([color, normal, orm]) => {
        uniforms.uVColor.value = color;
        uniforms.uVNormal.value = normal;
        uniforms.uVOrm.value = orm;
        uniforms.uVReady.value = 1;
      }),
    ).catch(() => undefined);
  }
  const material = patchMaterial(m, {
    key: 'apex-venue',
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
      ['#include <aomap_fragment>', AO],
    ],
  });
  const textures = (): Texture[] => [uniforms.uVColor.value, uniforms.uVNormal.value, uniforms.uVOrm.value, sign].filter((t): t is Texture => t !== null);
  return { material, textures };
}
