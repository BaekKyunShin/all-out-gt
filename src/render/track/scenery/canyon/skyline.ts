import { BufferAttribute, BufferGeometry, DataTexture, LinearFilter, LinearMipmapLinearFilter, Mesh, MeshStandardMaterial, RGBAFormat, SRGBColorSpace, UnsignedByteType, Vector3, type Texture } from 'three';
import skylineJson from '../../../../data/canyonSkyline.json';
import type { Conditions } from '../../../../data/conditions';
import { patchMaterial } from '../../../core/materialPatch';
import { pixels } from '../land/atlas';
import { veiled, type VeilUniforms } from '../land/veil';
import type { CanyonFiles } from './files';

export interface SkylineMeta {
  /** 방위(도, 0 = +z, 90 = +x)와 앙각(도)의 범위. */
  from: number;
  to: number;
  low: number;
  high: number;
  /** 볕을 셈한 해의 방향(낮 · 노을). */
  suns: readonly (readonly number[])[];
  /** 능선의 앙각(1/100도), from에서 to까지 고른 간격. */
  ridge: readonly number[];
}
export const SKYLINE: SkylineMeta = skylineJson;

/** 실제 거리는 38km지만, 이 고장의 마른 공기는 게임의 공기층보다 훨씬 맑다 → 이만큼 떨어진 것처럼 옅어진다(m). */
const SEEN_AT = 22_000;

/** 방위와 앙각(도) → 방향. */
const toward = (azimuth: number, up: number): [number, number, number] => {
  const [a, e] = [(azimuth * Math.PI) / 180, (up * Math.PI) / 180];
  return [Math.cos(e) * Math.sin(a), Math.sin(e), Math.cos(e) * Math.cos(a)];
};

/** 능선을 따라 자른 띠: 마디마다 아래(low)와 능선의 두 점. 자리는 카메라에서 본 방향이다. */
export function skylineGeometry(m: SkylineMeta = SKYLINE): BufferGeometry {
  const n = m.ridge.length;
  const position = new Float32Array(n * 6);
  const uv = new Float32Array(n * 4);
  const index = new Uint16Array((n - 1) * 6);
  m.ridge.forEach((r, k) => {
    const t = k / (n - 1);
    const at = m.from + t * (m.to - m.from);
    const up = Math.max(m.low, r / 100);
    position.set([...toward(at, m.low), ...toward(at, up)], k * 6);
    uv.set([t, 0, t, (up - m.low) / (m.high - m.low)], k * 4);
    // 안에서 밖을 본다: 방위가 커지는 쪽이 왼쪽이다.
    if (k + 1 < n) index.set([k * 2, k * 2 + 1, k * 2 + 2, k * 2 + 2, k * 2 + 1, k * 2 + 3], k * 6);
  });
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(position, 3));
  g.setAttribute('normal', new BufferAttribute(Float32Array.from({ length: n * 6 }, (_, k) => (k % 3 === 1 ? 1 : 0)), 3));
  g.setAttribute('uv', new BufferAttribute(uv, 2));
  g.setIndex(new BufferAttribute(index, 1));
  return g;
}

/** 카메라를 따라다니며 하늘 바로 앞에 선다: 깊이는 가장 먼 평면에 조금 못 미친다(하늘 돔이 덮지 않게). */
const PROJECT = /* glsl */ `
vec4 mvPosition = viewMatrix * vec4(cameraPosition + position * ${SEEN_AT.toFixed(1)}, 1.0);
gl_Position = projectionMatrix * viewMatrix * vec4(cameraPosition + position * 1000.0, 1.0);
gl_Position.z = gl_Position.w * 0.9999995;
`;

/** 색(그림의 위쪽 절반) × 볕(아래쪽 절반: R 낮 · G 노을 · B 하늘이 보이는 몫). 해와 하늘빛은 게임 것을 받는다. */
const LIGHT = /* glsl */ `
{
  vec3 lit = texture2D(skylineMap, vec2(vSkyUv.x, vSkyUv.y * 0.5)).rgb;
  vec3 albedo = BRDF_Lambert(diffuseColor.rgb);
  vec3 sky = ambientLightColor;
  #if NUM_HEMI_LIGHTS > 0
    sky += getHemisphereLightIrradiance(hemisphereLights[0], normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz));
  #endif
  #if defined(USE_ENVMAP) && defined(ENVMAP_TYPE_CUBE_UV)
    sky += getIBLIrradiance(normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz));
  #endif
  vec3 sun = vec3(0.0);
  #if NUM_DIR_LIGHTS > 0
    sun = directionalLights[0].color * dot(lit.rg, skylinePick);
  #endif
  reflectedLight.directDiffuse = sun * albedo;
  reflectedLight.indirectDiffuse = sky * albedo * lit.b;
  reflectedLight.directSpecular = vec3(0.0);
  reflectedLight.indirectSpecular = vec3(0.0);
}
`;

const FOG = '#include <fog_fragment>';
/** 산 뒤쪽 하늘을 읽는 높이(하늘 그림의 세로 자리, 앙각 약 5°)와 밉(한 칸 약 3° — 별이 녹아 없어진다). */
const BEHIND = { v: 0.06, lod: 6 } as const;
/**
 * 공기층(materialPatch의 안개와 같은 셈). 밤에는 지평선의 평균색이 아니라 산 뒤쪽 하늘의 색으로 옅어진다:
 * 달이 있는 쪽 지평선이 몇 배 밝아, 평균색이면 어두운 쪽에 선 산이 하늘보다 밝게 뜬다.
 */
