import {
  CanvasTexture,
  CustomBlending,
  OneFactor,
  OneMinusSrcAlphaFactor,
  SrcAlphaFactor,
  ZeroFactor,
  Color,
  DataTexture,
  DoubleSide,
  FloatType,
  LinearFilter,
  MeshStandardMaterial,
  RGBAFormat,
  RGFormat,
  RedFormat,
  RepeatWrapping,
  SRGBColorSpace,
  ShaderChunk,
  UnsignedByteType,
  Vector2,
  type Texture,
} from 'three';
import { assetUrl } from '../../core/assetUrl';
import { clamp } from '../../core/math';
import { patchMaterial } from '../core/materialPatch';
import { refill, sceneTexture } from '../core/pendingLoads';
import { ROAD_SSR_UNIFORMS, SSR_RECEIVER_GLSL, ssrAlphaGlsl, ssrRadianceGlsl } from '../core/ssrState';
import { WET_GLSL, WET_UNIFORMS } from '../weather/wetSurface';
import { BOXES_MAX, ROAD_STAGE_UNIFORMS } from './roadStage';
import { MENU_BACKDROP, wallBackdropCells } from './scenery/venueLayout';
import { HOUSE_CAP, HOUSE_SPONSOR, SIGN_FONT, SPONSORS, drawHouseLogo, tileZoom, whenSignsReady } from './signage';
import { makeAsphaltTexture } from './textures';

const photoCache = new Map<string, Texture>();

/**
 * 실사 텍스처(public/assets/textures). 그림이 오기 전에도 재질 구성이 같도록 바로 Texture를 만든다.
 * 같은 그림은 한 번만 받아 모든 트랙의 재질이 같이 쓴다(트랙을 바꿀 때 다시 받거나 새지 않게, 광고판·펜스 아틀라스와 같은 방식).
 */
export function photoTexture(key: string, map: 'color' | 'normal' | 'orm'): Texture {
  const id = `${key}_${map}`;
  const hit = photoCache.get(id);
  if (hit) return refill(hit);
  const t = sceneTexture(assetUrl(`assets/textures/${id}.jpg`));
  t.wrapS = RepeatWrapping;
  t.wrapT = RepeatWrapping;
  t.anisotropy = 8;
  if (map === 'color') t.colorSpace = SRGBColorSpace;
  photoCache.set(id, t);
  return t;
}

/** 레이싱 라인 표: 트랙을 따라 라인이 중앙에서 얼마나 옆에 있는지(타이어 고무 자국용). */
export interface RoadLine {
  /** 트랙 샘플마다 중앙선에서 왼쪽(+)으로 옮긴 거리(m). */
  offset: ArrayLike<number>;
  /** 한 바퀴 길이(m). */
  length: number;
}

/** 라인 표에 담는 옆 거리 범위(±m)와 최대 칸 수(텍스처 폭). */
const LINE_RANGE = 12;
const LINE_SAMPLES_MAX = 2048;

/** 레이싱 라인 옆 거리를 1차원 텍스처(8비트, 약 9cm 단위)로. 없으면 1칸짜리(쓰지 않음). */
function racingLineTexture(line?: RoadLine): DataTexture {
  const src = line?.offset;
  const n = src && src.length > 0 ? Math.min(LINE_SAMPLES_MAX, src.length) : 1;
  const data = new Uint8Array(n);
  for (let k = 0; k < n; k++) {
    const o = src && src.length > 0 ? src[Math.min(src.length - 1, Math.floor(((k + 0.5) / n) * src.length))]! : 0;
    data[k] = Math.round(clamp(o / LINE_RANGE / 2 + 0.5, 0, 1) * 255);
  }
  const t = new DataTexture(data, n, 1, RedFormat, UnsignedByteType);
  t.wrapS = RepeatWrapping;
  t.magFilter = LinearFilter;
  t.minFilter = LinearFilter;
  t.needsUpdate = true;
  return t;
}

export interface LampLayout {
  spacing: number;
  offset: number;
  /** 슬롯 k(진행거리 offset + k·spacing)에 가로등이 있는지. 짝수 k = 왼쪽, 홀수 = 오른쪽. */
  present: boolean[];
  /** 슬롯마다 도로 가장자리에서 가로등 머리까지 바깥쪽 거리(m, 0~10). */
  headOut: number[];
  height: number;
  /** 슬롯마다 가로등 머리(발광면) 월드 위치 xyz(젖은 노면 반사 줄기). 없으면 반사 줄기를 생략. */
  head?: Float32Array;
}

/** 가로등 세기(LampLights 점광원과 같은 cd, 밤 1 기준). */
const LAMP_CANDELA = 650;

