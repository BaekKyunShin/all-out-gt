import {
  Color,
  DataTexture,
  FloatType,
  NearestFilter,
  RedFormat,
  Float32BufferAttribute,
  Mesh,
  MeshStandardMaterial,
  RepeatWrapping,
  TextureLoader,
  Vector2,
  Vector4,
  type Texture,
} from 'three';
import { askAgain } from '../../core/askAgain';
import { assetUrl } from '../../core/assetUrl';
import type { Conditions } from '../../data/conditions';
import { patchMaterial } from '../core/materialPatch';
import { sceneLoad } from '../core/pendingLoads';
import type { QualityLevel } from '../core/quality';
import { ROAD_SSR_UNIFORMS, SSR_RECEIVER_GLSL, WATER_SSR_UNIFORMS, trackWaterReceiver, waterSsrAlphaGlsl } from '../core/ssrState';
import { SKY_REFLECTION } from '../env/skyReflection';
import { WET_GLSL, WET_UNIFORMS } from '../weather/wetSurface';
import { oceanGrid } from './oceanGrid';
import { ROUGHNESS_VARIANCE_GLSL, SHORE_FOAM_GLSL, foamPhaseGlsl, oceanLodGlsl, oceanQuality, pickSeaLamps } from './oceanShading';
import { seaState } from './seaState';
import { rockReach, type RockSpot } from './seawall';
import { SHORE_GLSL, SHORE_TEX_WIDTH, shoreField, shoreUniforms } from './shoreField';
import { WIND_DIR, glf, waveTerms, wavesGlsl } from './waves';

/**
 * 일렁이는 실사 바다: 카메라를 따라다니는 동심 고리 격자(oceanGrid)를 거스트너 파(waves)로 정점 변위하고,
 * 조각마다 같은 파의 해석 법선 + 잔물결 법선 텍스처 두 장으로 수면을 만든다.
 *
 * - 정점: 해안 거리(shoreField)로 안벽 앞 파를 낮추고(seaShoreFade), 육지 안쪽 30m를 넘으면 땅 밑으로 내린다
 *   (지형이 없는 먼 북쪽에 물이 보이지 않게). 격자 간격으로 그리지 못하는 짧은 파는 뺀다(seaDisplaceLod).
 * - 조각: 화면 한 픽셀이 덮는 넓이(fwidth)로 짧은 파를 빼고, 뺀 파·밉맵으로 평균된 잔물결의 기울기 분산만큼
 *   거칠기를 올린다(먼바다: 반짝이 점 대신 넓고 부드러운 해 반사·하늘 반사).
 * - 반사: 하늘만 구운 반사맵(SKY_REFLECTION) + 물의 F0 0.02(프레넬). 비스듬한 먼바다는 하늘을, 내려다보는 물은 물 몸체 색을.
 * - 물 몸체: 깊은 남색 ↔ 연안·물마루 청록, 해 쪽 물마루 하위 산란, 안벽 앞 물거품 띠(파가 밀려오면 넓어지고 빠지면 좁아짐)
 *   + 먼 물거품 줄기 + 높은 물마루 흰 거품, 비 오는 날 빗방울 파문.
 * 품질 차이(파 수·격자·텍스처 장 수)는 만들 때 #define·상수로 고정(실행 중 재컴파일 없음). 날씨는 유니폼 세기만 바꾼다.
 */

export interface OceanOptions {
  /** 해안선(x 오름차순, 각 x의 해안선 z — 바다는 z가 작은 쪽). */
  seaEdge: readonly (readonly [number, number])[];
  /** 잔잔한 수면 높이(m). */
  level: number;
  quality: QualityLevel;
  /** 안벽 앞 방파석(seawall.planRocks): 바위 둘레까지 물거품을 넓힌다. */
  rocks?: readonly RockSpot[];
  /** 물가 가로등 갓 위치(밤에 수면에 세로로 일렁이는 빛기둥). 물에서 먼 것은 넣지 않아도 된다. */
  lamps?: readonly (readonly [number, number, number])[];
  /**
   * 만 건너편 불빛 띠(먼 해안선·스카이라인): 중심(cx, cz)에서 반지름 r, 각 a0~a1(x = sin, z = cos) 호. 밤에 수면에 은은히 비친다.
   * 화면 반사(SSR)는 3km 밖을 맞히지 못해서 해석적으로 계산한다.
   */
  farLights?: { cx: number; cz: number; r: number; a0: number; a1: number };
}

export interface Ocean {
  mesh: Mesh;
  applyConditions(c: Conditions): void;
  dispose(): void;
}

/** 잔물결 법선 텍스처 층: 타일 크기(m), 바람에서 돌린 각(rad), 흐름 속도(m/s, 바람 방향에서 drift 각만큼 돌린 쪽), 세기. */
interface NormalLayer {
  tile: number;
  rot: number;
  speed: number;
  drift: number;
  weight: number;
}

/**
 * 두 장은 축척(9m·23m)·방향·흐름을 달리해 겹친다 — 합이 반복되지 않고, 서로 다른 속도로 흘러 물결이 계속 바뀐다.
 * 세기: 두 장 합친 기울기 RMS ≈ 0.32·√(0.36² + 0.3²) ≈ 0.15(맑은 날) + 거스트너 파 0.07 — 콕스-멍크 풍속 5m/s 바다의
 * 기울기 분산(0.029)과 비슷하다. 텍스처를 더 세게 하면 파 모양(마루·골 명암)이 잔물결에 묻혀 모래판처럼 보인다.
 */
