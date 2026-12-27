import type { Material, MeshStandardMaterial } from 'three';
import type { Conditions } from '../../../../data/conditions';
import { SKY_PHOTO_FN, SKY_PHOTO_PARS, SKY_PHOTO_UNIFORMS } from '../../../env/sky';

/**
 * 비·안개 날의 공기: 먼 것이 안개색 하나가 아니라 「그 방향의 하늘」과 똑같은 색으로 사라진다. 산에만 쓰면 산 위의 나무와 앞쪽 땅이 다른 색으로 남아
 * 하늘에 뜬 톱니가 된다 → 산·땅·나무·집이 모두 이 식을 쓴다. 맑은 날과 눈 오는 날은 꺼져 있다(다른 재질과 같은 안개).
 */
export interface VeilUniforms {
  farVeil: { value: number };
  farCeil: { value: number };
}

/** 비구름 밑의 높이(m, 코스 가장 낮은 곳이 약 −180). 이보다 높은 산은 구름에 잠긴다. */
const RAIN_CEILING = 520;
const NO_CEILING = 1e6;

export function veilOf(c: Pick<Conditions, 'weather'>): { veil: number; ceil: number } {
  const wet = c.weather === 'rain';
  return { veil: wet || c.weather === 'fog' ? 1 : 0, ceil: wet ? RAIN_CEILING : NO_CEILING };
}

export interface Veil {
  uniforms: VeilUniforms;
  /** 유니폼만 바꾼다(셰이더는 그대로). */
  set(v: ReturnType<typeof veilOf>): void;
}

export function createVeil(): Veil {
  const uniforms: VeilUniforms = { farVeil: { value: 0 }, farCeil: { value: NO_CEILING } };
  return {
    uniforms,
    set(v) {
      uniforms.farVeil.value = v.veil;
      uniforms.farCeil.value = v.ceil;
    },
  };
}

const VEIL_FN = /* glsl */ `
float veilHash(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.zyx + 31.32);
  return fract((p.x + p.y) * p.z);
}
float veilNoise(vec3 p) {
  vec3 i = floor(p);
  vec3 f = p - i;
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(veilHash(i), veilHash(i + vec3(1, 0, 0)), f.x), mix(veilHash(i + vec3(0, 1, 0)), veilHash(i + vec3(1, 1, 0)), f.x), f.y),
    mix(mix(veilHash(i + vec3(0, 0, 1)), veilHash(i + vec3(1, 0, 1)), f.x), mix(veilHash(i + vec3(0, 1, 1)), veilHash(i + vec3(1)), f.x), f.y), f.z);
}
// 구름에 잠긴 정도: 구름 밑은 잡음으로 찢어지고 천천히 흐른다.
float cloudVeil(vec3 at) {
  float h = at.y - farCeil;
  if (h < -260.0) return 0.0;
  if (h > 420.0) return 1.0;
  vec3 q = vec3(at.x, at.y * 1.7, at.z) * 0.0021 + vec3(uTime * 0.006, 0.0, uTime * 0.003);
  float n = veilNoise(q) * 0.6 + veilNoise(q * 2.7) * 0.28 + veilNoise(q * 6.9) * 0.12;
  return smoothstep(-0.32, 0.34, h / 420.0 + (n - 0.5) * 1.1);
}
`;

const FOG = '#include <fog_fragment>';

/** 안개 조각을 대신한다. 세계 자리는 vViewPosition에서 되돌린다(재질마다 varying을 더하지 않는다). */
const VEIL_FOG = /* glsl */ `
#if defined(USE_FOG) && defined(FOG_EXP2)
if (farVeil > 0.5 && skyMix > 0.0) {
  // 하늘 돔과 같은 식 — 뒤의 하늘과 만나는 윤곽이 남지 않는다.
  vec3 farRay = -vViewPosition * mat3(viewMatrix);
  vec3 farDir = normalize(farRay);
  farDir.y = max(farDir.y, 0.0);
  float veil = 1.0 - exp(fogDensity * max(vFogDepth, 0.0)) * (1.0 - cloudVeil(cameraPosition + farRay));
  gl_FragColor.rgb = mix(gl_FragColor.rgb, skyHaze(photoSky(farDir), farDir.y), veil);
} else {
${FOG}
}
#else
${FOG}
#endif
`;

/** 재질의 안개를 위 식으로 바꿔 덧씌운다. */
export function veiled<M extends Material = MeshStandardMaterial>(material: M, u: VeilUniforms): M {
  const before = material.onBeforeCompile;
  const key = material.customProgramCacheKey();
  material.onBeforeCompile = (shader, renderer) => {
    before.call(material, shader, renderer);
    if (!shader.fragmentShader.includes(FOG)) throw new Error(`veiled(${key}): 안개 조각을 찾지 못함`);
    Object.assign(shader.uniforms, u, SKY_PHOTO_UNIFORMS);
    // 구름은 전역 시각(uTime)으로 흐른다 → 그 선언 뒤, main 바로 앞에 둔다.
    shader.fragmentShader = shader.fragmentShader
      .replace('void main() {', `uniform float farVeil;\nuniform float farCeil;\n${SKY_PHOTO_PARS}${SKY_PHOTO_FN}${VEIL_FN}\nvoid main() {`)
      .replace(FOG, VEIL_FOG);
  };
  material.customProgramCacheKey = () => `${key}-veil`;
  return material;
}