/** 슬롯별 가로등 머리 위치(RGBA32F: xyz, 있음 1). */
function lampHeadTexture(lamps?: LampLayout): DataTexture {
  const n = Math.max(1, lamps?.present.length ?? 1);
  const data = new Float32Array(n * 4);
  lamps?.present.forEach((p, k) => {
    if (!p || !lamps.head) return;
    data.set([lamps.head[k * 3]!, lamps.head[k * 3 + 1]!, lamps.head[k * 3 + 2]!, 1], k * 4);
  });
  const t = new DataTexture(data, n, 1, RGBAFormat, FloatType);
  t.needsUpdate = true;
  return t;
}

/**
 * 노면은 가로등 점광원(LampLights, 가까운 몇 개)의 정반사를 빼고, 모든 가로등의 정반사를 직접 계산한다
 * (화면 밖 가로등도 젖은 노면에 세로 줄기를 남기고, 가까운 몇 개만 반사가 생기는 일이 없게). 확산광은 그대로.
 */
function roadLightsBegin(): string {
  const chunk = ShaderChunk.lights_fragment_begin;
  const call = 'RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );';
  const start = chunk.indexOf('#if ( NUM_POINT_LIGHTS > 0 )');
  const at = chunk.indexOf(call, start);
  if (start < 0 || at < 0) throw new Error('roadLightsBegin: 점광원 반복문을 찾지 못함');
  const keep = `{ vec3 rKeepSpec = reflectedLight.directSpecular; ${call} reflectedLight.directSpecular = mix(reflectedLight.directSpecular, rKeepSpec, rLampSpecOn); }`;
  return chunk.slice(0, at) + keep + chunk.slice(at + call.length);
}

/**
 * 도로 노면: 아스팔트 결 + 큰 얼룩, 레이싱 라인 고무 자국, 출발선 체크무늬·그리드 칸(친구 방에서는 자리가 다르다 — roadStage.ts),
 * 마른 날 스치는 각 광택(노을 해 쪽 반사 띠), 젖음(틈부터 물이 차 어두워지고 매끈해짐·웅덩이·가장자리 배수로·빗방울 파문),
 * 눈(가장자리부터 쌓임), 밤 가로등 불빛 웅덩이(광원 대신 진행거리 기준으로 계산).
 * 젖은 날 반사(ssr.ts)가 켜지면 환경 반사는 반사 패스가 맡고, 알파에 −반사 세기(물 덮임)를 적는다.
 */