const AIR = /* glsl */ `
#ifdef USE_FOG
{
  vec3 air = mix(fogColor, uFogSunColor, pow(max(dot(normalize(-vViewPosition), uFogSunDirView), 0.0), 6.0));
  if (skylineNight > 0.5 && skyMix > 0.0) {
    vec3 to = -vViewPosition * mat3(viewMatrix);
    air = textureLod(skyMap, vec2(fract(atan(to.z, to.x) * 0.15915494 + 0.5 + skyRot * 0.15915494), ${BEHIND.v}), ${BEHIND.lod.toFixed(1)}).rgb;
    air *= skyScale * skyTint / (1.0 + skyFlatten * dot(air, vec3(0.2126, 0.7152, 0.0722)));
  }
  gl_FragColor.rgb = mix(gl_FragColor.rgb, air, 1.0 - exp(-abs(fogDensity) * max(vFogDepth, 0.0)));
}
#endif
`;

/** 남동쪽 하늘 끝의 눈 덮인 산맥(라살). 9km까지의 땅 메시 뒤, 하늘 돔 앞에 그린다. */
export class Skyline {
  readonly mesh: Mesh;
  private readonly uniforms = { skylineMap: { value: null as Texture | null }, skylinePick: { value: new Vector3(1, 0, 0) }, skylineNight: { value: 0 } };
  private readonly material: MeshStandardMaterial;
  private readonly textures: Texture[] = [];
  private dead = false;

  constructor(veil: VeilUniforms) {
    this.material = veiled(patchMaterial(new MeshStandardMaterial({ roughness: 1, metalness: 0 }), {
      key: 'canyon-skyline',
      uniforms: this.uniforms,
      vertexHeader: 'varying vec2 vSkyUv;',
      vertexAfter: [['#include <begin_vertex>', 'vSkyUv = uv;']],
      fragmentHeader: 'uniform sampler2D skylineMap;\nuniform vec2 skylinePick;\nuniform float skylineNight;\nvarying vec2 vSkyUv;',
      fragmentAfter: [['#include <map_fragment>', 'diffuseColor.rgb = texture2D(skylineMap, vec2(vSkyUv.x, 0.5 + vSkyUv.y * 0.5)).rgb;\ndiffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.8, 0.83, 0.88), uSnow * 0.6);']],
      fragmentReplace: [['#include <lights_fragment_begin>', ''], ['#include <lights_fragment_maps>', LIGHT], ['#include <lights_fragment_end>', '']],
    }), veil);
    const patched = this.material.onBeforeCompile;
    this.material.onBeforeCompile = (shader, renderer) => {
      patched.call(this.material, shader, renderer);
      const find = '#include <project_vertex>';
      if (!shader.vertexShader.includes(find)) throw new Error('먼 산: 꼭짓점 셰이더 조각을 찾지 못함');
      shader.vertexShader = shader.vertexShader.replace(find, PROJECT);
      if (!shader.fragmentShader.includes(FOG)) throw new Error('먼 산: 안개 조각을 찾지 못함');
      shader.fragmentShader = shader.fragmentShader.replaceAll(FOG, AIR);
    };
    this.mesh = new Mesh(skylineGeometry(), this.material);
    this.mesh.name = 'skyline';
    this.mesh.frustumCulled = false;
    this.mesh.matrixAutoUpdate = false;
    // 하늘 돔(1000) 뒤에: 먼저 그리면 깊이가 거의 같아(가장 먼 면) 몇 칸이 하늘에 져서 흰 틈이 난다.
    this.mesh.renderOrder = 1001;
    this.mesh.userData['probeWorthy'] = false;
  }

  async load(files: CanyonFiles): Promise<void> {
    const { data, width, height } = await pixels(await files.blob('skyline.webp'));
    // 그림은 위가 첫 줄이다 → 아래가 v = 0이 되게 뒤집고, 색(위쪽 절반)만 sRGB라 셰이더가 읽는 꼴을 맞춘다.
    const out = new Uint8Array(data.length);
    for (let y = 0; y < height; y++) out.set(data.subarray(y * width * 4, (y + 1) * width * 4), (height - 1 - y) * width * 4);
    for (let k = 0; k < (height / 2) * width * 4; k += 4) for (let c = 0; c < 3; c++) out[k + c] = LINEAR_TO_SRGB[out[k + c]!]!;
    const t = new DataTexture(out, width, height, RGBAFormat, UnsignedByteType);
    t.colorSpace = SRGBColorSpace;
    t.magFilter = LinearFilter;
    t.minFilter = LinearMipmapLinearFilter;
    t.generateMipmaps = true;
    t.anisotropy = 4;
    t.needsUpdate = true;
    if (this.dead) t.dispose();
    else {
      this.textures.push(t);
      this.uniforms.skylineMap.value = t;
    }
  }

  apply(c: Pick<Conditions, 'time' | 'weather'>): void {
    // 밤의 달은 낮의 해와 같은 쪽에 있다. 흐린 날은 볕이 고르게 죽는다.
    if (c.weather !== 'clear') this.uniforms.skylinePick.value.set(0.35, 0, 0);
    else if (c.time === 'sunset') this.uniforms.skylinePick.value.set(0, 1, 0);
    else this.uniforms.skylinePick.value.set(1, 0, 0);
    this.uniforms.skylineNight.value = c.time === 'night' ? 1 : 0;
  }

  dispose(): void {
    this.dead = true;
    for (const t of this.textures) t.dispose();
    this.mesh.geometry.dispose();
    this.material.dispose();
  }
}

/** 볕의 몫(선형 0~255)을 sRGB로 담는 표: 텍스처 한 장을 sRGB로 읽으므로 아래쪽 절반은 미리 거꾸로 바꿔 둔다. */
const LINEAR_TO_SRGB = Uint8Array.from({ length: 256 }, (_, v) => Math.round(255 * (v / 255 <= 0.0031308 ? (v / 255) * 12.92 : 1.055 * (v / 255) ** (1 / 2.4) - 0.055)));
