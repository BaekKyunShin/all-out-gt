import { CanvasTexture, Color, DataTexture, LinearFilter, MeshPhysicalMaterial, SRGBColorSpace, Vector2, Vector4, type Texture } from 'three';
import { patchMaterial } from '../core/materialPatch';
import { softenHeadlight } from '../core/nearLight';
import { STAMP_KINDS, type BodySpec } from './bodySpec';
import { packStamp } from './stamps';
import type { BodySampler } from './bodyGeometry';

export const MAX_STAMPS = 24;

const VERTEX_HEADER = /* glsl */ `
attribute vec3 aSurf;
varying vec3 vSurf;
varying vec3 vPosM;
varying vec3 vNrmM;
`;

const FRAGMENT_HEADER = /* glsl */ `
#define MAX_STAMPS ${MAX_STAMPS}
varying vec3 vSurf;
varying vec3 vPosM;
varying vec3 vNrmM;
uniform vec4 uGlassZ;
uniform vec4 uGlass2;
uniform vec3 uAccent;
uniform vec2 uCarbon;
uniform vec4 uStampA[MAX_STAMPS];
uniform vec4 uStampB[MAX_STAMPS];
uniform vec4 uStampC[MAX_STAMPS];
uniform vec4 uStampD[MAX_STAMPS];
uniform float uStampCount;
uniform sampler2D uLetterTex;
uniform vec4 uLetterRect;
uniform vec4 uLights;
uniform float uEnvBoost;

float apexIn(float d) {
  float w = max(fwidth(d), 1e-4);
  return smoothstep(-w, w, d);
}
float sdRoundBox(vec2 p, vec2 b, float r) {
  vec2 q = abs(p) - b + r;
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
}
float carbonWeave(vec2 p) {
  vec2 g = p * 95.0;
  vec2 c = floor(g);
  vec2 f = fract(g);
  float along = mod(c.x + c.y, 2.0) > 0.5 ? f.x : f.y;
  return 0.55 + 0.45 * sin(along * 3.14159);
}
`;

