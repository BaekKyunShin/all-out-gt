import { MeshStandardMaterial, NoColorSpace, RepeatWrapping, type Texture } from 'three';
import { patchMaterial } from '../../../core/materialPatch';
import { sceneTexture } from '../../../core/pendingLoads';
import { STYLES, type SignKind } from './geometry';

/** 도로 표지용 반사지(ambientCG Sign027, CC0). scripts/assets/signs.mjs가 만든다. */
export interface SignTextures {
  /** R·G = 벌집 무늬의 노멀 x·y, B = 거칠기. */
  sheet: Texture;
  /** 얼룩(회색조). */
  grime: Texture;
}

export function loadSignTextures(): SignTextures {
  const load = (name: string): Texture => {
    const t = sceneTexture(`${import.meta.env.BASE_URL}assets/signs/${name}.jpg`);
    t.wrapS = t.wrapT = RepeatWrapping;
    t.colorSpace = NoColorSpace;
    t.anisotropy = 8;
    return t;
  };
  return { sheet: load('sheet'), grime: load('grime') };
}

const HEADER = /* glsl */ `
varying vec4 vSign;
uniform sampler2D uSheet;
uniform sampler2D uGrime;
float signGlass;
float signRough;
vec3 signGlow;
// 전조등이 켜지는 어둠(노을부터 1). uStreetLights를 그대로 곱하지 않는다: 산골의 흐린 밤은 등을 절반만 켜 둬서 절반만 듣는다.
float signNight() { return smoothstep(0.3, 0.5, uStreetLights); }
// 갈매기 하나까지의 거리(m, 안쪽 음수): 꼭짓점이 tip에 있고 +x를 가리킨다. w = 가로로 잰 굵기.
float chevron(vec2 p, float tip, float w, float slope, float halfH) {
  float y = abs(p.y);
  float x = p.x + y * slope;
  float k = inversesqrt(1.0 + slope * slope);
  return max(max((x - tip) * k, (tip - w - x) * k), y - halfH);
}
float cover(float d, float soft) { return 1.0 - smoothstep(-soft, soft, d); }
`;

const f = (v: number): string => v.toFixed(3);

/** 반사지에 인쇄한 판: vec3 ink(칠한 색)와 float glass(전조등을 되돌리는 정도)를 정한다. */
const PRINT: Record<Exclude<SignKind, 'led'>, string> = {
  swiss: /* glsl */ `
  float arrow = cover(chevron(q, 0.72, 0.84, 0.62, 1.16), soft);
  vec2 rim = vec2(${f(STYLES.swiss.size[0] / 2)}, ${f(STYLES.swiss.size[1] / 2)}) - abs(q);
  float line = cover(abs(min(rim.x, rim.y) - 0.055) - 0.016, soft);
  float on = max(arrow, line);
  vec3 ink = mix(vec3(0.012, 0.012, 0.014), vec3(0.84, 0.85, 0.84), on);
  float glass = on;`,
  us: /* glsl */ `
  float arrow = cover(chevron(q, 0.78, 0.8, 0.62, 1.13), soft);
  vec3 ink = mix(vec3(0.93, 0.66, 0.0), vec3(0.012), arrow);
  float glass = 1.0 - arrow;`,
  panel: /* glsl */ `
  float arrow = cover(chevron(q, 1.55, 1.75, 1.15, 2.0), soft);
  vec3 ink = mix(vec3(0.58, 0.012, 0.018), vec3(0.84, 0.85, 0.84), arrow);
  float glass = 0.35 + 0.65 * arrow;`,
};

/** 판 안의 자리: 화살표가 늘 +x를 가리키게 뒤집는다. 띠는 한 칸의 가운데에서 잰다. */
const LOCAL: Record<Exclude<SignKind, 'led'>, string> = {
  swiss: 'vec2 q = vec2(vSign.x * vSign.z, vSign.y);',
  us: 'vec2 q = vec2(vSign.x * vSign.z, vSign.y);',
  panel: `float cell = floor(vSign.x / ${f(STYLES.panel.size[0])});\n  vec2 q = vec2(vSign.x - (cell + 0.5) * ${f(STYLES.panel.size[0])}, vSign.y);`,
};