export function createRoadMaterial(startS: number, lamps?: LampLayout, line?: RoadLine): MeshStandardMaterial {
  // 실사 아스팔트(Poly Haven asphalt_track, 2m 한 장). 노드 테스트 환경에서는 계산 텍스처.
  const photo = typeof document !== 'undefined';
  const orm = photo ? photoTexture('asphalt', 'orm') : null;
  const m = new MeshStandardMaterial({
    map: photo ? photoTexture('asphalt', 'color') : makeAsphaltTexture(),
    normalMap: photo ? photoTexture('asphalt', 'normal') : null,
    normalScale: new Vector2(0.9, 0.9),
    roughnessMap: orm,
    aoMap: orm,
    aoMapIntensity: 0.6,
    roughness: 1,
    metalness: 0,
  });
  const present = lamps?.present ?? [false];
  const maskData = new Uint8Array(present.length * 2);
  present.forEach((p, k) => {
    maskData[k * 2] = p ? 255 : 0;
    maskData[k * 2 + 1] = Math.round(Math.min(10, Math.max(0, lamps?.headOut[k] ?? 1.4)) * 25.5);
  });
  const mask = new DataTexture(maskData, present.length, 1, RGFormat, UnsignedByteType);
  mask.needsUpdate = true;
  const lampPos = lampHeadTexture(lamps);
  const lineTex = racingLineTexture(line);
  // 트랙마다 만드는 표(가로등·레이싱 라인)는 재질과 함께 버린다(트랙을 바꿀 때 새지 않게).
  m.addEventListener('dispose', () => {
    mask.dispose();
    lampPos.dispose();
    lineTex.dispose();
  });
  const road = patchMaterial(m, {
    key: 'apex-road',
    uniforms: {
      uStartS: { value: startS },
      uLampMask: { value: mask },
      uLampPos: { value: lampPos },
      uLampI: { value: lamps?.head ? LAMP_CANDELA : 0 },
      uLampCount: { value: present.length },
      uLampSpacing: { value: lamps?.spacing ?? 1000 },
      uLampOffset: { value: lamps?.offset ?? 0 },
      uLampH: { value: lamps?.height ?? 8.7 },
      uLampColor: { value: new Color(1, 0.78, 0.52) },
      uLine: { value: lineTex },
      uLineLen: { value: line?.length ?? 1 },
      uLineOn: { value: line ? 1 : 0 },
      ...ROAD_SSR_UNIFORMS,
      ...WET_UNIFORMS,
      ...ROAD_STAGE_UNIFORMS,
    },
    vertexHeader: 'attribute vec3 aRoad;\nvarying vec3 vRoad;\nvarying vec3 vRoadW;',
    vertexAfter: [['#include <begin_vertex>', 'vRoad = aRoad; vRoadW = (modelMatrix * vec4(position, 1.0)).xyz;']],
    fragmentHeader:
      WET_GLSL +
      /* glsl */ `
varying vec3 vRoad;
varying vec3 vRoadW;
uniform float uStartS;
uniform sampler2D uLampMask;
uniform float uLampCount;
uniform float uLampSpacing;
uniform float uLampOffset;
uniform float uLampH;
uniform vec3 uLampColor;
uniform sampler2D uLampPos;
uniform float uLampI;
uniform float uLampStreak;
uniform vec3 uGridBox[${BOXES_MAX}];
uniform sampler2D uLine;
uniform float uLineLen;
uniform float uLineOn;
uniform float uRain;
${SSR_RECEIVER_GLSL}
float lampPool(float s, float lat, float hw) {
  float sum = 0.0;
  float k0 = floor((s - uLampOffset) / uLampSpacing);
  for (int j = -1; j <= 2; j++) {
    float k = k0 + float(j);
    if (k < 0.0 || k >= uLampCount) continue;
    vec2 slot = texture2D(uLampMask, vec2((k + 0.5) / uLampCount, 0.5)).rg;
    float side = mod(k, 2.0) < 0.5 ? 1.0 : -1.0;
    float ds = s - (uLampOffset + k * uLampSpacing);
    float dl = lat - side * (hw + slot.g * 10.0);
    float on = slot.r;
    float d2 = ds * ds + dl * dl + uLampH * uLampH;
    sum += on * uLampH / (d2 * sqrt(d2));
  }
  return sum;
}
/**
 * 젖은 노면 위 가로등 반사 줄기: 시선 방향(화면 세로)으로 늘인 비등방 GGX.
 * 등방 GGX는 추적 카메라 높이에서 둥근 얼룩이 되므로 물막 위 반사가 세로로 길게 끌리는 모습을 따로 만든다.
 */
float streakGGX(vec3 N, vec3 V, vec3 L, float alpha, float stretch) {
  vec3 H = normalize(L + V);
  vec3 Vp = V - N * dot(V, N);
  float lv = length(Vp);
  vec3 T = lv > 1e-4 ? Vp / lv : vec3(1.0, 0.0, 0.0);
  vec3 B = cross(N, T);
  float at = alpha * stretch;
  float ab = alpha;
  float ht = dot(H, T) / at;
  float hb = dot(H, B) / ab;
  float hn = dot(H, N);
  float d = ht * ht + hb * hb + hn * hn;
  float D = 1.0 / (3.14159265 * at * ab * d * d);
  float nl = max(dot(N, L), 1e-3);
  float nv = max(dot(N, V), 1e-3);
  float a2 = at * ab;
  float vis = 0.5 / max(nl * sqrt(nv * nv * (1.0 - a2) + a2) + nv * sqrt(nl * nl * (1.0 - a2) + a2), 1e-5);
  float F = 0.02 + 0.98 * pow(1.0 - max(dot(V, H), 0.0), 5.0);
  return F * vis * D * nl;
}
`,
    fragmentAfter: [
      [
        '#include <map_fragment>',
        /* glsl */ `
float rs = vRoad.x;
float rl = vRoad.y;
float rhw = vRoad.z;
vec2 rw = vRoadW.xz;
float big = rNoise(rw * 0.035) * 0.6 + rNoise(rw * 0.11) * 0.4;
diffuseColor.rgb *= 0.82 + 0.3 * big;
// 레이싱 라인: 타이어 고무가 묻어 조금 어둡다(거칠기에서는 더 매끈).
float rRub = uLineOn * rubberLine(rl - (texture2D(uLine, vec2(rs / uLineLen, 0.5)).r - 0.5) * ${(2 * LINE_RANGE).toFixed(1)}, rs);
diffuseColor.rgb *= 1.0 - 0.32 * rRub;
// 차선: 양쪽 가장자리 실선 + 가운데 점선(12m 주기)
float rLw = fwidth(rl) + 1e-4;
float rEdge = 1.0 - smoothstep(0.1 - rLw, 0.1 + rLw, abs(abs(rl) - (rhw - 0.55)));
float rCenter = (1.0 - smoothstep(0.075 - rLw, 0.075 + rLw, abs(rl))) * step(fract(rs / 12.0), 0.5);
float rPaint = max(rEdge, rCenter) * (0.7 + 0.3 * rNoise(rw * 2.3));
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.6, 0.6, 0.58), rPaint);
// 출발선(체크무늬)과 그리드 칸
float ds0 = rs - uStartS;
float chk = mod(floor(rl / 0.55) + floor(ds0 / 0.55), 2.0);
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.03 + chk * 0.8), step(abs(ds0), 1.1) * step(abs(rl), rhw - 0.25));
for (int k = 0; k < ${BOXES_MAX}; k++) {
  float sk = uStartS - uGridBox[k].x;
  float lk = uGridBox[k].y + uGridBox[k].z * rhw;
  float bar = step(abs(rs - sk), 0.09) * step(abs(rl - lk), 1.25);
  float legs = step(rs, sk) * step(sk - 1.6, rs) * step(abs(abs(rl - lk) - 1.2), 0.07);
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.78), max(bar, legs));
}
// 젖음: 아스팔트 틈(AO가 어두운 곳)부터 물이 차고, 웅덩이·가장자리 배수로에 고인다. 바퀴 자국은 물이 밀려 덜 고인다.
#ifdef USE_AOMAP
float rCav = clamp((0.86 - texture2D(aoMap, vAoMapUv).r) * 2.6, 0.0, 1.0);
#else
float rCav = 0.3;
#endif
float rGut = gutterWater(rl, rhw);
float rPuddle = puddleCoverage(puddleField(rw) + rGut * 0.2 + rCav * 0.1 - rRub * 0.08, uWetness);
// 물 덮임(반사 세기): 축축한 노면 0.5~0.95(틈에 물이 찬 만큼), 고인 물 1. 도색 선은 물막이 고르게 덮는다.
float rWater = mix(0.5 + 0.3 * rCav + 0.15 * rGut, 1.0, rPuddle);
rWater = mix(rWater, 0.78, rPaint);
diffuseColor.rgb *= mix(1.0, 0.5, uWetness * (0.8 + 0.2 * rCav)) * mix(1.0, 0.62, rPuddle);
// 눈: 가장자리부터, 가운데는 바퀴 자국만 남는다
// 가운데 눈은 진행 방향으로 길게 늘어진 줄(바퀴가 지나간 자리는 비고 사이에만 남는다).
float rRut = smoothstep(0.42, 0.72, rNoise(vec2(rl * 1.4, rs * 0.06))) * (0.5 + 0.5 * rNoise(vec2(rl * 0.3, rs * 0.02)));
float rSnow = uSnow * (smoothstep(rhw - 3.2, rhw - 0.2, abs(rl)) * (0.6 + 0.4 * rNoise(rw * 0.7)) + 0.35 * rRut);
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.82, 0.85, 0.9), clamp(rSnow, 0.0, 1.0));
float rSsr = uWetness * rWater * (1.0 - clamp(rSnow, 0.0, 1.0));
// 가로등 정반사를 직접 계산하는 동안(불 켜짐)은 가로등 점광원의 정반사를 뺀다(roadLightsBegin).
float rLampSpecOn = uLampI > 0.0 && uStreetLights > 0.01 ? 1.0 : 0.0;
`,
      ],
      [
        '#include <roughnessmap_fragment>',
        /* glsl */ `
// 마른 노면: 스치는 각에서는 거친 알갱이가 서로 가려 더 매끈해 보인다(노을 해 쪽 은은한 광택 띠). 고무 라인은 더 매끈.
float rGraze = 1.0 - abs(dot(normalize(vNormal), normalize(vViewPosition)));
roughnessFactor *= (1.0 - 0.38 * rGraze * rGraze * rGraze) * (1.0 - 0.22 * rRub);
roughnessFactor = mix(roughnessFactor, 0.55, rPaint);
// 젖음: 물막이 틈을 채운 만큼 매끈해지고, 고인 물은 거울.
roughnessFactor = mix(roughnessFactor, mix(0.34, 0.2, rCav), uWetness);
roughnessFactor = mix(roughnessFactor, 0.03, rPuddle);
roughnessFactor = mix(roughnessFactor, 0.9, clamp(rSnow, 0.0, 1.0));
`,
      ],
      [
        '#include <normal_fragment_maps>',
        /* glsl */ `
// 물이 고이면 수면은 평평하다(아스팔트 결이 물에 잠긴다). 물막만 있어도 결이 조금 무뎌진다.
normal = normalize(mix(normal, normalize(vNormal), clamp(rPuddle + uWetness * 0.3, 0.0, 1.0)));
// 빗방울 파문은 가까운 고인 물에서만(멀면 점 무늬로 깨진다). 파문은 비친 모습도 흔든다(rShake).
float rNear = 1.0 - smoothstep(8.0, 30.0, length(vViewPosition));
vec2 rShake = vec2(0.0);
if (uRain * rPuddle * rNear > 0.01) {
  vec2 rg = rippleGrad(rw, uTime) * uRain;
  vec3 nW = normalize(vec3(-rg.x, 1.0, -rg.y));
  normal = normalize(mix(normal, normalize((viewMatrix * vec4(nW, 0.0)).xyz), rPuddle * rNear));
  rShake = rg * (rPuddle * rNear * 0.012 / (1.0 + length(vViewPosition) * 0.08));
}
`,
      ],
      ['#include <emissivemap_fragment>', 'totalEmissiveRadiance += diffuseColor.rgb * uLampColor * lampPool(rs, rl, rhw) * uStreetLights * 520.0;'],
      // 젖은 날: 환경 반사 대신 화면 반사(반사 패스가 지난 프레임에 만든 것, 정보 없는 곳은 환경맵 그대로).
      ['#include <lights_fragment_maps>', ssrRadianceGlsl('vRoadW', 'rShake')],
      [
        '#include <lights_fragment_end>',
        /* glsl */ `
// 모든 가로등의 정반사: 젖을수록 시선 방향으로 길게 늘어난 빛줄기(마른 날은 거의 등방).
// 앞쪽 3칸·뒤 1칸만 보고, 멀면 서서히 끈다.
if (rLampSpecOn > 0.5) {
  float rK0 = floor((rs - uLampOffset) / uLampSpacing);
  float rA = max(material.roughness * material.roughness, mix(0.004, 0.025, uWetness));
  float rStretch = mix(1.2, 3.6, uWetness);
  float rCalm = mix(1.0, uLampStreak, uWetness); // 마른 노면의 은은한 광택은 그대로 둔다
  for (int j = -1; j <= 3; j++) {
    int k = int(rK0) + j;
    if (k < 0 || float(k) >= uLampCount) continue;
    vec4 lp = texelFetch(uLampPos, ivec2(k, 0), 0);
    if (lp.w < 0.5) continue;
    vec3 toL = lp.xyz - vRoadW;
    float d2 = dot(toL, toL);
    vec3 L = normalize((viewMatrix * vec4(toL, 0.0)).xyz);
    float fade = 1.0 - smoothstep(9000.0, 16000.0, d2);
    reflectedLight.directSpecular += uLampColor * (uLampI * rCalm * uStreetLights * fade / max(d2, 4.0) * streakGGX(normal, geometryViewDir, L, rA, rStretch));
  }
}
`,
      ],
      ['#include <dithering_fragment>', ssrAlphaGlsl('rSsr')],
    ],
  });
  // 노면만: 가로등 점광원의 정반사를 빼는 조명 조각(위의 직접 계산과 겹치지 않게).
  const patched = road.onBeforeCompile;
  road.onBeforeCompile = (shader, renderer) => {
    patched.call(road, shader, renderer);
    shader.fragmentShader = shader.fragmentShader.replace('#include <lights_fragment_begin>', roadLightsBegin());
  };
  return road;
}