const NORMAL_LAYERS: readonly NormalLayer[] = [
  { tile: 9, rot: 0.25, speed: 0.55, drift: 0.2, weight: 0.36 },
  { tile: 23, rot: -0.4, speed: 0.95, drift: -0.3, weight: 0.3 },
  // 높음만: 가까운 물(배·안벽 앞)의 잔 물살(10~60cm). 멀면 밉맵으로 평균돼 거칠기로 넘어간다.
  { tile: 3.1, rot: 1.1, speed: 0.32, drift: 0.6, weight: 0.2 },
];

/** 빛기둥을 계산할 가로등 수(가까운 순): 조각마다 반복하므로 고정 개수(재컴파일 없음). */
const SEA_LAMPS = 12;
/** 가로등 세기(노면 LAMP_CANDELA 650 기준). 수면은 반사가 좁은 각에 모이므로 장면 값 한계를 생각해 조금 키운다. */
const SEA_LAMP_CANDELA = 1600;
/** 가로등을 고를 카메라 수평 거리(m). */
const SEA_LAMP_RANGE = 700;

const ASSET = (name: string) => assetUrl(`assets/water/${name}`);

/** 받는 동안 쓰는 1×1 텍스처(평평한 법선 / 거품 없음): 모든 바다가 같이 쓰고 버리지 않는다. */
const placeholders = new Map<string, DataTexture>();
function placeholder(r: number, g: number, b: number): DataTexture {
  const key = `${r},${g},${b}`;
  let t = placeholders.get(key);
  if (!t) {
    t = new DataTexture(new Uint8Array([r, g, b, 255]), 1, 1);
    t.wrapS = RepeatWrapping;
    t.wrapT = RepeatWrapping;
    t.needsUpdate = true;
    placeholders.set(key, t);
  }
  return t;
}

/**
 * 수면 텍스처(법선·거품)는 한 번만 받아 모든 바다가 같이 쓴다(트랙을 바꿔 바다를 다시 지어도 GPU 텍스처가 늘지 않게).
 * 받기 전이면 받은 뒤 slot에 넣는다(그 사이 바다를 버렸으면 넣지 않는다). 지난번에 끝내 받지 못했으면 다시 받는다.
 */
const sharedTextures = new Map<string, { tex?: Texture; loading?: boolean; waiting: Set<(t: Texture) => void> }>();
function useSharedTexture(url: string, use: (t: Texture) => void): () => void {
  const entry = sharedTextures.get(url) ?? { waiting: new Set() };
  sharedTextures.set(url, entry);
  if (entry.tex) {
    use(entry.tex);
    return () => undefined;
  }
  entry.waiting.add(use);
  if (!entry.loading) {
    entry.loading = true;
    void sceneLoad(
      askAgain(() => new TextureLoader().loadAsync(url)).then((t) => {
        t.wrapS = RepeatWrapping;
        t.wrapT = RepeatWrapping;
        t.anisotropy = 4;
        entry.tex = t;
        for (const w of entry.waiting) w(t);
        entry.waiting.clear();
      }),
    ).catch(() => void (entry.loading = false));
  }
  return () => entry.waiting.delete(use);
}

/** 층 하나의 GLSL 상수(uv 축 = 바람에서 rot만큼 돌린 방향, 흐름 = 그 축 좌표로 m/s를 타일 단위로). */
function layerGlsl(i: number, l: NormalLayer): string {
  const a = WIND_DIR + l.rot;
  const da = WIND_DIR + l.drift;
  const ax = Math.cos(a);
  const az = Math.sin(a);
  // 흐름 속도를 uv 축으로 나눠 타일 단위로.
  const vx = Math.cos(da) * l.speed;
  const vz = Math.sin(da) * l.speed;
  const du = (vx * ax + vz * az) / l.tile;
  const dv = (vx * -az + vz * ax) / l.tile;
  return `const vec2 SEA_L${i}_T = vec2(${glf(ax)}, ${glf(az)});
const vec2 SEA_L${i}_B = vec2(${glf(-az)}, ${glf(ax)});
const float SEA_L${i}_S = ${glf(1 / l.tile)};
const vec2 SEA_L${i}_V = vec2(${glf(du)}, ${glf(dv)});
const float SEA_L${i}_W = ${glf(l.weight)};
`;
}