/** 띠 한 칸과 다음 칸 사이의 틈. */
const SEAM = /* glsl */ `
  float seam = 1.0 - smoothstep(0.006, 0.006 + soft, ${f(STYLES.panel.size[0] / 2)} - abs(q.x));
  ink *= 1.0 - 0.7 * seam;`;

const sheetColor = (kind: Exclude<SignKind, 'led'>): string => /* glsl */ `
{
  float soft = max(max(fwidth(vSign.x), fwidth(vSign.y)) * 0.7, 0.0008);
  ${LOCAL[kind]}
  ${PRINT[kind]}
  ${kind === 'panel' ? SEAM : ''}
  // 판마다 다른 자리의 얼룩: 색은 거의 그대로 두고 광만 조금 거둔다(짙은 바탕에서는 얼룩이 구름처럼 떠 보인다).
  float grime = texture2D(uGrime, vSign.xy / 2.7 + vSign.w * vec2(7.3, 3.1)).r;
  float dirt = 1.0 - smoothstep(0.15, 0.85, grime);
  ink = mix(ink, vec3(0.16, 0.145, 0.125), dirt * 0.05);
  vec3 sheet = texture2D(uSheet, vSign.xy / 0.3).rgb;
  ink *= 1.0 - 0.12 * sheet.b;
  diffuseColor.rgb = ink;
  signRough = mix(clamp(sheet.b * 1.1 + 0.08, 0.05, 1.0), 0.6, dirt * 0.3) * (1.0 - 0.4 * uWetness);
  signGlass = glass * (1.0 - 0.75 * dirt);
  // 형광 안료: 낮빛에서 제 색보다 조금 밝다.
  signGlow = ink * ${kind === 'us' ? '0.12' : '0.03'} * (1.0 - uStreetLights);
}`;

/** 반사지의 벌집 요철. 멀면 밉맵이 평평하게 지운다. */
const SHEET_NORMAL = /* glsl */ `
{
  vec2 bump = texture2D(uSheet, vSign.xy / 0.3).rg * 2.0 - 1.0;
  vec3 up = normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz);
  vec3 side = normalize(cross(up, normal));
  normal = normalize(normal + (side * bump.x + up * bump.y) * 1.6);
}`;

/** 밤: 전조등이 닿는 만큼(앞쪽 · 거리) 카메라로 되돌아온다. 가드레일 반사 표지와 같은 식. */
const RETRO = /* glsl */ `
{
  vec3 eye = normalize(vViewPosition);
  float beam = smoothstep(0.8, 0.98, eye.z) * exp(-length(vViewPosition) / 130.0) * smoothstep(0.1, 0.5, dot(normal, eye));
  totalEmissiveRadiance += diffuseColor.rgb * signGlass * beam * uStreetLights * 0.5 + signGlow;
}`;

/** 밤의 전조등은 먼 노면에 맞춘 세기라 반들반들한 판이 거울처럼 되비치면 검은 바탕까지 하얗게 날아간다 → 밤에는 반사광을 거둔다. */
const NO_GLARE = /* glsl */ `
{
  float gloss = 1.0 - signNight();
  material.specularColor *= gloss;
  material.specularColorBlended *= gloss;
  material.specularF90 *= gloss;
}`;

/** 밤에 판이 내는 빛의 상한(흰 종이로 본 밝기). 노출을 가장 크게 올리는 산골의 비 오는 밤에도 번지지 않을 만큼. */
const NIGHT_LIGHT = 0.7;

/**
 * 전조등 · 투광등은 비스듬히 받는 노면에 맞춘 세기라, 차를 마주 본 판은 수십 배를 받아 검은 화살표까지 하얗게 탄다
 * → 셀수록 눌러 상한을 넘지 않게 한다. 인쇄한 색으로 나눠 셈하므로 화살표의 대비는 그대로다. 전광판은 제 불빛은 두고 받은 빛만 누른다.
 */
const nightKnee = (led: boolean): string => /* glsl */ `
{
  vec3 got = (reflectedLight.directDiffuse${led ? '' : ' + totalEmissiveRadiance'}) / max(material.diffuseColor, vec3(1e-4));
  float dim = 1.0 / (1.0 + max(got.r, max(got.g, got.b)) * signNight() / ${f(NIGHT_LIGHT)});
  reflectedLight.directDiffuse *= dim;
  ${led ? '' : 'totalEmissiveRadiance *= dim;'}
}`;