/** 런오프(포장 갓길): 정점 색 + 젖음. 아스팔트 갓길은 젖으면 노면처럼 웅덩이가 생기고 반사를 받는다. */
export function createRunoffMaterial(): MeshStandardMaterial {
  const m = new MeshStandardMaterial({ vertexColors: true, roughness: 0.92 });
  return patchMaterial(m, {
    key: 'apex-runoff',
    uniforms: { ...ROAD_SSR_UNIFORMS },
    vertexHeader: 'varying vec3 vRunW;',
    vertexAfter: [['#include <begin_vertex>', 'vRunW = (modelMatrix * vec4(position, 1.0)).xyz;']],
    fragmentHeader: WET_GLSL + SSR_RECEIVER_GLSL + 'varying vec3 vRunW;',
    fragmentAfter: [
      [
        '#include <color_fragment>',
        /* glsl */ `
// 아스팔트 갓길(어둡고 회색)만 물이 고이고 반사를 받는다. 잔디·자갈은 젖어 어두워지기만.
float oMax = max(vColor.r, max(vColor.g, vColor.b));
float oAsph = (1.0 - smoothstep(0.07, 0.11, oMax)) * (1.0 - smoothstep(0.015, 0.04, oMax - min(vColor.r, min(vColor.g, vColor.b))));
float oPuddle = puddleCoverage(puddleField(vRunW.xz) + 0.05, uWetness) * oAsph;
float oSsr = uWetness * oAsph * mix(0.35 + 0.2 * rNoise(vRunW.xz * 2.7), 1.0, oPuddle) * (1.0 - uSnow);
diffuseColor.rgb *= (1.0 - uWetness * 0.35) * mix(1.0, 0.7, oPuddle);
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.85, 0.88, 0.92), uSnow * 0.8);
`,
      ],
      ['#include <roughnessmap_fragment>', 'roughnessFactor = mix(roughnessFactor, 0.35, uWetness); roughnessFactor = mix(roughnessFactor, 0.04, oPuddle);'],
      ['#include <lights_fragment_maps>', ssrRadianceGlsl('vRunW')],
      ['#include <dithering_fragment>', ssrAlphaGlsl('oSsr')],
    ],
  });
}

