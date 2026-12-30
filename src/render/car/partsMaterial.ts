import { BufferGeometry, Color, DoubleSide, Float32BufferAttribute, MeshPhysicalMaterial, Vector2 } from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { patchMaterial } from '../core/materialPatch';
import { softenHeadlight } from '../core/nearLight';
import { LAMP_LIT, LAMP_LIT_GLSL } from './carMaterials';

/**
 * 정점 PBR 무늬: 0 없음, 1 카본 직조, 2 타이어(트레드 홈·옆면), 3 브레이크 디스크,
 * 4 빠르게 도는 휠의 흐린 원판(aPbr.z = 스포크가 덮는 비율), 5 휠 스포크 면(빨리 돌면 흐린 원판에 자리를 내줌),
 * 6 도장(색은 uPaint, 반사 강조), 7 램프 속(aPbr.z = 앞 +1 / 뒤 −1 / 뒤인데 미등이 아닌 곳 LAMP_OFF −2, 밝은 부분이 빛남), 8 그릴 망(촘촘한 구멍 무늬).
 */
export const PATTERN = { none: 0, carbon: 1, tire: 2, disc: 3, blurDisc: 4, spokes: 5, paint: 6, lamp: 7, grille: 8 } as const;

export interface PbrPaint {
  color: Color | number;
  roughness: number;
  metalness: number;
  clearcoat?: number;
  pattern?: number;
}

/** 지오메트리 전체에 같은 재질 값을 정점 속성으로 칠한다(여러 부품을 한 번에 그리려고). */
export function paint(geo: BufferGeometry, p: PbrPaint): BufferGeometry {
  const g = geo.index ? geo.toNonIndexed() : geo;
  g.deleteAttribute('uv');
  g.deleteAttribute('uv1');
  const n = g.getAttribute('position').count;
  const c = p.color instanceof Color ? p.color : new Color(p.color);
  const col = new Float32Array(n * 3);
  const pbr = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) {
    col[i * 3] = c.r;
    col[i * 3 + 1] = c.g;
    col[i * 3 + 2] = c.b;
    pbr[i * 4] = p.roughness;
    pbr[i * 4 + 1] = p.metalness;
    pbr[i * 4 + 2] = p.clearcoat ?? 0;
    pbr[i * 4 + 3] = p.pattern ?? 0;
  }
  g.setAttribute('color', new Float32BufferAttribute(col, 3));
  g.setAttribute('aPbr', new Float32BufferAttribute(pbr, 4));
  if (!g.getAttribute('normal')) g.computeVertexNormals();
  return g;
}

export function mergeParts(parts: BufferGeometry[]): BufferGeometry {
  const merged = mergeGeometries(parts, false);
  if (!merged) throw new Error('mergeParts: 속성이 맞지 않는 부품이 있다');
  merged.computeBoundingSphere();
  return merged;
}

/**
 * 정점에 적은 값은 삼각형 안쪽에서만 잰다(centroid). 화소보다 가는 삼각형은 화소 한가운데가 삼각형 밖에 놓여, 그냥 재면 색이 꼭짓점 값의 밖으로 튄다
 * → 반사가 수십 배가 되어 상대 차의 모서리가 한 프레임씩 하얗게 번쩍였다(2026-12-27, 모든 브라우저).
 * 맥의 파이어폭스는 centroid를 무시한다 → 색 · 금속성 · 코팅은 0~1에 묶는다(거칠기는 three가 묶는다).
 */
const VARYINGS = /* glsl */ `
centroid varying vec4 vPbr;
centroid varying vec3 vPartColor;
varying vec3 vPartPos;
`;

const VERTEX_HEADER = `
attribute vec4 aPbr;${VARYINGS}`;

const FRAGMENT_HEADER = /* glsl */ `${VARYINGS}
uniform float uSpinBlur;
uniform vec3 uPaint;
uniform float uLampHead;
uniform float uLampTail;
uniform vec2 uTailLit;
float partWeave(vec2 p) {
  vec2 g = p * 95.0;
  vec2 c = floor(g);
  vec2 f = fract(g);
  float along = mod(c.x + c.y, 2.0) > 0.5 ? f.x : f.y;
  return 0.55 + 0.45 * sin(along * 3.14159);
}
/** 그릴 망: 엇갈린 육각 구멍(약 9mm 간격). 칸이 픽셀보다 작으면 평균 밝기로 녹인다. */
float partGrille(vec3 p) {
  vec2 q = vec2(p.x + p.z, p.y) * 110.0;
  q.x += step(1.0, mod(floor(q.y), 2.0)) * 0.5;
  vec2 f = fract(q) - 0.5;
  float hole = 1.0 - smoothstep(0.26, 0.34, length(f * vec2(1.0, 1.25)));
  float px = length(fwidth(q));
  return mix(mix(1.0, 0.22, hole), 0.62, smoothstep(0.35, 0.9, px));
}
`;

