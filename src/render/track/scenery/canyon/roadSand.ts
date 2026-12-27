import type { MeshStandardMaterial, Texture, Vector3 } from 'three';
import { DETAIL, DETAIL_PARS, type DetailUniforms } from './detail';

/** 모래가 읽는 것: 그 자리의 땅 색(갓길과 색이 이어진다)과 모래 결. 세기는 그림이 다 온 뒤에 1이 된다. */
export interface SandUniforms extends DetailUniforms {
  soilColor: { value: Texture | null };
  /** 땅 그림의 네모: x0 · z0 · 한 변(m). */
  soilBox: { value: Vector3 };
  roadSand: { value: number };
}

const PARS = /* glsl */ `
uniform sampler2D soilColor;
uniform vec3 soilBox;
uniform float roadSand;
${DETAIL_PARS}
/** 이 자리의 흙 색(모래 결까지). 미분은 분기 밖에서 잰 것을 받는다. */
vec3 sandAt(vec2 at, vec2 dx, vec2 dy) {
  vec3 c = textureGrad(soilColor, (at - soilBox.xy) / soilBox.z, dx / soilBox.z, dy / soilBox.z).rgb;
  // 바람에 쌓인 고운 모래는 돌밭보다 조금 옅고 덜 붉다. 잔돌이 섞여 있다.
  c = mix(vec3(dot(c, vec3(0.3, 0.6, 0.1))), c, 0.86) * 1.04;
  c *= grain(at, dx, dy, 0.42, ${DETAIL.sand.toFixed(1)}).x * mix(1.0, grain(at.yx, dx.yx, dy.yx, 0.385, ${DETAIL.stones.toFixed(1)}).x, 0.6);
  return mix(c, pow(max(c, vec3(1e-4)), vec3(1.0, 1.22, 1.3)) * vec3(0.72, 0.9, 0.95), uWetness);
}
`;

/** 도로: 가장자리에 쌓인 모래(들쭉날쭉한 띠)와, 안쪽으로 옅어지는 먼지. 바퀴가 지나는 줄은 깨끗하다. */
const ROAD = /* glsl */ `
float sandPile = 0.0;
float sandOn = 0.0;
{
  vec2 sDx = dFdx(rw);
  vec2 sDy = dFdy(rw);
  float sEdge = rhw - abs(rl);
  if (roadSand > 0.0 && sEdge < 4.0) {
    float sSide = rl > 0.0 ? 1.0 : -1.0;
    // 바람이 모래를 모으는 자리는 몇십 m마다 바뀐다.
    float sWide = rNoise(vec2(rs * 0.023 + sSide * 31.0, 1.7));
    float sReach = 0.06 + 1.35 * sWide * sWide + 0.3 * rNoise(vec2(rs * 0.31, sSide * 9.0));
    float sRag = (rNoise(rw * 1.1) - 0.5) * 0.6 + (rNoise(rw * 4.3) - 0.5) * 0.25;
    sandPile = smoothstep(0.3, -0.1, sEdge - sReach + sRag);
    float sFilm = (1.0 - smoothstep(0.0, 4.0, sEdge)) * (0.15 + 0.6 * rNoise(vec2(rs * 0.07, rl * 0.6 + 5.0))) * (0.55 + 0.7 * rCav) * (1.0 - 0.85 * rRub);
    sandOn = roadSand * (1.0 - clamp(rSnow, 0.0, 1.0)) * clamp(max(sandPile * 0.95, sFilm * 0.6), 0.0, 1.0);
    sandPile *= roadSand * (1.0 - clamp(rSnow, 0.0, 1.0));
    if (sandOn > 0.004) diffuseColor.rgb = mix(diffuseColor.rgb, sandAt(rw, sDx, sDy), sandOn);
    // 모래는 물막을 만들지 않는다.
    rSsr *= 1.0 - sandPile;
  }
}
`;

/** 연석: 얼룩진 흙먼지. */
const CURB = /* glsl */ `
float sandOn = 0.0;
float sandPile = 0.0;
{
  vec2 sDx = dFdx(vCurbW.xz);
  vec2 sDy = dFdy(vCurbW.xz);
  if (roadSand > 0.0) {
    float sSpot = rNoise(vCurbW.xz * 0.35) * 0.6 + rNoise(vCurbW.xz * 1.9) * 0.4;
    sandOn = roadSand * (1.0 - cSnow) * (0.12 + 0.5 * smoothstep(0.42, 0.75, sSpot));
    diffuseColor.rgb = mix(diffuseColor.rgb, sandAt(vCurbW.xz, sDx, sDy), sandOn);
    cSsr *= 1.0 - sandOn * 0.5;
  }
}
`;

const FINISH = /* glsl */ `
if (sandOn > 0.0) {
  roughnessFactor = mix(roughnessFactor, 0.97, sandOn);
  normal = normalize(mix(normal, normalize(vNormal), sandPile * 0.9));
}
#include <lights_physical_fragment>`;

/** 뒤에 이어 붙일 자리: 도로와 연석의 바탕색 셈이 끝나는 줄(trackMaterials.ts). */
const AFTER = { road: 'float rLampSpecOn = uLampI > 0.0 && uStreetLights > 0.01 ? 1.0 : 0.0;', curb: 'float cSsr = uWetness * 0.62 * (1.0 - cSnow);' } as const;

/** 도로나 연석의 재질에 이곳의 모래를 덧씌운다. 다른 서킷의 재질은 건드리지 않는다. */
export function sandy<M extends MeshStandardMaterial>(what: 'road' | 'curb', material: M, uniforms: SandUniforms): M {
  const before = material.onBeforeCompile;
  const key = material.customProgramCacheKey();
  material.onBeforeCompile = (shader, renderer) => {
    before.call(material, shader, renderer);
    Object.assign(shader.uniforms, uniforms);
    const f = shader.fragmentShader;
    for (const find of [AFTER[what], '#include <lights_physical_fragment>']) if (!f.includes(find)) throw new Error(`sandy(${key}): ${find}을 찾지 못함`);
    shader.fragmentShader = f
      .replace('void main() {', `${PARS}\nvoid main() {`)
      .replace(AFTER[what], `${AFTER[what]}\n${what === 'road' ? ROAD : CURB}`)
      .replace('#include <lights_physical_fragment>', FINISH);
  };
  material.customProgramCacheKey = () => `${key}-sand`;
  return material;
}