const REGIONS = /* glsl */ `
vec3 apexPaint = diffuseColor.rgb;
float zS = vSurf.x;
float vS = vSurf.y;
float sc = max(vSurf.z, 1e-4);
vec3 pM = vec3(abs(vPosM.x), vPosM.y, vPosM.z);
vec3 nM = normalize(vNrmM);
float nSide = nM.x * sign(vPosM.x + 1e-6);

// 옆 창: 벨트(v=4) ~ 루프 레일(v=5), 카울 ~ 뒤 창끝(위로 갈수록 뒤가 둥글게 올라감)
float tv = clamp(vS - 4.0, 0.0, 1.0);
float zC = mix(uGlassZ.w, uGlassZ.z, sqrt(tv));
float dSide = min(min((vS - 4.0) * sc, (5.0 - vS) * sc), min(zS - zC, uGlassZ.x - zS));
float bOut = abs(zS - uGlass2.x) - uGlass2.y;
float glassW = apexIn(dSide - 0.014) * apexIn(bOut);
float frameW = apexIn(dSide + 0.012);
// 앞유리: 지붕 띠(v>5) 중 A필러 안쪽, 지붕 앞 ~ 카울
float dWs = min((vS - 5.0) * sc - uGlass2.w, min(uGlassZ.x - zS, zS - uGlassZ.y));
glassW = max(glassW, apexIn(dWs - 0.012));
frameW = max(frameW, apexIn(dWs + 0.022));
// 뒷유리
if (uGlass2.z > -90.0) {
  float dRg = min((vS - 5.0) * sc - uGlass2.w * 1.3, min(zS - uGlass2.z, uGlassZ.z - zS));
  glassW = max(glassW, apexIn(dRg - 0.012));
  frameW = max(frameW, apexIn(dRg + 0.02));
}
// 지붕·후드 카본
float roofW = apexIn((vS - 5.0) * sc - 0.015) * apexIn(uGlassZ.y - zS) * apexIn(zS - uGlassZ.z);
float hoodW = apexIn((vS - 5.0) * sc - 0.01) * apexIn(zS - uGlassZ.x - 0.03);
float carbonW = max(roofW * uCarbon.x, hoodW * uCarbon.y) * (1.0 - glassW);

float openingW = 0.0, louverW = 0.0, headW = 0.0, tailW = 0.0, accentW = 0.0, chromeW = 0.0, trimW = 0.0, seamW = 0.0, amberW = 0.0;
vec2 openUV = vec2(0.0), louverUV = vec2(0.0), headUV = vec2(0.0), tailUV = vec2(0.0);
float headStyle = 0.0;
for (int i = 0; i < MAX_STAMPS; i++) {
  if (float(i) >= uStampCount) break;
  vec4 A = uStampA[i];
  vec4 B = uStampB[i];
  vec4 C = uStampC[i];
  vec2 tl = uStampD[i].xy;
  int axis = int(A.y + 0.5);
  vec2 q = pM.xy;
  float depth = -pM.z;
  float facing = -nM.z;
  if (axis == 0) { q = pM.zy; depth = pM.x; facing = nSide; }
  else if (axis == 1) { q = pM.xz; depth = pM.y; facing = nM.y; }
  else if (axis == 2) {
    // 앞 무늬: 위로 tilt만큼 기울인 방향(0, sin, cos)으로 투영
    q = vec2(pM.x, pM.y * tl.x - pM.z * tl.y);
    depth = pM.y * tl.y + pM.z * tl.x;
    facing = nM.y * tl.y + nM.z * tl.x;
  }
  vec2 d = q - A.zw;
  float cr = cos(B.w);
  float sr = sin(B.w);
  d = vec2(cr * d.x + sr * d.y, -sr * d.x + cr * d.y);
  float sd = sdRoundBox(d, B.xy, B.z);
  float gate = step(C.x, depth) * step(depth, C.y) * smoothstep(C.z, C.z + 0.12, facing);
  float m = apexIn(-sd) * gate;
  float w = max(fwidth(sd), 1e-4);
  int kind = int(A.x + 0.5);
  if (kind == ${STAMP_KINDS.opening}) { if (m > openingW) openUV = d; openingW = max(openingW, m); }
  else if (kind == ${STAMP_KINDS.louver}) { if (m > louverW) louverUV = d; louverW = max(louverW, m); }
  else if (kind == ${STAMP_KINDS.headlight}) { if (m > headW) { headUV = d / B.xy; headStyle = C.w; } headW = max(headW, m); }
  else if (kind == ${STAMP_KINDS.taillight}) { if (m > tailW) tailUV = d / B.xy; tailW = max(tailW, m); }
  else if (kind == ${STAMP_KINDS.carbon}) carbonW = max(carbonW, m);
  else if (kind == ${STAMP_KINDS.accent}) accentW = max(accentW, m);
  else if (kind == ${STAMP_KINDS.chrome}) chromeW = max(chromeW, m);
  else if (kind == ${STAMP_KINDS.trim}) trimW = max(trimW, m);
  else if (kind == ${STAMP_KINDS.seam}) seamW = max(seamW, (1.0 - smoothstep(0.0011, 0.0011 + w * 1.5, abs(sd))) * gate);
  else if (kind == ${STAMP_KINDS.amber}) amberW = max(amberW, m);
}

// 뒷면 레터링(실제 x 기준: 뒤에서 볼 때 왼→오른 = +x → −x)
float letterW = 0.0;
if (uLetterRect.z > 0.0) {
  vec2 luv = vec2(0.5 - vPosM.x / (2.0 * uLetterRect.z), (vPosM.y - uLetterRect.y) / (2.0 * uLetterRect.w) + 0.5);
  float inRect = step(0.0, luv.x) * step(luv.x, 1.0) * step(0.0, luv.y) * step(luv.y, 1.0) * smoothstep(0.1, 0.3, -nM.z);
  letterW = texture2D(uLetterTex, luv).a * inRect;
}

vec3 col = apexPaint;
col = mix(col, uAccent, accentW);
vec3 carbonCol = vec3(0.022) * carbonWeave(pM.xz + vec2(pM.y * 0.7));
col = mix(col, carbonCol, carbonW);
col *= 1.0 - seamW * 0.8;
col = mix(col, vec3(0.006), max(frameW, trimW));
col = mix(col, vec3(0.004, 0.006, 0.008), glassW);
// 메시 그릴: 마름모 망
vec2 mg = vec2(openUV.x + openUV.y, openUV.x - openUV.y) * 48.0;
vec2 mf = abs(fract(mg) - 0.5);
float wire = smoothstep(0.32, 0.4, max(mf.x, mf.y));
col = mix(col, mix(vec3(0.0025), vec3(0.03), wire), openingW);
float slat = fract(louverUV.y * 26.0);
col = mix(col, mix(vec3(0.004), vec3(0.035), smoothstep(0.55, 0.95, slat)), louverW);
// 램프: 은색 반사경 + 검은 테두리
float hr = length(headUV);
float lampRim = smoothstep(0.8, 0.86, hr);
col = mix(col, mix(vec3(0.34, 0.35, 0.37), vec3(0.012), lampRim), headW);
col = mix(col, vec3(0.14, 0.004, 0.006), tailW);
col = mix(col, vec3(0.35, 0.13, 0.01), amberW);
col = mix(col, vec3(0.75), max(chromeW, letterW));
diffuseColor.rgb = col;

float darkW = max(max(frameW, trimW), max(openingW, louverW));
`;