export function buildOcean(opts: OceanOptions): Ocean {
  const q = oceanQuality(opts.quality);
  const grid = oceanGrid(q.grid);
  const geometry = grid.geometry;
  const count = geometry.getAttribute('position').count;
  const normals = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) normals[i * 3 + 1] = 1;
  geometry.setAttribute('normal', new Float32BufferAttribute(normals, 3));

  const field = shoreField(opts.seaEdge);
  const shore = shoreUniforms(field);
  // 해안 거리장 표본마다 방파석 바깥 끝(해안 거리, 0 = 바위 없음): 거리장 텍스처와 같은 칸 배치(R32F).
  const reach = rockReach(field, opts.rocks ?? []);
  const rockRows = Math.ceil(field.count / SHORE_TEX_WIDTH);
  const rockData = new Float32Array(SHORE_TEX_WIDTH * rockRows);
  rockData.set(reach);
  const rockTex = new DataTexture(rockData, SHORE_TEX_WIDTH, rockRows, RedFormat, FloatType);
  rockTex.magFilter = NearestFilter;
  rockTex.minFilter = NearestFilter;
  rockTex.generateMipmaps = false;
  rockTex.needsUpdate = true;
  const ampSum = waveTerms(q.waves).reduce((s, w) => s + w.a, 0);
  const wind = new Vector2(Math.cos(WIND_DIR), Math.sin(WIND_DIR));

  const normalSlot = { value: placeholder(128, 128, 255) as Texture };
  const foamSlot = { value: placeholder(0, 0, 0) as Texture };
  const unuse = [
    useSharedTexture(ASSET('ocean_normal.jpg'), (t) => (normalSlot.value = t)),
    useSharedTexture(ASSET('ocean_foam.png'), (t) => (foamSlot.value = t)),
  ];

  const uniforms = {
    ...shore,
    ...WET_UNIFORMS,
    uSeaAmp: { value: 1 },
    uSeaChop: { value: 1 },
    uSeaDeep: { value: new Color() },
    uSeaShallow: { value: new Color() },
    uSeaSss: { value: 0.5 },
    uSeaFoam: { value: 0.35 },
    uSeaRain: { value: 0 },
    uSeaWind: { value: wind },
    /** 해 정반사 상한(장면 밝기): 빛 번짐이 과하지 않게. */
    uSeaSpecMax: { value: 25 },
    /** 해(달) 반짝임 세기 0~1: 구름이 가리면 0에 가깝다(applyConditions). */
    uSeaGlint: { value: 1 },
    /** 해·달 정반사 최소 거칠기: 밤 달빛을 반짝이 가루 대신 부드러운 길로(applyConditions). */
    uSeaDirRough: { value: 0 },
    /** 빛기둥을 계산할 가로등(가까운 순, w = 1이면 켜짐). */
    uSeaLamps: { value: Array.from({ length: SEA_LAMPS }, () => new Vector4()) },
    uSeaFar: { value: new Vector4(opts.farLights?.cx ?? 0, opts.farLights?.cz ?? 0, opts.farLights?.r ?? 0, opts.level) },
    uSeaFarArc: { value: new Vector2(opts.farLights?.a0 ?? 0, opts.farLights?.a1 ?? 0) },
    uSeaRockTex: { value: rockTex },
    uSeaNormalTex: normalSlot,
    uSeaFoamTex: foamSlot,
    ...ROAD_SSR_UNIFORMS,
    ...WATER_SSR_UNIFORMS,
    /** 지금 카메라 투영 배율(P[0][0], P[1][1]): 물결 반사 흔들기를 화면 좌표로. */
    uSeaProjScale: { value: new Vector2(1, 1) },
  };

  const material = new MeshStandardMaterial({ color: 0x0a2a46, roughness: 0.04, metalness: 0 });
  material.defines = { SEA_NORMAL_LAYERS: q.normalLayers, ...(q.foamStreaks ? { SEA_FOAM_STREAKS: '' } : {}) };
  const waves = wavesGlsl(q.waves);
  patchMaterial(material, {
    key: `apex-ocean-${opts.quality}`,
    uniforms,
    vertexHeader: /* glsl */ `
${SHORE_GLSL}
${waves}
${grid.glsl}
uniform float uSeaAmp;
varying vec3 vSeaP;
varying vec3 vSeaW;
varying float vSeaAmpL;
`,
    vertexAfter: [
      [
        '#include <beginnormal_vertex>',
        /* glsl */ `
vec3 seaP0 = (modelMatrix * vec4(position, 1.0)).xyz;
float seaShore = seaShoreDistance(seaP0.xz);
float seaAmpL = uSeaAmp * seaShoreFade(seaShore);
vec3 seaN;
vec3 seaD = seaDisplaceLod(seaP0.xz, uTime, seaAmpL, seaGridSpacing(length(position.xz)), seaN);
objectNormal = seaN;
vSeaP = vec3(seaP0.x, seaD.y, seaP0.z);
vSeaAmpL = seaAmpL;
`,
      ],
      [
        '#include <begin_vertex>',
        /* glsl */ `
transformed += seaD;
// 육지 안쪽 30m를 넘으면 땅 밑으로(지형이 없는 먼 북쪽에 물이 보이지 않게 — 지형이 가린다).
transformed.y -= 80.0 * smoothstep(-30.0, -45.0, seaShore);
vSeaW = (modelMatrix * vec4(transformed, 1.0)).xyz;
`,
      ],
    ],
    fragmentHeader: /* glsl */ `
${SHORE_GLSL}
${waves}
${oceanLodGlsl(q.waves)}
${ROUGHNESS_VARIANCE_GLSL}
${SHORE_FOAM_GLSL}
${foamPhaseGlsl(q.waves)}
${WET_GLSL}
${NORMAL_LAYERS.slice(0, q.normalLayers)
  .map((l, i) => layerGlsl(i, l))
  .join('')}
uniform float uSeaAmp;
uniform float uSeaChop;
uniform vec3 uSeaDeep;
uniform vec3 uSeaShallow;
uniform float uSeaSss;
uniform float uSeaFoam;
uniform float uSeaRain;
uniform vec2 uSeaWind;
uniform float uSeaSpecMax;
uniform float uSeaGlint;
uniform float uSeaDirRough;
uniform vec4 uSeaLamps[${SEA_LAMPS}];
uniform vec4 uSeaFar;
uniform vec2 uSeaFarArc;
const vec3 SEA_LAMP_COLOR = vec3(1.0, 0.78, 0.52);
/**
 * 가로등이 수면에 만드는 빛기둥: 시선 방향(화면 세로)으로 늘인 비등방 GGX(노면 trackMaterials의 streakGGX와 같은 식).
 * 물결 법선을 그대로 써 기둥이 물결 따라 끊기고 흔들린다.
 */
float seaStreakGGX(vec3 N, vec3 V, vec3 L, float alpha, float stretch) {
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
uniform float uRain;
uniform sampler2D uSeaNormalTex;
uniform sampler2D uSeaFoamTex;
uniform highp sampler2D uSeaRockTex;
/** 그 x의 방파석 바깥 끝(해안 거리, m). 0 = 바위 없음. */
float seaRockReach(float x) {
  float f = clamp((x - uShoreInfo.x) / uShoreInfo.y, 0.0, uShoreInfo.z - 1.0);
  float i0 = floor(f);
  int a = int(i0);
  int b = int(min(i0 + 1.0, uShoreInfo.z - 1.0));
  int w = int(uShoreInfo.w);
  float r0 = texelFetch(uSeaRockTex, ivec2(a - (a / w) * w, a / w), 0).r;
  float r1 = texelFetch(uSeaRockTex, ivec2(b - (b / w) * w, b / w), 0).r;
  return mix(r0, r1, f - i0);
}
uniform float uWaterSsrOn;
uniform vec2 uSeaProjScale;
${SSR_RECEIVER_GLSL}
varying vec3 vSeaP;
varying vec3 vSeaW;
varying float vSeaAmpL;
const float SEA_AMP_SUM = ${glf(ampSum)};
/**
 * 잔물결 법선 텍스처 한 장 → 세계 기울기(∂h/∂x, ∂h/∂z). lost = 밉맵 평균으로 짧아진 법선이 잃은 기울기 분산(Toksvig).
 * 텍스처 법선 (nx, ny, nz) ∝ (−∂h/∂u, −∂h/∂v, 1), u축 = T, v축 = B(세계 xz).
 */
vec2 seaLayerGrad(vec2 p, vec2 T, vec2 B, float s, vec2 v, float w, out float lost) {
  vec2 uv = vec2(dot(p, T), dot(p, B)) * s + v * uTime;
  vec3 n = texture2D(uSeaNormalTex, uv).xyz * 2.0 - 1.0;
  float len = length(n);
  lost = max(0.0, 2.0 * (1.0 - len) - 0.012) * w * w;
  vec2 g = -(T * n.x + B * n.y) / max(n.z, 0.25);
  return g * w;
}
`,
    fragmentAfter: [
      [
        '#include <color_fragment>',
        /* glsl */ `
vec2 sp = vSeaP.xz;
float sShore = seaShoreDistance(sp);
// 해안선 안쪽(육지 밑) 물은 그리지 않는다: 안벽 뒤 지형이 수면보다 낮게 파인 곳에서 물이 비치지 않게.
if (sShore < -0.05) discard;
float sSurge = clamp(0.5 + 0.5 * vSeaP.y / max(vSeaAmpL * SEA_AMP_SUM, 1e-4), 0.0, 1.0);
vec3 sUpV = normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz);
float sCosV = clamp(dot(normalize(vViewPosition), sUpV), 0.0, 1.0);
// 물 몸체: 깊은 남색 ↔ 연안(안벽 앞 부유물)·물마루(얇아 빛이 비침)·비스듬한 시선(물마루를 스쳐 봄) 청록.
float sNear = 1.0 - smoothstep(1.0, 22.0, sShore);
float sCrest = smoothstep(0.5, 0.95, sSurge);
// 가까이 내려다보는 물(카메라 15m 안, 시선이 가파를수록)은 물속까지 빛이 들어가 얕은 물빛(청록)이 비친다.
float sLook = (1.0 - smoothstep(4.0, 15.0, length(vViewPosition))) * smoothstep(0.15, 0.6, sCosV);
diffuseColor.rgb = mix(uSeaDeep, uSeaShallow, clamp(0.3 * sNear + 0.35 * sCrest + 0.1 * (1.0 - sCosV) + 0.08 * sLook, 0.0, 1.0));
// 바람 결(수백 m 크기로 바람이 센 곳·약한 곳): 잔물결 세기가 달라 먼바다에 밝고 어두운 얼룩이 생긴다.
vec2 sGustP = sp / 170.0 + uSeaWind * (uTime * 0.012);
float sGust = 0.62 + 0.55 * (rNoise(sGustP) * 0.65 + rNoise(sGustP * 2.3 + 5.1) * 0.35);
// 물거품. 밀도는 해안 거리와 수명(비스듬히 오는 두 파의 마루가 벽에 부딪힌 뒤 경과)으로 정하고,
// 모양은 그물 텍스처 두 축척(2.6m·7.5m, 축·흐름 다르게) + 저주파 얼룩(4~15m)으로 만든다 — 한 무늬가 되풀이되지 않고
// 덩어리 경계가 깨진다. 옅은 곳은 문턱과 함께 세기도 줄여(종이 조각 같은 흰 섬 대신) 그물 줄기만 흐릿하게 남긴다.
vec2 sWindP = vec2(-uSeaWind.y, uSeaWind.x);
vec2 sFw = vec2(dot(sp, uSeaWind), dot(sp, sWindP));
float sF1 = texture2D(uSeaFoamTex, sFw / 2.6 + vec2(0.31, uTime * 0.02)).r;
float sF2 = texture2D(uSeaFoamTex, mat2(0.8, 0.6, -0.6, 0.8) * sp / 7.5 + vec2(uTime * -0.008, 0.57)).r;
float sFoamT = 0.5 * sF1 + 0.5 * sF2;
float sMask = rNoise(sp * 0.11 + 3.3) * 0.6 + rNoise(sp * 0.29 + 7.1) * 0.4;
float sPatch = rNoise(sp * 0.45 + 1.7);
vec2 sPh = seaFoamPhase(sp, uTime);
float sDen = max(seaShoreFoamDensity(sShore, seaFoamAge(sPh.x), uSeaFoam), 0.8 * seaShoreFoamDensity(sShore, seaFoamAge(sPh.y), uSeaFoam));
float sD = sDen * (0.65 + 0.7 * sMask);
float sThr = 0.62 - 0.8 * sD;
float sFoam = smoothstep(sThr, sThr + 0.4, sFoamT) * smoothstep(0.02, 0.45, sD);
// 방파석 사이·둘레: 바위에 부서진 거품은 그물 무늬 대신 부드러운 덩어리(흐린 밉맵 거품 + 저주파 잡음)로.
// 바위 사이는 성기고, 바위 바깥 끝 너머로 퍼지며 옅어진다.
float sRock = seaRockReach(sp.x);
if (sRock > 0.05) {
  float sIn = 1.0 - smoothstep(sRock - 1.5, sRock, sShore);
  float sEdge = seaShoreFoamDensity(max(sShore - sRock, 0.0) + 0.3, seaFoamAge(sPh.x + 1.3), uSeaFoam) * smoothstep(0.05, 1.5, sRock);
  float sRd = max(sEdge * 0.8, 0.45 * sIn) * (0.6 + 0.8 * sMask);
  float sSoft = texture2D(uSeaFoamTex, sFw / 3.5 + vec2(0.13, uTime * 0.015), 3.5).r * 0.55 + rNoise(sp * 0.9 + uTime * 0.05) * 0.45;
  float sRt = 0.75 - 0.7 * sRd;
  sFoam = max(sFoam, smoothstep(sRt, sRt + 0.3, sSoft) * smoothstep(0.02, 0.35, sRd) * 0.85);
  sD = max(sD, sRd);
}
// 벽 바로 앞 진한 곳은 그물 사이도 잔거품으로 차 부드러운 흰 띠가 된다.
sFoam = max(sFoam, smoothstep(0.65, 1.05, sD) * (0.45 + 0.4 * sF2));
// 벽에서 밀려난 거품이 해안선을 따라 길게 늘어져 흩어지는 옅은 줄기(해안 거리를 무늬 좌표로 써서 해안선과 나란하다).
float sStT = texture2D(uSeaFoamTex, vec2(sp.x / 22.0 + uTime * 0.006, sShore / 3.2)).r;
// 가까이(25m 안)서는 늘어진 무늬가 붓자국처럼 보이므로 멀리서만.
float sTrail = (0.3 + uSeaFoam) * (1.0 - smoothstep(3.0, 18.0, sShore)) * smoothstep(1.0, 3.5, sShore) * smoothstep(0.3, 0.8, sMask) * smoothstep(25.0, 60.0, length(vViewPosition));
sFoam = max(sFoam, smoothstep(0.5, 0.85, sStT) * sTrail * 0.5);
// 높은 물마루 흰 거품: 바람이 셀 때만(맑음 0, 눈 드묾, 비 드문드문).
// 작은 축척(4m)으로 잘게, 물마루 꼭대기(surge 0.9 위)에만: 큰 그물 덩어리 하나가 떠 보이지 않게.
float sCapT = texture2D(uSeaFoamTex, sFw / 4.0 + vec2(uTime * 0.03, 0.37)).r * 0.6 + sF1 * 0.4;
float sCap = min(1.0, smoothstep(0.9, 1.0, sSurge) * max(0.0, uSeaFoam - 0.45) * 2.2 * sGust);
sFoam = max(sFoam, smoothstep(0.45, 0.8, sCapT) * sCap * smoothstep(0.4, 0.8, sMask) * 0.55);
#ifdef SEA_FOAM_STREAKS
// 먼 바다 바람 줄(비바람에만): 바람 방향으로 길게 늘어선 옅은 거품 줄.
vec2 sSuv = vec2(dot(sp, uSeaWind) / 60.0, dot(sp, sWindP) / 14.0) + vec2(uTime * 0.004, 0.0);
float sStreakT = texture2D(uSeaFoamTex, sSuv).r;
float sStreakI = smoothstep(0.45, 0.8, uSeaFoam) * 0.4 * smoothstep(15.0, 40.0, length(vViewPosition)) * smoothstep(0.4, 0.8, sMask);
sFoam = max(sFoam, smoothstep(0.55, 0.85, sStreakT) * sStreakI);
#endif
// 두꺼운 거품은 희고, 얇은 그물은 물빛이 비쳐 회색에 가깝다.
vec3 sFoamCol = vec3(0.86, 0.89, 0.9) * mix(0.6, 1.0, smoothstep(0.3, 0.85, sFoamT * (0.6 + 0.6 * sD)));
diffuseColor.rgb = mix(diffuseColor.rgb, sFoamCol, sFoam);
`,
      ],
      [
        '#include <normal_fragment_maps>',
        /* glsl */ `
// 화면 한 픽셀이 덮는 수면 넓이(m)로 짧은 파를 빼고, 뺀 만큼은 거칠기로.
float sFp = max(length(dFdx(sp)), length(dFdy(sp)));
vec3 sWaveN;
seaDisplaceLod(sp, uTime, vSeaAmpL, sFp, sWaveN);
float sVar = seaLostVar(vSeaAmpL, sFp);
vec2 sGrad = -sWaveN.xz / max(sWaveN.y, 0.2);
float sLost;
sGrad += seaLayerGrad(sp, SEA_L0_T, SEA_L0_B, SEA_L0_S, SEA_L0_V, SEA_L0_W * uSeaChop * sGust, sLost);
sVar += sLost;
// 가로등 빛기둥용 낮은 주파수 법선(파 + 큰 잔물결 반만): 잔 물살까지 쓰면 빛기둥이 프레임마다 번쩍이는 점으로 깨진다.
vec2 sGradLow = mix(-sWaveN.xz / max(sWaveN.y, 0.2), sGrad, 0.7);
#if SEA_NORMAL_LAYERS > 1
sGrad += seaLayerGrad(sp, SEA_L1_T, SEA_L1_B, SEA_L1_S, SEA_L1_V, SEA_L1_W * uSeaChop * sGust, sLost);
sVar += sLost;
#endif
#if SEA_NORMAL_LAYERS > 2
sGrad += seaLayerGrad(sp, SEA_L2_T, SEA_L2_B, SEA_L2_S, SEA_L2_V, SEA_L2_W * uSeaChop * sGust, sLost);
sVar += sLost;
#endif
// 빗방울 파문(가까운 물만 — 멀면 점 무늬로 깨진다). 먼 물은 거칠기로.
float sNearCam = 1.0 - smoothstep(10.0, 35.0, length(vViewPosition));
if (uRain * uSeaRain * sNearCam > 0.01) sGrad += rippleGrad(sp, uTime) * (uRain * uSeaRain * sNearCam * 1.4);
sVar += 0.012 * uRain * uSeaRain;
// 거품은 수면을 덮어 매끈한 반사를 지운다.
sGrad *= 1.0 - 0.75 * sFoam;
vec3 sN = normalize(vec3(-sGrad.x, 1.0, -sGrad.y));
vec3 sNLow = normalize((viewMatrix * vec4(normalize(vec3(-sGradLow.x, 1.0, -sGradLow.y)), 0.0)).xyz);
normal = normalize((viewMatrix * vec4(sN, 0.0)).xyz);
roughnessFactor = mix(seaRoughnessWithVariance(roughnessFactor, sVar), 0.7, sFoam);
// 화면 반사(SSR): 반사 버퍼는 평평한 수면 기준이다. 물결 법선으로 기울어진 반사 광선이 보는 곳(먼 물체 기준)을
// 화면에서 찾아 그만큼 비켜 읽는다 — 반사가 물결 따라 일렁이고 불빛이 세로로 길게 끊어진 빛기둥이 된다.
// 먼 물체 기준 식의 0.6배(가까운 물체는 덜 비켜난다), 화면 높이 ±20%까지.
vec3 sVv = normalize(vViewPosition);
vec3 sRv = reflect(-sVv, normal);
vec3 sMv = sRv - 2.0 * dot(sRv, sUpV) * sUpV;
vec2 sPm = uSeaProjScale * 0.5;
vec2 sShake = sPm * (sMv.xy / max(-sMv.z, 0.05) - (-sVv.xy) / max(sVv.z, 0.05));
sShake = clamp(sShake * 0.6, vec2(-0.2), vec2(0.2)) * (1.0 - sFoam);
// 반사 번짐 거칠기를 반사 세기로 적는다(reflectionMath.coverageRoughness: 0.98 = 거울, 0.78 = 넓게 번짐).
// 물결은 비켜 읽기로 이미 흔들리므로 번짐은 짧게(넓게 번지면 작은 불빛이 묽어져 사라진다), 먼 물만 조금 더.
float sSsrW = (1.0 - sFoam) * mix(0.95, 0.86, smoothstep(0.12, 0.4, roughnessFactor));
`,
      ],
      // 하늘 반사맵 대신 화면 반사(지난 프레임 반사 패스, 정보 없는 곳은 하늘 반사 그대로).
      [
        '#include <lights_fragment_maps>',
        /* glsl */ `
// 물에 비친 하늘은 하늘보다 덜 파랗다(브루스터 각 근처에서 편광된 푸른 하늘빛이 덜 반사된다): 채도를 조금 뺀다.
radiance = mix(radiance, vec3(dot(radiance, vec3(0.2126, 0.7152, 0.0722))), 0.36);
if (uWaterSsrOn > 0.5) {
  vec3 sEnv = radiance;
  radiance = ssrRadiance(vSeaW, sShake, sEnv);
  // 반사된 광원(가로등·창문·전조등)은 실제로는 장면 값보다 훨씬 밝다: 물결에 쪼개진 빛기둥이 보이도록 밝은 부분만 더 살린다.
  vec3 sHit = max(radiance - sEnv, vec3(0.0));
  radiance += sHit * (5.0 * smoothstep(0.5, 4.0, max(sHit.r, max(sHit.g, sHit.b))));
}
`,
      ],
      ['#include <dithering_fragment>', waterSsrAlphaGlsl('sSsrW')],
      [
        '#include <lights_physical_fragment>',
        // 물의 굴절률 1.33 → F0 0.02(표준 재질은 0.04). 직접광(해·달·점광원)만 거칠기 하한을 둔다(밤 달빛 길을 부드럽게).
        'material.specularColor = vec3(0.02);\nmaterial.specularColorBlended = vec3(0.02);\nfloat sRoughIbl = material.roughness;\nmaterial.roughness = max(material.roughness, uSeaDirRough);',
      ],
      ['#include <lights_fragment_begin>', 'material.roughness = sRoughIbl;'],
      [
        '#include <lights_fragment_end>',
        /* glsl */ `
// 해 정반사: 구름이 가리면 줄이고(흐린 날 수평선 해 반사가 혼자 번쩍이지 않게), 상한을 둔다(빛 번짐이 과하지 않게).
reflectedLight.directSpecular = min(reflectedLight.directSpecular * uSeaGlint, vec3(uSeaSpecMax));
// 밤 가로등 빛기둥(화면 반사와 별개로 해석적으로: 화면 밖·작은 불빛도 비친다).
if (uStreetLights > 0.01) {
  // 빼낸 잔 물살만큼 넓힌다(기울기 RMS ≈ 0.1 → α² 0.02).
  float sLa = sqrt(max(sRoughIbl * sRoughIbl, 0.04) * max(sRoughIbl * sRoughIbl, 0.04) + 0.02 * uSeaChop);
  float sStretch = mix(2.0, 6.0, 1.0 - sCosV);
  vec3 sLampSpec = vec3(0.0);
  for (int i = 0; i < ${SEA_LAMPS}; i++) {
    vec4 lp = uSeaLamps[i];
    if (lp.w < 0.5) continue;
    vec3 toL = lp.xyz - vSeaW;
    float d2 = dot(toL, toL);
    vec3 L = normalize((viewMatrix * vec4(toL, 0.0)).xyz);
    sLampSpec += vec3(seaStreakGGX(sNLow, geometryViewDir, L, sLa, sStretch) / max(d2, 9.0));
  }
  reflectedLight.directSpecular += SEA_LAMP_COLOR * sLampSpec * (${glf(SEA_LAMP_CANDELA)} * uStreetLights * (1.0 - sFoam));
}
// 만 건너편 불빛(먼 해안 가로등·창, 스카이라인 창)의 반사: 물결 법선(낮은 주파수)으로 튄 광선이 건너편 호에 닿는 높이가
// 불빛 띠(수면 위 1~30m, 그 위 스카이라인은 옅게) 안이면 비친다. 스치는 각이라 옆으로는 좁고 세로로 긴 빛 줄이 된다.
if (uWindowLights > 0.01 && uSeaFar.z > 0.0) {
  vec3 sRw = (vec4(reflect(-geometryViewDir, sNLow), 0.0) * viewMatrix).xyz;
  float sRl = length(sRw.xz);
  if (sRw.y > -0.01 && sRl > 1e-3) {
    vec2 sDir = sRw.xz / sRl;
    vec2 sO = vSeaW.xz - uSeaFar.xy;
    float sB = dot(sO, sDir);
    float sDisc = sB * sB - (dot(sO, sO) - uSeaFar.z * uSeaFar.z);
    if (sDisc > 0.0) {
      float sT = -sB + sqrt(sDisc);
      vec2 sHit = sO + sDir * sT;
      float sAz = atan(sHit.x, sHit.y);
      if (sAz < 0.0) sAz += 6.2831853;
      float sIn = smoothstep(uSeaFarArc.x, uSeaFarArc.x + 0.1, sAz) * (1.0 - smoothstep(uSeaFarArc.y - 0.1, uSeaFarArc.y, sAz));
      float sHy = vSeaW.y + sT * sRw.y / sRl - uSeaFar.w;
      // 거칠기만큼 높이 범위를 넓힌다(먼 물은 거칠어 빛 줄이 위아래로 번진다).
      float sSp = 2.0 + sT * sRoughIbl * sRoughIbl * 0.5;
      // 낮은 땅(가로등·저층 창, 0~12m)은 진하게, 그 위 스카이라인 창은 옅게(빌딩 사이는 비어 있다).
      float sBand = smoothstep(-sSp, sSp * 0.5, sHy) * ((1.0 - smoothstep(8.0, 14.0 + sSp, sHy)) + 0.25 * (1.0 - smoothstep(20.0, 160.0 + sSp, sHy)));
      // 불빛 덩어리: 호를 따라 밝고 어두운 곳(건물 무리·가로등 줄).
      float sCl = rNoise(vec2(sAz * 420.0, 1.7)) * 0.7 + rNoise(vec2(sAz * 1700.0, 5.3)) * 0.3;
      float sFar = 1.0;
      #if defined(USE_FOG) && defined(FOG_EXP2)
        sFar = exp(-pow(fogDensity * 0.32 * sT, 2.0));
      #endif
      float sF = 0.02 + 0.98 * pow(1.0 - clamp(dot(sNLow, geometryViewDir), 0.0, 1.0), 5.0);
      // 세기: 띠 자체의 평균 밝기(불빛 점이 차지하는 비율이 작다) 수준. 더 세면 수평선 아래가 빛 벽이 된다.
      reflectedLight.indirectSpecular += vec3(1.0, 0.8, 0.58) * (sIn * sBand * (0.1 + 0.9 * sCl * sCl * sCl) * sFar * sF * uWindowLights * uWindowLights * 0.07 * (1.0 - sFoam));
    }
  }
}
#if NUM_DIR_LIGHTS > 0
{
  // 하위 산란: 시선이 해 쪽이면(해를 등진 물마루) 물마루를 통과한 빛이 밝은 청록으로 비친다.
  vec3 sL = directionalLights[0].direction;
  vec3 sLw = (vec4(sL, 0.0) * viewMatrix).xyz;
  vec3 sVw = (vec4(geometryViewDir, 0.0) * viewMatrix).xyz;
  vec2 sLh = normalize(sLw.xz + 1e-5);
  vec2 sVh = normalize(-sVw.xz + 1e-5);
  float sBack = pow(clamp(dot(sLh, sVh), 0.0, 1.0), 3.0);
  float sGlance = 1.0 - sCosV;
  float sLow = 1.0 - 0.6 * clamp(sLw.y, 0.0, 1.0);
  reflectedLight.indirectDiffuse += uSeaShallow * directionalLights[0].color * (uSeaSss * 0.35 * sBack * sGlance * sLow * (0.25 + sCrest)) * (1.0 - sFoam);
}
#endif
`,
      ],
    ],
  });

  // 화면 반사를 받는 수면으로 등록(품질 낮음은 반사 패스가 없어 등록하지 않는다).
  let receiving = opts.quality !== 'low';
  if (receiving) trackWaterReceiver(1);

  // 물가 가로등만(육지 안쪽 40m 넘는 것은 수면에 비칠 일이 거의 없다).
  const lampList = (opts.lamps ?? []).filter(([x, , z]) => field.distance(x, z) > -40);
  const lampData = new Float32Array(lampList.length * 3);
  lampList.forEach(([x, y, z], i) => lampData.set([x, y, z], i * 3));
  const lampOut = new Float32Array(SEA_LAMPS * 4);

  const mesh = new Mesh(geometry, material);
  mesh.name = 'ocean';
  // 확인 페이지(lab/water)에서 세기를 바로 바꿔 볼 수 있게.
  mesh.userData.seaUniforms = uniforms;
  mesh.frustumCulled = false;
  mesh.receiveShadow = true;
  mesh.castShadow = false;
  // 다른 불투명 물체 뒤에 그려 가려진 수면 픽셀을 깊이 시험으로 건너뛴다(수면 셰이더가 무겁다).
  mesh.renderOrder = 1;
  mesh.position.y = opts.level;
  const snap = grid.snap;
  mesh.onBeforeRender = (_r, _s, camera) => {
    const e = camera.matrixWorld.elements;
    mesh.position.set(Math.round(e[12]! / snap) * snap, opts.level, Math.round(e[14]! / snap) * snap);
    mesh.updateMatrixWorld();
    pickSeaLamps(lampData, e[12]!, e[14]!, SEA_LAMP_RANGE, lampOut);
    uniforms.uSeaLamps.value.forEach((v, k) => v.fromArray(lampOut, k * 4));
    const pe = camera.projectionMatrix.elements;
    uniforms.uSeaProjScale.value.set(pe[0]!, pe[5]!);
    const env = SKY_REFLECTION.texture;
    if (env && material.envMap !== env) material.envMap = env;
    material.envMapIntensity = SKY_REFLECTION.intensity;
  };

  return {
    mesh,
    applyConditions(c: Conditions) {
      const s = seaState(c);
      uniforms.uSeaAmp.value = s.amp;
      uniforms.uSeaChop.value = s.chop;
      uniforms.uSeaDeep.value.setRGB(s.deep[0], s.deep[1], s.deep[2]);
      uniforms.uSeaShallow.value.setRGB(s.shallow[0], s.shallow[1], s.shallow[2]);
      uniforms.uSeaSss.value = s.sss;
      uniforms.uSeaFoam.value = s.foam;
      uniforms.uSeaRain.value = s.rainRipples;
      material.roughness = s.roughness;
      // 해(달) 반짝임은 구름이 가리면 사라진다: 흐린 날·비·안개·눈에 수평선 해 반사가 혼자 번쩍이지 않게.
      // 구름 덮임 → 해(달)가 보이는 정도: 맑음 0.32 → 1, 안개 0.7 → 0.04, 눈·비 → 0.
      const t = Math.min(1, Math.max(0, (0.78 - c.cloudCover) / 0.4));
      const clear = t * t * (3 - 2 * t);
      uniforms.uSeaGlint.value = 0.03 + 0.97 * clear * clear;
      // 밤: 달빛이 물결 하나하나에 반짝이 가루처럼 흩어지지 않고 부드러운 달빛 길이 되게(직접광만 거칠게).
      uniforms.uSeaDirRough.value = c.time === 'night' ? 0.42 : 0;
    },
    dispose() {
      if (receiving) trackWaterReceiver(-1);
      receiving = false;
      geometry.dispose();
      material.dispose();
      shore.uShoreTex.value.dispose();
      rockTex.dispose();
      // 수면 텍스처·자리표시는 다른(다음) 바다와 같이 쓰므로 버리지 않는다.
      for (const u of unuse) u();
    },
  };
}