/** 연석(빨강·흰 띠, 정점 색): 젖으면 칠이 어둡고 매끈해지며 노면처럼 반사를 받는다. */
export function createCurbMaterial(): MeshStandardMaterial {
  return patchMaterial(new MeshStandardMaterial({ vertexColors: true, roughness: 0.55 }), {
    key: 'apex-curb',
    uniforms: { ...ROAD_SSR_UNIFORMS },
    vertexHeader: 'varying vec3 vCurbW;',
    vertexAfter: [['#include <begin_vertex>', 'vCurbW = (modelMatrix * vec4(position, 1.0)).xyz;']],
    fragmentHeader: WET_GLSL + SSR_RECEIVER_GLSL + 'varying vec3 vCurbW;',
    fragmentAfter: [
      [
        '#include <color_fragment>',
        /* glsl */ `
// 젖으면 칠이 어두워지고, 눈은 얼룩으로 쌓인다(칠이 고르게 바래 보이지 않게).
diffuseColor.rgb *= 1.0 - uWetness * 0.3;
float cSnow = uSnow * smoothstep(0.38, 0.62, rNoise(vCurbW.xz * 0.9) * 0.7 + rNoise(vCurbW.xz * 3.7) * 0.3);
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.85, 0.88, 0.92), cSnow);
float cSsr = uWetness * 0.62 * (1.0 - cSnow);
`,
      ],
      ['#include <roughnessmap_fragment>', 'roughnessFactor = mix(roughnessFactor, 0.16, uWetness);'],
      ['#include <lights_fragment_maps>', ssrRadianceGlsl('vCurbW')],
      ['#include <dithering_fragment>', ssrAlphaGlsl('cSsr')],
    ],
  });
}