const ROUGHNESS = /* glsl */ `
roughnessFactor = mix(roughnessFactor, 0.32, carbonW);
roughnessFactor = mix(roughnessFactor, 0.28, max(frameW, trimW));
roughnessFactor = mix(roughnessFactor, 0.55, max(openingW, louverW));
roughnessFactor = mix(roughnessFactor, 0.05, max(glassW, max(headW, tailW)));
roughnessFactor = mix(roughnessFactor, 0.12, max(chromeW, letterW));
roughnessFactor = mix(roughnessFactor, 0.6, seamW);
roughnessFactor = mix(roughnessFactor, 0.2, headW * (1.0 - lampRim));
`;

const METALNESS = /* glsl */ `
metalnessFactor = mix(metalnessFactor, 0.0, max(max(darkW, carbonW), max(glassW, tailW)));
metalnessFactor = mix(metalnessFactor, 0.9, headW);
metalnessFactor = mix(metalnessFactor, 1.0, max(chromeW, letterW));
`;

const EMISSIVE = /* glsl */ `
{
  float head = uLights.x;
  float drl = uLights.w;
  float lit = 0.0;
  if (headStyle > 0.5 && headStyle < 1.5) {
    // 911식 4점 DRL: 대각선 네 곳의 짧은 막대
    vec2 r = vec2(headUV.x + headUV.y, headUV.x - headUV.y) * 0.7071;
    float barA = (1.0 - smoothstep(0.06, 0.1, abs(r.y))) * smoothstep(0.42, 0.48, abs(r.x)) * (1.0 - smoothstep(0.74, 0.8, abs(r.x)));
    float barB = (1.0 - smoothstep(0.06, 0.1, abs(r.x))) * smoothstep(0.42, 0.48, abs(r.y)) * (1.0 - smoothstep(0.74, 0.8, abs(r.y)));
    lit = max(barA, barB);
  } else {
    lit = smoothstep(0.55, 0.75, length(headUV)) * (1.0 - smoothstep(0.8, 0.9, length(headUV)));
  }
  float beam = 1.0 - smoothstep(0.18, 0.3, length(headUV));
  totalEmissiveRadiance += vec3(0.92, 0.96, 1.0) * headW * (lit * (drl * 6.0 + head * 10.0) + beam * head * 26.0);
  float tailCore = 1.0 - smoothstep(0.35, 0.9, abs(tailUV.y));
  totalEmissiveRadiance += vec3(1.0, 0.02, 0.025) * tailW * tailCore * (2.2 + uLights.y * 14.0 + head * 2.0);
  totalEmissiveRadiance += vec3(1.0, 0.35, 0.02) * amberW * 0.4;
}
`;

/** 페인트 반사 강조: 주변(하늘·건물) 반사를 키워 광택을 살린다. 확산광에는 영향 없음. */
const ENV_BOOST = /* glsl */ `
#if defined( USE_ENVMAP ) && defined( RE_IndirectSpecular )
  radiance *= uEnvBoost;
  #ifdef USE_CLEARCOAT
    clearcoatRadiance *= uEnvBoost;
  #endif
#endif
`;

const CLEARCOAT = /* glsl */ `
#ifdef USE_CLEARCOAT
  material.clearcoat *= 1.0 - max(max(openingW, louverW), max(frameW, trimW) * 0.6);
  material.clearcoatRoughness = mix(material.clearcoatRoughness, 0.0, glassW);
#endif
material.specularColor = mix(material.specularColor, vec3(0.1), max(glassW, max(headW, tailW)));
`;

export interface BodyLights {
  headlights: number;
  brake: number;
  reverse: number;
  drl: number;
}