const COLOR = /* glsl */ `
diffuseColor.rgb = diffuse * clamp(vPartColor, 0.0, 1.0);
float partPattern = floor(vPbr.w + 0.5);
if (partPattern == 1.0) {
  diffuseColor.rgb *= partWeave(vPartPos.xz + vPartPos.yy * 0.7);
} else if (partPattern == 2.0) {
  // 타이어(vPbr.z = 바깥 반지름): 트레드에 원주 홈, 옆면은 살짝 밝은 고무
  float r = length(vPartPos.yz);
  float tread = smoothstep(vPbr.z - 0.014, vPbr.z - 0.005, r);
  float groove = smoothstep(0.43, 0.47, abs(fract(vPartPos.x * 12.0 + 0.25) - 0.5));
  diffuseColor.rgb *= mix(1.25, 1.0 - 0.6 * groove, tread);
} else if (partPattern == 3.0) {
  // 디스크 슬롯은 빨리 돌면 번져 보이지 않는다.
  float r = length(vPartPos.yz);
  float slots = smoothstep(0.9, 0.97, fract(atan(vPartPos.y, vPartPos.z) * 3.82 + r * 25.0));
  diffuseColor.rgb *= 1.0 - 0.5 * slots * (1.0 - uSpinBlur);
} else if (partPattern == 4.0) {
  // 흐린 원판: 도는 스포크를 시간 평균한 모습. 그 반지름에서 스포크가 덮는 비율만큼만 가리고(알파→커버리지),
  // 나머지로는 멈춰 있는 디스크·캘리퍼가 비쳐 보인다. 원주 방향 잔결로 도는 느낌.
  if (uSpinBlur < 0.02) discard;
  float r = length(vPartPos.yz);
  diffuseColor.rgb *= 0.92 + 0.08 * sin(r * 240.0);
  diffuseColor.a = vPbr.z * uSpinBlur;
} else if (partPattern == 5.0) {
  // 스포크 면: 빨리 돌수록 사라지고 흐린 원판이 대신 보인다.
  if (uSpinBlur > 0.98) discard;
  diffuseColor.a = 1.0 - uSpinBlur;
} else if (partPattern == 6.0) {
  diffuseColor.rgb = uPaint;
} else if (partPattern == 8.0) {
  diffuseColor.rgb *= partGrille(vPartPos);
}
`;

/** 램프 속: 밝은 부분이 앞은 흰빛(전조등·주간등), 뒤는 붉은빛(미등·브레이크등). 표시 LAMP_OFF(−2, 뒤인데 미등이 아닌 곳)는 빛나지 않는다. */
const EMISSIVE = /* glsl */ `
if (partPattern == 7.0) {
  vec2 lampLit = vPbr.z < 0.0 ? uTailLit : ${LAMP_LIT_GLSL};
  float lampLum = dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114));
  float lampGlow = smoothstep(lampLit.x, lampLit.y, lampLum) * (1.0 - step(1.5, abs(vPbr.z)));
  totalEmissiveRadiance += lampGlow * (vPbr.z > 0.0 ? vec3(1.0, 0.95, 0.88) * uLampHead : vec3(1.0, 0.012, 0.008) * uLampTail);
}
`;

/** 도장 반사 강조(실사 모델 도장 재질과 같은 세기). */
const PAINT_BOOST = /* glsl */ `
#if defined( USE_ENVMAP ) && defined( RE_IndirectSpecular )
  if (partPattern == 6.0) {
    radiance *= 1.35;
    #ifdef USE_CLEARCOAT
      clearcoatRadiance *= 1.35;
    #endif
  }
#endif
`;

export interface PartsUniforms {
  /** 바퀴용: 스포크가 흐린 원판에 덮이는 정도(0~1). */
  spinBlur?: { value: number };
  /** 도장 무늬(6) 정점의 색. */
  paint?: { value: Color };
  lampHead?: { value: number };
  lampTail?: { value: number };
  tailLit?: { value: Vector2 };
}

/**
 * 바퀴·윙·미러·디퓨저 등 작은 부품용: 색·거칠기·금속성·클리어코트를 정점 속성으로 받는다.
 * spinBlur(0~1)를 주면 바퀴용: 그 값만큼 흐린 원판이 스포크를 덮는다(MSAA 알파→커버리지, 그리기 횟수 그대로).
 * paint·램프 유니폼을 주면 차 한 대 몫(실사 AI 차 가벼운 버전): 같은 지오메트리를 여러 대가 같이 써도 색·불빛은 차마다.
 */
export function createPartsMaterial(spinBlurOrUniforms?: { value: number } | PartsUniforms): MeshPhysicalMaterial {
  const u: PartsUniforms = spinBlurOrUniforms && 'value' in spinBlurOrUniforms ? { spinBlur: spinBlurOrUniforms } : (spinBlurOrUniforms ?? {});
  const m = new MeshPhysicalMaterial({ vertexColors: true, roughness: 1, metalness: 1, clearcoat: 1, clearcoatRoughness: 0.05, side: DoubleSide });
  m.alphaToCoverage = u.spinBlur !== undefined;
  return patchMaterial(softenHeadlight(m), {
    key: 'apex-car-parts',
    uniforms: {
      uSpinBlur: u.spinBlur ?? { value: 0 },
      uPaint: u.paint ?? { value: new Color(1, 1, 1) },
      uLampHead: u.lampHead ?? { value: 0 },
      uLampTail: u.lampTail ?? { value: 0 },
      uTailLit: u.tailLit ?? { value: new Vector2(...LAMP_LIT) },
    },
    vertexHeader: VERTEX_HEADER,
    fragmentHeader: FRAGMENT_HEADER,
    vertexAfter: [['#include <begin_vertex>', 'vPbr = aPbr; vPartColor = color; vPartPos = position;']],
    fragmentAfter: [
      ['#include <color_fragment>', COLOR],
      ['#include <roughnessmap_fragment>', 'roughnessFactor = vPbr.x;'],
      ['#include <metalnessmap_fragment>', 'metalnessFactor = clamp(vPbr.y, 0.0, 1.0);'],
      ['#include <emissivemap_fragment>', EMISSIVE],
      ['#include <lights_physical_fragment>', '#ifdef USE_CLEARCOAT\n material.clearcoat = (partPattern == 2.0 || partPattern == 7.0) ? 0.0 : partPattern == 4.0 ? 0.4 : clamp(vPbr.z, 0.0, 1.0);\n#endif'],
      ['#include <lights_fragment_maps>', PAINT_BOOST],
    ],
  });
}