/** 방호벽 광고판: 진행 방향 12m마다 한 장(roadMesh의 벽 uv), 벽(0.95m) 높이의 12~90%에 붙는다. */
const WALL_BOARD = { pitch: 12, height: 0.95 * 0.78 } as const;

/**
 * 자사 판(0번 칸): 남의 상표처럼 한 장에 맞춰 늘이지 않고, 한 장을 tiles구획으로 나눠 구획마다 상표를 제 비율로 놓는다.
 * aspect = 칸을 그리는 기준 판 비율(가로 ÷ 세로), inset = 구획의 남는 자리를 채우는 칸 가장자리(먹색) 위치.
 */
const HOUSE_WALL = { tiles: 2, aspect: 4.8, inset: 0.02 } as const;
const HOUSE_WALL_ZOOM = tileZoom(WALL_BOARD.pitch / WALL_BOARD.height, HOUSE_WALL.aspect, HOUSE_WALL.tiles);

let bannerAtlas: Texture | undefined;

function drawBanners(ctx: CanvasRenderingContext2D): void {
  SPONSORS.forEach((sp, i) => {
    const x = (i % 2) * 512;
    const y = Math.floor(i / 2) * 128;
    if (sp.house) {
      drawHouseLogo(ctx, [x, y, 512, 128], { aspect: HOUSE_WALL.aspect, cap: HOUSE_CAP });
      return;
    }
    ctx.fillStyle = sp.bg;
    ctx.fillRect(x, y, 512, 128);
    if (sp.accent) {
      ctx.fillStyle = sp.accent;
      ctx.fillRect(x, y + 104, 512, 24);
    }
    ctx.fillStyle = sp.fg;
    ctx.font = `italic 800 ${sp.text.length > 8 ? 66 : 80}px ${SIGN_FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(sp.text, x + 256, y + 64);
  });
}

/** 방호벽 광고판 아틀라스: 2열 × 4행(자사 + 가상의 후원사). 글꼴·자사 로고 그림이 늦게 오면 다시 그린다. */
export function makeBannerAtlas(): Texture {
  if (bannerAtlas) return bannerAtlas;
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 512;
  const ctx = c.getContext('2d')!;
  drawBanners(ctx);
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  t.anisotropy = 8;
  whenSignsReady(() => {
    drawBanners(ctx);
    t.needsUpdate = true;
  });
  bannerAtlas = t;
  return t;
}

/** 메뉴 배경 구간에서 자사 칸 대신 쓰는 칸들(판 번호마다 돌아가며, venueLayout.wallBackdropCell과 같은 식). */
const BACKDROP_CELLS = wallBackdropCells(SPONSORS.length, HOUSE_SPONSOR);
/** GLSL: 판 번호 → 대체 칸(삼항 사슬). */
const BACKDROP_CELL_GLSL = BACKDROP_CELLS.slice(0, -1).reduceRight(
  (rest, cell, i) => `(wk < ${(i + 0.5).toFixed(1)} ? ${cell.toFixed(1)} : ${rest})`,
  BACKDROP_CELLS[BACKDROP_CELLS.length - 1]!.toFixed(1),
);

export interface WallTrack {
  /** 출발선 위치(m)와 한 바퀴 길이(m): 메뉴 배경 구간(MENU_BACKDROP)의 판을 고른다. */
  startS: number;
  length: number;
}

/**
 * 콘크리트 방호벽: 안쪽 면은 12m마다 광고판, 윗면·아래는 콘크리트.
 * track을 주면 메뉴 배경 구간의 판에는 자사 상표를 걸지 않는다(메뉴 로고 바로 뒤에서 같은 로고가 또 읽히지 않게).
 */
export function createWallMaterial(track?: WallTrack): MeshStandardMaterial {
  const m = new MeshStandardMaterial({ color: 0xc8cacc, roughness: 0.9 });
  const photo = typeof document !== 'undefined';
  return patchMaterial(m, {
    key: 'apex-wall',
    uniforms: {
      uBanner: { value: makeBannerAtlas() },
      uConcrete: { value: photo ? photoTexture('concrete', 'color') : null },
      uConcreteOn: { value: photo ? 1 : 0 },
      uStartS: { value: track?.startS ?? 0 },
      uTrackLen: { value: track?.length ?? 0 },
    },
    // aBoard: 1 = 광고판, 0 = 맨 콘크리트(해안 쪽 낮은 방호벽, roadMesh.buildWallGeometry).
    vertexHeader: 'attribute float aBoard;\nvarying vec2 vWallUv;\nvarying float vBoard;',
    vertexAfter: [['#include <begin_vertex>', 'vWallUv = uv; vBoard = aBoard;']],
    fragmentHeader: WET_GLSL + 'uniform sampler2D uBanner;\nuniform sampler2D uConcrete;\nuniform float uConcreteOn;\nuniform float uStartS;\nuniform float uTrackLen;\nvarying vec2 vWallUv;\nvarying float vBoard;',
    fragmentAfter: [
      [
        '#include <color_fragment>',
        /* glsl */ `
float wb = floor(vWallUv.x);
float wu = fract(vWallUv.x);
float wh = fract(sin(wb * 12.9898 + 4.1) * 43758.5453);
float wt = floor(wh * 8.0);
// 메뉴 배경 구간(출발선 기준 ${MENU_BACKDROP.from}~${MENU_BACKDROP.to}m)의 판은 자사 칸 대신 판마다 돌아가며 다른 후원사
// (venueLayout.wallBoardFromStart·inMenuBackdrop·wallBackdropCell과 같은 식).
if (uTrackLen > 0.0 && abs(wt - ${HOUSE_SPONSOR.toFixed(1)}) < 0.5) {
  float wd = abs(wb + 0.5) * ${WALL_BOARD.pitch.toFixed(1)} - uStartS + uTrackLen * 0.5;
  wd = wd - uTrackLen * floor(wd / uTrackLen) - uTrackLen * 0.5;
  float wk = mod(abs(wb), ${BACKDROP_CELLS.length.toFixed(1)});
  if (wd > ${MENU_BACKDROP.from.toFixed(1)} && wd < ${MENU_BACKDROP.to.toFixed(1)}) wt = ${BACKDROP_CELL_GLSL};
}
vec2 wo = vec2(mod(wt, 2.0) * 0.5, 0.75 - floor(wt / 2.0) * 0.25);
float wIn = step(0.12, vWallUv.y) * step(vWallUv.y, 0.9) * step(0.015, wu) * step(wu, 0.985) * step(0.5, vBoard);
// 자사 판(0번 칸): 한 장을 ${HOUSE_WALL.tiles}구획으로 나눠 구획 가운데에 상표를 제 비율로 놓는다(남는 자리는 칸 가장자리의 먹색, signage.tileU와 같은 식).
float wHouse = step(wt, 0.5);
float wcu = mix(wu, clamp((fract(wu * ${HOUSE_WALL.tiles.toFixed(1)}) - 0.5) * ${HOUSE_WALL_ZOOM.toFixed(4)} + 0.5, ${HOUSE_WALL.inset.toFixed(3)}, ${(1 - HOUSE_WALL.inset).toFixed(3)}), wHouse);
// 아틀라스 칸 경계에서 밉맵이 튀지 않게 연속 좌표의 미분으로 샘플링한다(자사 판은 확대한 만큼 미분도 키운다).
vec2 wBase = vec2(vWallUv.x * 0.5, vWallUv.y / 0.78 * 0.25);
vec2 wGrad = vec2(mix(1.0, ${(HOUSE_WALL.tiles * HOUSE_WALL_ZOOM).toFixed(4)}, wHouse), 1.0);
vec3 wBanner = textureGrad(uBanner, wo + vec2(wcu * 0.5, (vWallUv.y - 0.12) / 0.78 * 0.25), dFdx(wBase) * wGrad, dFdy(wBase) * wGrad).rgb;
// 실사 콘크리트(벽 길이 12m = u 1, 텍스처 한 장 ≈ 2m)
vec3 wConcrete = uConcreteOn > 0.5 ? texture2D(uConcrete, vec2(vWallUv.x * 6.0, vWallUv.y * 0.48)).rgb * 1.25 : vec3(1.0);
diffuseColor.rgb = mix(diffuseColor.rgb * wConcrete * (0.92 + 0.08 * step(0.5, fract(vWallUv.x * 4.0))), wBanner, wIn);
// 젖은 벽: 위에서 흘러내린 물 자국(가는 세로 줄)이 더 어둡고 번들거린다. 광고판(비닐)은 물막이 고르게 덮여 더 매끈.
float wRun = rNoise(vec2(vWallUv.x * 150.0, vWallUv.y * 1.6 + vWallUv.x * 3.0));
float wWet = uWetness * (0.65 + 0.35 * wRun);
diffuseColor.rgb *= 1.0 - 0.32 * wWet * (1.0 - 0.5 * wIn);
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.88, 0.9, 0.94), uSnow * step(vWallUv.y, -0.5));
`,
      ],
      ['#include <roughnessmap_fragment>', 'roughnessFactor = mix(roughnessFactor, mix(0.42, 0.18, wIn), wWet);'],
    ],
  });
}

let fenceTexture: Texture | undefined;

/**
 * 해안 쪽 유리 난간 판: 살짝 푸르스름한 투명 유리. 정면으로는 뒤(바다)가 그대로 비치고, 비스듬히 볼수록(프레넬) 하늘을 더 비춘다.
 * 깊이는 쓰지 않는다(뒤 물체 앞뒤가 뒤집히지 않게). N8AO가 투명 물체를 한 번 더 그리지 않게 메시에 treatAsOpaque를 단다(trackScene).
 */
export function createGlassMaterial(): MeshStandardMaterial {
  const m = new MeshStandardMaterial({
    color: 0xc4e6e8,
    transparent: true,
    opacity: 0.14,
    roughness: 0.04,
    metalness: 0,
    envMapIntensity: 1.6,
    side: DoubleSide,
    depthWrite: false,
    // 색만 섞고 장면 알파는 그대로 둔다: 뒤 수면·젖은 노면이 알파에 적은 반사 표시(ssrState)를 유리가 바꾸면
    // 반사 패스가 그 픽셀을 노면으로 잘못 알거나 번짐 세기를 틀리게 읽는다.
    blending: CustomBlending,
    blendSrc: SrcAlphaFactor,
    blendDst: OneMinusSrcAlphaFactor,
    blendSrcAlpha: ZeroFactor,
    blendDstAlpha: OneFactor,
  });
  return patchMaterial(m, {
    key: 'apex-glass',
    fragmentAfter: [
      [
        '#include <lights_fragment_end>',
        /* glsl */ `
float gFres = pow(1.0 - clamp(abs(dot(geometryNormal, geometryViewDir)), 0.0, 1.0), 4.0);
diffuseColor.a = mix(diffuseColor.a, 0.72, gFres);
`,
      ],
    ],
  });
}

/** 유리 난간 틀(바닥 받침·기둥·손잡이 레일): 무광 스테인리스. 가늘어서 양면으로 그린다. */
export function createRailMaterial(): MeshStandardMaterial {
  return new MeshStandardMaterial({ color: 0xb8bdc3, metalness: 0.85, roughness: 0.34, side: DoubleSide });
}

/** 철망 펜스 텍스처(4m 폭: 마름모 철망 + 기둥 + 위 가로대). */
export function makeFenceTexture(): Texture {
  if (fenceTexture) return fenceTexture;
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, c.width, c.height);
  ctx.strokeStyle = 'rgba(210,214,220,0.95)';
  ctx.lineWidth = 2;
  const step = 16;
  for (let k = -c.height; k < c.width + c.height; k += step) {
    ctx.beginPath();
    ctx.moveTo(k, 0);
    ctx.lineTo(k + c.height, c.height);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(k, c.height);
    ctx.lineTo(k + c.height, 0);
    ctx.stroke();
  }
  ctx.fillStyle = 'rgba(70,74,80,1)';
  ctx.fillRect(0, 0, 10, c.height);
  ctx.fillRect(0, 0, c.width, 8);
  ctx.fillRect(0, c.height - 6, c.width, 6);
  const t = new CanvasTexture(c);
  t.wrapS = RepeatWrapping;
  t.colorSpace = SRGBColorSpace;
  t.anisotropy = 8;
  fenceTexture = t;
  return t;
}

export function createFenceMaterial(): MeshStandardMaterial {
  return new MeshStandardMaterial({
    map: makeFenceTexture(),
    alphaTest: 0.35,
    alphaToCoverage: true,
    side: DoubleSide,
    roughness: 0.45,
    metalness: 0.6,
    color: 0xc8ccd2,
  });
}