/** 뒷면 레터링 텍스처(알파 마스크). 넓은 자간의 굵은 대문자. */
function makeLetterTexture(text: string, tracking: number): Texture {
  if (typeof document === 'undefined') return new DataTexture(new Uint8Array([0, 0, 0, 0]), 1, 1);
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 96;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#fff';
  ctx.font = `700 76px "Saira Variable", "Helvetica Neue", Arial, sans-serif`;
  ctx.textBaseline = 'middle';
  const chars = [...text];
  const widths = chars.map((c) => ctx.measureText(c).width);
  const gap = 76 * tracking;
  const total = widths.reduce((a, b) => a + b, 0) + gap * (chars.length - 1);
  const scale = Math.min(1, (canvas.width - 8) / total);
  ctx.setTransform(scale, 0, 0, 1, (canvas.width - total * scale) / 2, 0);
  let x = 0;
  chars.forEach((c, i) => {
    ctx.fillText(c, x, canvas.height / 2 + 4);
    x += widths[i]! + gap;
  });
  const tex = new CanvasTexture(canvas);
  tex.colorSpace = SRGBColorSpace;
  tex.minFilter = LinearFilter;
  tex.anisotropy = 4;
  return tex;
}

/** 차체 재질: 클리어코트 페인트 + 셰이더 마스크(유리·창틀·라이트·통풍구·카본·패널선·레터링). */
export function createBodyMaterial(spec: BodySpec, s: BodySampler): MeshPhysicalMaterial & { setLights(l: BodyLights): void } {
  const lv = spec.livery;
  const metallic = lv.metallic;
  const material = new MeshPhysicalMaterial({
    color: new Color(lv.paint),
    metalness: 0.15 + metallic * 0.6,
    roughness: 0.3 + metallic * 0.08,
    clearcoat: 1,
    clearcoatRoughness: 0.035,
    envMapIntensity: 1,
  });
  const g = spec.glass;
  const stampA: Vector4[] = [];
  const stampB: Vector4[] = [];
  const stampC: Vector4[] = [];
  const stampD: Vector4[] = [];
  for (let i = 0; i < MAX_STAMPS; i++) {
    const st = spec.stamps[i];
    const p = st ? packStamp(st) : { a: new Vector4(), b: new Vector4(), c: new Vector4(), d: new Vector4(1, 0, 0, 0) };
    stampA.push(p.a);
    stampB.push(p.b);
    stampC.push(p.c);
    stampD.push(p.d);
  }
  const letters = spec.letters;
  const uniforms = {
    uGlassZ: { value: new Vector4(s.zAt(g.cowl), s.zAt(g.roofFront), s.zAt(g.roofRear), s.zAt(g.quarter)) },
    uGlass2: {
      value: new Vector4(
        g.bPillar !== undefined ? s.zAt(g.bPillar) : -99,
        0.028,
        g.rearGlassBottom !== undefined ? s.zAt(g.rearGlassBottom) : -99,
        g.pillar ?? 0.07,
      ),
    },
    uAccent: { value: new Color(lv.accent ?? lv.paint) },
    uCarbon: { value: new Vector2(lv.carbonRoof ? 1 : 0, lv.carbonHood ? 1 : 0) },
    uStampA: { value: stampA },
    uStampB: { value: stampB },
    uStampC: { value: stampC },
    uStampD: { value: stampD },
    uStampCount: { value: Math.min(spec.stamps.length, MAX_STAMPS) },
    uLetterTex: { value: makeLetterTexture(letters?.text ?? '', letters?.tracking ?? 0.3) },
    uLetterRect: { value: new Vector4(0, letters?.y ?? 0, letters ? letters.width / 2 : 0, letters ? letters.height / 2 : 0) },
    uLights: { value: new Vector4(0, 0, 0, 1) },
    uEnvBoost: { value: 1.7 },
  };
  patchMaterial(softenHeadlight(material), {
    key: 'apex-car-body',
    uniforms,
    vertexHeader: VERTEX_HEADER,
    fragmentHeader: FRAGMENT_HEADER,
    vertexAfter: [['#include <begin_vertex>', 'vSurf = aSurf; vPosM = position; vNrmM = normal;']],
    fragmentAfter: [
      ['#include <color_fragment>', REGIONS],
      ['#include <roughnessmap_fragment>', ROUGHNESS],
      ['#include <metalnessmap_fragment>', METALNESS],
      ['#include <emissivemap_fragment>', EMISSIVE],
      ['#include <lights_physical_fragment>', CLEARCOAT],
      ['#include <lights_fragment_maps>', ENV_BOOST],
    ],
  });
  material.addEventListener('dispose', () => uniforms.uLetterTex.value.dispose());
  const lights = uniforms.uLights.value;
  return Object.assign(material, {
    setLights(l: BodyLights): void {
      lights.set(l.headlights, l.brake, l.reverse, l.drl);
    },
  });
}