const PITCH = 0.04;

/** 전광판: 4cm 간격의 알. 멀어서 알이 보이지 않으면 같은 밝기의 면이 된다. */
const LED_COLOR = /* glsl */ `
{
  vec2 p = vSign.xy;
  float px = max(max(fwidth(p.x), fwidth(p.y)), 1e-4);
  float near = 1.0 - smoothstep(0.3, 0.8, px / ${f(PITCH)});
  vec2 cell = (floor(p / ${f(PITCH)}) + 0.5) * ${f(PITCH)};
  vec2 q = near > 0.0 ? cell : p;
  float soft = max(px * 0.7, ${f(PITCH * 0.35)});
  float x = mod(q.x - uTime * 2.4, 2.88) - 1.44;
  float lead = cover(chevron(vec2(x, q.y), 1.1, 0.86, 0.66, 0.82), soft);
  float trail = cover(chevron(vec2(x, q.y), 0.0, 0.24, 0.66, 0.82), soft);
  float lit = lead + trail * 0.3;
  float dots = cover(length((p - cell) / ${f(PITCH)}) - 0.4, max(px / ${f(PITCH)} * 0.7, 0.06)) / 0.5;
  lit *= mix(1.0, dots, near);
  float seam = 1.0 - smoothstep(0.004, 0.004 + px, abs(mod(p.x + 0.48, 0.96) - 0.48));
  lit *= 1.0 - seam * near;
  diffuseColor.rgb = vec3(0.012 + 0.01 * dots * near) * (1.0 - 0.6 * seam);
  signRough = 0.42 - 0.2 * uWetness;
  signGlass = 0.0;
  signGlow = vec3(1.0, 0.36, 0.015) * lit * mix(4.6, 1.5, uStreetLights);
}`;

const LED_GLOW = 'totalEmissiveRadiance += signGlow;';

/** 글자면 재질. */
export function signFaceMaterial(kind: SignKind, tex: SignTextures): MeshStandardMaterial {
  const led = kind === 'led';
  return patchMaterial(new MeshStandardMaterial({ color: 0xffffff, metalness: 0, roughness: 0.4 }), {
    key: `corner-sign-${kind}`,
    uniforms: { uSheet: { value: tex.sheet }, uGrime: { value: tex.grime } },
    vertexHeader: 'attribute vec4 aSign;\nvarying vec4 vSign;',
    vertexAfter: [['#include <begin_vertex>', 'vSign = aSign;']],
    fragmentHeader: HEADER,
    fragmentAfter: [
      ['#include <color_fragment>', led ? LED_COLOR : sheetColor(kind)],
      ['#include <roughnessmap_fragment>', 'roughnessFactor = signRough;'],
      ...(led ? [] : ([['#include <normal_fragment_maps>', SHEET_NORMAL]] as [string, string][])),
      ['#include <emissivemap_fragment>', led ? LED_GLOW : RETRO],
      ['#include <lights_physical_fragment>', NO_GLARE],
      ['#include <lights_fragment_end>', nightKnee(led)],
    ],
  });
}

/** 테 · 뒷면 · 기둥: 세운 것은 아연 도금, 띠의 틀은 어두운 알루미늄. 눈이 오면 윗면에 쌓인다. */
export function signMetalMaterial(kind: SignKind): MeshStandardMaterial {
  const standing = STYLES[kind].posts.length > 0;
  return patchMaterial(new MeshStandardMaterial({ color: standing ? 0x9ea3a5 : 0x23262b, metalness: standing ? 0.75 : 0.6, roughness: standing ? 0.48 : 0.42 }), {
    key: `corner-sign-metal-${standing ? 'post' : 'case'}`,
    fragmentAfter: [
      ['#include <normal_fragment_maps>', `
{
  float top = smoothstep(0.5, 0.9, dot(normal, (viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz)) * uSnow;
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.86, 0.89, 0.93), top);
  metalnessFactor *= 1.0 - top;
  roughnessFactor = mix(roughnessFactor, 0.9, top);
}`],
    ],
  });
}
