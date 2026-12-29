import type { TimeOfDay, Weather } from '../app/launchParams';
import type { AutoExposureSettings } from '../render/core/autoExposure';
import { SURFACE_GRIP, surfaceOf } from './challenge';
import skyMetaJson from './skyMeta.json';

export type { TimeOfDay, Weather };
export type Rgb = [number, number, number];
export type Precipitation = 'none' | 'rain' | 'snow';

/** 실사 하늘 사진(Poly Haven HDRI) 키. 변환: scripts/assets/skies.mjs */
export type SkyKey = 'day' | 'sunset' | 'night' | 'overcast' | 'snow';

export interface SkyMeta {
  key: string;
  id: string;
  /** 8비트 저장 배율(텍스처 값 × scale = 원래 밝기). */
  scale: number;
  sun: { elevationDeg: number; azimuthDeg: number; peak: number };
  horizon: Rgb;
  zenith: Rgb;
}

export const SKY_META = skyMetaJson as unknown as Record<SkyKey, SkyMeta>;

export const TIMES_OF_DAY: readonly TimeOfDay[] = ['day', 'sunset', 'night'];
export const WEATHERS: readonly Weather[] = ['clear', 'rain', 'fog', 'snow'];

/** sRGB 16진 색 → 선형 RGB(셰이더·조명 계산용). */
export function lin(hex: number): Rgb {
  const f = (c: number): number => {
    const s = c / 255;
    return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return [f((hex >> 16) & 255), f((hex >> 8) & 255), f(hex & 255)];
}

function mix(a: Rgb, b: Rgb, t: number): Rgb {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

function scale(a: Rgb, k: number): Rgb {
  return [Math.min(1, a[0] * k), Math.min(1, a[1] * k), Math.min(1, a[2] * k)];
}

function luma(c: Rgb): number {
  return c[0] * 0.2126 + c[1] * 0.7152 + c[2] * 0.0722;
}

/** 색조 배수를 밝기 1로 맞춘다(스플릿 톤이 밝기를 바꾸지 않게). */
function tint(r: number, g: number, b: number): Rgb {
  const y = luma([r, g, b]);
  return [r / y, g / y, b / y];
}

/** 자동 노출 시간 상수(초): 어두운 곳에 들어갈 때 / 밝은 곳으로 나올 때(90% 적응 ≈ 1.3초 / 0.7초). */
export const AE_TAU_UP = 0.55;
export const AE_TAU_DOWN = 0.3;

/** 도시 바닥(아스팔트+보도)·외벽 평균 반사율, 눈 덮인 바닥. */
const GROUND_ALBEDO: Rgb = [0.15, 0.145, 0.138];
const FACADE_ALBEDO: Rgb = [0.27, 0.28, 0.3];
const SNOW_ALBEDO: Rgb = [0.7, 0.72, 0.76];

interface SkyChoice {
  sky: SkyKey;
  intensity: number;
  /** 색조. cityGlow가 있으면 지평선 쪽 색조다. */
  tint: Rgb;
  /** 천정 쪽 색조(없으면 tint와 같다). */
  top?: Rgb;
  /** 흐린 밤(cityGlowSky)만: 천정 쪽 색조와 밝은 구름 누르기. 없으면 하늘 전체에 tint 하나, 사진 그대로. */
  cityGlow?: { zenithTint: Rgb; flatten: number };
  /** 밝은 쪽 누르기(cityGlow가 없을 때, TrackLook.nightSky). */
  flatten?: number;
}

interface TimePreset {
  /** 맑을 때 하늘 사진·밝기. 흐림·눈은 SKY_BY_WEATHER. */
  clearSky: SkyChoice;
  sunElevationDeg: number;
  sunAzimuthDeg: number;
  sunColor: Rgb;
  sunIntensity: number;
  skyZenith: Rgb;
  skyHorizon: Rgb;
  hemiSky: Rgb;
  hemiGround: Rgb;
  hemiIntensity: number;
  fogColor: Rgb;
  /** 양수: 제곱 지수 안개(FogExp2), 음수: 지수 안개(TrackLook.hazeM). */
  fogDensity: number;
  /** 기본 노출(자동 노출이 기준 밝기에서 쓰는 값). */
  exposure: number;
  /** 반사맵(하늘+주변) 세기. 1 = 보이는 하늘과 같은 밝기(물리적으로 맞음). */
  envIntensity: number;
  bloomIntensity: number;
  /** 블룸 문턱(기본 노출을 곱한 화면 기준 밝기, 눈 적응 보정은 빼고). 1 = 흰 종이. */
  bloomThreshold: number;
  /** 블룸 번짐(0~1, 클수록 넓은 후광). */
  bloomRadius: number;
  /** 필름 대비: 로그 공간에서 중간 회색 기준 기울기(1 = 그대로). */
  contrast: number;
  saturation: number;
  /** +면 따뜻하게, −면 차갑게. */
  temperature: number;
  /** 스플릿 톤: 그늘·하이라이트 색 배수(밝기 1 유지). */
  shadowTint: Rgb;
  highlightTint: Rgb;
  /** 자동 노출: 기준 측광값(log2 휘도)·보정 정도·한계(스톱). */
  aeRefLog2: number;
  aeStrength: number;
  aeMinEv: number;
  aeMaxEv: number;
  /** AO(접촉 그늘): 반경(m)·세기(거듭제곱)·깊이 차 감쇠(반경 배수). */
  aoRadius: number;
  aoIntensity: number;
  aoFalloff: number;
  /** 반사맵에 굽는 주변 반사율(외벽·바닥, 선형). 그늘을 채우는 되튐 빛의 양을 정한다. */
  facadeAlbedo: Rgb;
  groundAlbedo: Rgb;
  /** 밤: 반사맵 바닥을 데우는 가로등 불빛(바닥 휘도). */
  groundGlow: number;
  stars: number;
  streetLights: number;
  windowLights: number;
  headlights: boolean;
}

interface WeatherPreset {
  cloudCover: number;
  fogMul: number;
  sunMul: number;
  /** 하늘·안개를 회색으로 빼는 정도. */
  overcast: number;
  /** 흐린 하늘 밝기(맑은 하늘 대비). */
  overcastLevel: number;
  wetness: number;
  precipitation: Precipitation;
  precipitationRate: number;
  snowCover: number;
  headlights: boolean;
  /** 자동 노출 기준 보정(스톱): +면 밝은 장면을 밝게 둔다(눈밭에서 사진가가 +1 보정하듯). */
  aeBias: number;
}

const TIMES: Record<TimeOfDay, TimePreset> = {
  day: {
    // 하늘 사진은 해에 비해 밝게 저장돼 있어 낮춰 쓴다(수평면 햇빛:하늘빛 ≈ 4:1).
    clearSky: { sky: 'day', intensity: 0.55, tint: [1, 1, 1] },
    sunElevationDeg: 48,
    sunAzimuthDeg: 150,
    sunColor: lin(0xfff1df),
    sunIntensity: 4.6,
    skyZenith: lin(0x2c6bd0),
    skyHorizon: lin(0xb2cfea),
    // 반구광 = 반사맵이 못 담는 가까운 되튐(햇빛 받은 벽·노면에서 그늘로 튀는 따뜻한 빛).
    hemiSky: lin(0xb8d4f5),
    hemiGround: lin(0x8c7c68),
    hemiIntensity: 0.35,
    fogColor: lin(0xb6cbe0),
    fogDensity: 0.0009,
    exposure: 1,
    envIntensity: 1,
    // 블룸은 광원·해 반사 둘레만(반경을 좁혀 화면 전체에 뿌연 막이 끼지 않게).
    bloomIntensity: 0.35,
    bloomThreshold: 1.4,
    bloomRadius: 0.6,
    // AgX는 중간 톤 채도를 조금 빼므로 대비·채도로 되살린다(기존 ACES와 비슷한 채도, 그늘은 덜 뭉개짐).
    contrast: 1.32,
    saturation: 1.28,
    temperature: 0,
    shadowTint: tint(0.97, 1, 1.04),
    highlightTint: tint(1.03, 1, 0.96),
    aeRefLog2: -3.4,
    aeStrength: 0.7,
    aeMinEv: -1,
    aeMaxEv: 1.4,
    aoRadius: 1.2,
    aoIntensity: 1.7,
    aoFalloff: 1,
    facadeAlbedo: FACADE_ALBEDO,
    groundAlbedo: GROUND_ALBEDO,
    groundGlow: 0,
    stars: 0,
    streetLights: 0,
    windowLights: 0,
    headlights: false,
  },
  sunset: {
    clearSky: { sky: 'sunset', intensity: 0.38, tint: [1, 1, 1] },
    sunElevationDeg: 7,
    sunAzimuthDeg: 255,
    sunColor: lin(0xffad62),
    sunIntensity: 2.7,
    skyZenith: lin(0x34488a),
    skyHorizon: lin(0xff9b58),
    hemiSky: lin(0x8c8fc4),
    hemiGround: lin(0x7a5a44),
    hemiIntensity: 0.32,
    fogColor: lin(0xe0a27a),
    fogDensity: 0.0012,
    exposure: 1.12,
    envIntensity: 1,
    bloomIntensity: 0.5,
    bloomThreshold: 1.25,
    bloomRadius: 0.65,
    contrast: 1.32,
    saturation: 1.45,
    temperature: 0.35,
    // 노을: 그늘은 하늘빛 청록, 햇빛은 주황(아주 살짝).
    shadowTint: tint(0.95, 1, 1.06),
    highlightTint: tint(1.07, 0.99, 0.93),
    aeRefLog2: -4.2,
    aeStrength: 0.7,
    aeMinEv: -1,
    aeMaxEv: 1.4,
    aoRadius: 1.2,
    aoIntensity: 1.8,
    aoFalloff: 1,
    facadeAlbedo: FACADE_ALBEDO,
    groundAlbedo: GROUND_ALBEDO,
    groundGlow: 0.004,
    stars: 0,
    streetLights: 0.6,
    windowLights: 0.3,
    headlights: true,
  },
  night: {
    clearSky: { sky: 'night', intensity: 0.012, tint: [0.8, 0.9, 1.15] },
    // 밤의 방향광은 달빛.
    sunElevationDeg: 38,
    sunAzimuthDeg: 200,
    sunColor: lin(0xa3b8ff),
    sunIntensity: 0.32,
    skyZenith: lin(0x04060e),
    skyHorizon: lin(0x2c2333),
    hemiSky: lin(0x2a3552),
    hemiGround: lin(0x2a1d14),
    hemiIntensity: 0.17,
    fogColor: lin(0x161520),
    fogDensity: 0.0009,
    exposure: 1.3,
    envIntensity: 1,
    // 밤: 가로등·조명탑·전조등·테일램프 둘레에 렌즈 번짐. 너무 넓으면 화면 전체가 뿌옇게 뜬다.
    bloomIntensity: 0.85,
    bloomThreshold: 1.3,
    bloomRadius: 0.65,
    contrast: 1.3,
    saturation: 1.28,
    temperature: -0.1,
    // 밤: 그늘은 푸르게, 불빛은 따뜻하게.
    shadowTint: tint(0.95, 1, 1.07),
    highlightTint: tint(1.05, 1, 0.93),
    aeRefLog2: -4.3,
    aeStrength: 0.5,
    aeMinEv: -0.6,
    aeMaxEv: 0.8,
    aoRadius: 1,
    aoIntensity: 1.5,
    aoFalloff: 1,
    facadeAlbedo: FACADE_ALBEDO,
    groundAlbedo: GROUND_ALBEDO,
    groundGlow: 0.02,
    stars: 1,
    streetLights: 1,
    windowLights: 1,
    headlights: true,
  },
};

const WEATHER: Record<Weather, WeatherPreset> = {
  clear: { cloudCover: 0.32, fogMul: 1, sunMul: 1, overcast: 0, overcastLevel: 1, wetness: 0, precipitation: 'none', precipitationRate: 0, snowCover: 0, headlights: false, aeBias: 0 },
  rain: { cloudCover: 0.92, fogMul: 2.2, sunMul: 0.25, overcast: 0.8, overcastLevel: 0.55, wetness: 1, precipitation: 'rain', precipitationRate: 0.85, snowCover: 0, headlights: true, aeBias: -0.5 },
  fog: { cloudCover: 0.7, fogMul: 6, sunMul: 0.45, overcast: 0.7, overcastLevel: 0.8, wetness: 0.25, precipitation: 'none', precipitationRate: 0, snowCover: 0, headlights: true, aeBias: 0.1 },
  snow: { cloudCover: 0.85, fogMul: 2.8, sunMul: 0.35, overcast: 0.75, overcastLevel: 0.9, wetness: 0.3, precipitation: 'snow', precipitationRate: 0.7, snowCover: 0.85, headlights: true, aeBias: 1 },
};

/** sRGB 16진으로 고른 색상을 주어진 선형 휘도로 맞춘다. */
function glow(hex: number, y: number): Rgb {
  const c = lin(hex);
  const k = y / luma(c);
  return [c[0] * k, c[1] * k, c[2] * k];
}

/**
 * 낮 사진의 해 쪽 구름은 반대쪽보다 4배쯤 밝다. 밤에는 구름 전체가 아래에서 고르게 비치므로 밝은 쪽을 눌러
 * 차이를 2배쯤으로 줄인다(하늘 셰이더: 저장값 휘도 Y에 대해 색 ÷ (1 + CITY_GLOW_FLATTEN × Y)).
 */
const CITY_GLOW_FLATTEN = 2.5;

/** 하늘 사진의 한 띠(지평선·천정)가 잿빛 바꾸기와 밝은 구름 누르기를 거친 뒤의 색(원래 밝기 단위). */
function flattened(band: Rgb, meta: SkyMeta, flatten: number, grey = 0): Rgb {
  const y = luma(band);
  const k = 1 / (1 + (flatten * y) / meta.scale);
  return band.map((c) => (c + (y - c) * grey) * k) as Rgb;
}

/**
 * 흐린 밤하늘 = 낮은 구름 밑면에 비친 도시 불빛(광공해).
 * 들판에서 찍은 흐린 밤 사진은 그냥 검지만, 도시에서는 가로등·창 불빛이 구름에 되비쳐 하늘이 은은하게 빛난다.
 * 낮에 찍은 흐린 하늘 사진에서 구름 결만 빌리고, 밝기·색은 목표값에 맞춘다:
 * 사진의 지평선 띠가 horizon(나트륨등 주황~분홍), 천정 띠가 zenith(어두운 자줏빛 회색)가 되는 밝기·색조를 구한다.
 * 안개 색도 이 지평선 색을 따르므로 먼 건물이 검은 허공이 아니라 빛나는 안개 속 실루엣으로 읽힌다.
 */
function cityGlowSky(sky: SkyKey, horizon: Rgb, zenith: Rgb, grey = 0): SkyChoice {
  const meta = SKY_META[sky];
  const flatten = CITY_GLOW_FLATTEN;
  const photoHorizon = flattened(meta.horizon, meta, flatten, grey);
  const photoZenith = flattened(meta.zenith, meta, flatten, grey);
  const intensity = luma(horizon) / luma(photoHorizon);
  const tintFor = (target: Rgb, photo: Rgb): Rgb => [0, 1, 2].map((i) => target[i]! / (photo[i]! * intensity)) as Rgb;
  return { sky, intensity, tint: tintFor(horizon, photoHorizon), cityGlow: { zenithTint: tintFor(zenith, photoZenith), flatten } };
}

/** 흐림·눈 날씨의 하늘: 시간대별 밝기·색조. 밤은 도시 불빛(선형 휘도, 노출 전)으로 정한다. */
const SKY_BY_WEATHER: Partial<Record<Weather, Record<TimeOfDay, SkyChoice>>> = {
  rain: {
    day: { sky: 'overcast', intensity: 0.62, tint: [1, 1, 1.02] },
    sunset: { sky: 'overcast', intensity: 0.26, tint: [1.2, 0.86, 0.68] },
    night: cityGlowSky('overcast', glow(0xdcae94, 0.05), glow(0x726a8e, 0.024)),
  },
  fog: {
    day: { sky: 'overcast', intensity: 0.8, tint: [1, 1, 1] },
    sunset: { sky: 'overcast', intensity: 0.34, tint: [1.2, 0.88, 0.7] },
    // 안개 속에서는 하늘 전체가 고르게 빛난다(지평선·천정 차이가 작다).
    night: cityGlowSky('overcast', glow(0xdaae98, 0.044), glow(0x847488, 0.033)),
  },
  snow: {
    day: { sky: 'snow', intensity: 0.95, tint: [0.98, 1, 1.04] },
    sunset: { sky: 'snow', intensity: 0.4, tint: [1.15, 0.9, 0.78] },
    // 눈밭이 불빛을 되비춰 가장 밝고 분홍빛이 돈다.
    night: cityGlowSky('snow', glow(0xe6a898, 0.065), glow(0x7a6c8c, 0.032)),
  },
};

/**
 * 도시 불빛이 없는 산골의 흐린 하늘(TrackLook.countryside). 밤은 구름 너머 달빛이 고르게 번진 푸른 잿빛이고(능선과 길이 읽힐 만큼만 밝다),
 * 노을은 잿빛 구름에 옅은 온기만 남는다. 낮은 다른 트랙과 같다.
 */
const COUNTRYSIDE_SKY: Partial<Record<Weather, Partial<Record<TimeOfDay, SkyChoice>>>> = {
  // 맑은 밤: 별이 많은 짙푸른 하늘에 능선이 드러난다.
  clear: { night: { sky: 'night', intensity: 0.032, tint: [0.66, 0.9, 1.3] } },
  rain: {
    sunset: { sky: 'overcast', intensity: 0.27, tint: [1.12, 0.98, 0.88], top: [0.86, 0.96, 1.1] },
    night: cityGlowSky('overcast', glow(0x8fa6c8, 0.021), glow(0x7f93b8, 0.013)),
  },
  fog: {
    sunset: { sky: 'overcast', intensity: 0.36, tint: [1.13, 0.98, 0.87], top: [0.95, 0.97, 1.03] },
    night: cityGlowSky('overcast', glow(0x93a8c8, 0.021), glow(0x8397ba, 0.017)),
  },
  snow: {
    sunset: { sky: 'snow', intensity: 0.42, tint: [1.12, 0.98, 0.88], top: [0.88, 0.97, 1.08] },
    // 눈밭이 달빛을 되비춘다.
    night: cityGlowSky('snow', glow(0x97abce, 0.034), glow(0x8397bd, 0.021), 1),
  },
};
/** 산골의 밤: 달빛은 거의 희고, 어두운 곳의 색은 옅다(네온이 빛나는 도시 밤의 짙은 채도를 뺀다). 흐린 밤은 등이 없는 구간의 길이 읽히게 하늘빛과 노출을 올리고, 그만큼 투광등을 줄여 불빛 아래가 하얗게 뜨지 않게 한다. */
const COUNTRYSIDE_NIGHT = { moonColor: lin(0xc3cff2), saturation: 0.82, exposure: 0.8, gain: 1.8, hemi: 7, contrast: 0.88, lamps: 0.5, headlightCd: 1100, speedLines: 0.8 } as const;
const HEADLIGHT_CD = 320;
/** 속도선의 밝기(장면의 빛). 등 없는 밤은 화면에서의 밝기로 정한다(COUNTRYSIDE_NIGHT.speedLines): 배경이 거의 검고 노출이 높아, 그대로 두면 흰 막대로 화면을 덮는다. */
const SPEED_LINES = 1.4;
/**
 * 뒤 램프가 화면에서 갖는 밝기(빛 × 노출): 전조등을 켠 미등과 브레이크등. 톤 매핑이 밝은 빨강을 살구색으로 바래게 해 미등은 0.3~0.6이어야 빨갛다
 * (낮에는 둘레가 밝아 조금 더 밝아야 켜진 것으로 보인다). 브레이크등은 하얗게 타고 둘레가 붉게 번진다.
 */
const TAIL_SEEN: Record<TimeOfDay, { run: number; stop: number }> = { day: { run: 0.55, stop: 11 }, sunset: { run: 0.42, stop: 12.5 }, night: { run: 0.36, stop: 14 } };

/**
 * 산골의 흐린 날: 색온도와 채도를 흐린 만큼 이 비율까지 빼고(색 보정이 잿빛 하늘을 다시 물들이지 않게), 방향광도 구름을 지나며 색을 더 잃는다.
 * 낮은 해와 달은 두꺼운 구름 뒤라 빛이 거의 하늘에서 고르게 온다(또렷한 그림자나 젖은 길 위의 해 반사가 남지 않게).
 */
const COUNTRYSIDE_GRADE = { temperature: 0.8, saturation: 0.25, sunGrey: 0.95, lowSun: 0.03 } as const;

/** 공기에 뜬 흰 알갱이가 볕에서 되쏘는 몫(해의 색 × 세기에 곱한다)과, 하늘에서 받는 몫. */
const AIR_SUN = 0.16;
const AIR_SKY = 0.8;
/** 비·눈 오는 밤: 바퀴가 튀긴 물과 눈에는 미등과 전조등의 되비침이 섞인다(하늘빛의 배). */
const AIR_LAMPS = 1.6;

export interface Conditions
  extends Omit<TimePreset, 'headlights' | 'clearSky' | 'aeRefLog2' | 'aeStrength' | 'aeMinEv' | 'aeMaxEv'>,
    Omit<WeatherPreset, 'fogMul' | 'sunMul' | 'headlights' | 'overcastLevel' | 'aeBias'> {
  time: TimeOfDay;
  /** 노면 접지 배수(물리 gripScale): 날씨의 노면(surfaceOf)으로 SURFACE_GRIP(src/data/challenge.ts)에서 읽는다 — 원본은 그 한 곳. */
  grip: number;
  /** 눈 적응(자동 노출) 설정. */
  autoExposure: AutoExposureSettings;
  /**
   * 달릴 때 화면이 실제로 서는 노출(기본 노출 × 눈 적응). 등 없는 산골의 밤은 어디를 달려도 눈 적응이 끝(maxEv)까지 올라가 있다(재 보니 비·눈·안개는 늘,
   * 맑은 밤은 투광등 앞만 빼고) → 스스로 빛나는 것(뒤 램프)과 화면에 얹는 빛(속도선)은 이 값으로 나눠야 다른 서킷과 같은 밝기로 보인다. 그 밖에는 적응이 0 안팎이라 기본 노출이다.
   */
  seenExposure: number;
  /** 속도선(speedEffect.ts)의 밝기: 장면의 빛에 더하는 값. */
  speedLines: number;
  /**
   * 뒤 램프의 빛: 전조등을 켠 미등과 브레이크등. 미등은 화면이 실제로 서는 노출로 나눠 어디서나 같은 빨강이고,
   * 브레이크등은 번짐(블룸)의 문턱과 같이 기본 노출로 나눠 어디서나 같은 만큼 번진다.
   */
  tailLight: readonly [run: number, stop: number];
  weather: Weather;
  headlights: boolean;
  /** 전조등이 길을 비추는 세기(cd). 가로등이 없는 산길의 밤은 상향등처럼 더 세다. */
  headlightCd: number;
  lightning: boolean;
  skyMap: SkyKey;
  /** 하늘 사진 밝기 배수(저장 배율과 별개). */
  skyIntensity: number;
  /** 하늘 사진 색조(지평선 쪽). */
  skyTint: Rgb;
  /** 천정 쪽 색조. 흐린 밤(도시 불빛)만 skyTint와 다르다. */
  skyZenithTint: Rgb;
  /** 하늘 사진의 밝은 구름 누르기(0 = 사진 그대로). 흐린 밤만 쓴다. */
  skyFlatten: number;
  /** 하늘 사진을 같은 밝기의 잿빛으로 바꾸는 정도(0 = 사진 그대로). 눈 사진의 푸른 구름 틈을 지운다. */
  skyGrey: number;
  /** 해(달) 쪽을 볼 때의 안개 색(노을에 해 쪽 안개가 주황빛으로 물든다). */
  fogSunColor: Rgb;
  /** 사진 속 태양이 sunAzimuthDeg에 오도록 하늘을 돌리는 각(도). */
  skyRotationDeg: number;
  /**
   * 공기에 뜬 것(연기 · 물보라 · 먼지 · 눈 · 빗줄기)이 받는 빛 = 흰 알갱이가 내는 밝기: 어디서나 받는 하늘빛과, 볕 드는 자리에서 더해지는 해.
   * 없으면(TrackLook.airLight를 켜지 않은 서킷) 시간대마다 정해 둔 밝기를 쓴다.
   */
  air?: { sky: Rgb; sun: Rgb };
}

/** 트랙마다 다른 빛(TrackDef.look). 정하지 않은 것은 시간대·날씨 값 그대로다. */
export interface TrackLook {
  /** 해(달)의 방위 — 하늘 사진도 같이 돌린다. 지형이 해를 막지 않는 쪽으로 고른다. */
  sunAzimuthDeg?: Partial<Record<TimeOfDay, number>>;
  /** 해의 고도(기본: 하늘 사진 속 해). 능선에 살짝 걸리는 노을 해를 조금 올리는 데 쓴다. */
  sunElevationDeg?: Partial<Record<TimeOfDay, number>>;
  /** 밤의 달빛 세기. */
  moonIntensity?: number;
  /** 자동 노출 기준 보정(스톱). */
  exposureBias?: number;
  /**
   * 맑은 날 공기층의 거리 상수(m): 1 − exp(−거리 ÷ hazeM). 몇 km 밖 산이 보이는 트랙용이고, 결과의 fogDensity는 음수가 된다
   * (안개 셰이더가 음수를 지수 안개로 읽는다 — src/render/core/materialPatch.ts).
   */
  hazeM?: number;
  /** 도시 불빛이 없는 산골: 흐린 날의 하늘과 색 보정이 다르다(COUNTRYSIDE_SKY). */
  countryside?: boolean;
  /**
   * 맑은 밤하늘을 gain배 밝히고, 이미 환한 달 쪽은 flatten만큼 누른다(하늘 셰이더: 저장값 휘도 Y에 대해 ÷ (1 + flatten × Y)).
   * 밝은 모래와 바위가 달빛을 받는 서킷은 하늘이 그만큼 밝지 않으면 땅만 조명을 켠 듯 뜬다 — 달빛 아래의 하늘과 땅은 낮과 같은 비율로 밝다.
   */
  nightSky?: {
    gain: number;
    flatten: number;
    /** 하늘의 색조. */
    tint: Rgb;
    /** 달빛의 색: 푸를수록 붉은 바위가 잿빛이 된다. */
    moon: Rgb;
  };
  /** 연기 · 물보라 · 먼지 · 눈 · 빗줄기가 그 시간의 하늘빛과 볕을 받는다(Conditions.air). */
  airLight?: {
    /** 땅에서 튀어 하늘빛에 섞이는 색(배). 눈이 덮이면 쓰지 않는다. */
    ground: Rgb;
    /** 맑은 날의 그늘을 화면에 맞춰 정한 값. 없으면 하늘 사진에서 셈한다. */
    shade?: Partial<Record<TimeOfDay, Rgb>>;
  };
  /** 빗길에 비친 차: 범퍼 밑에 하늘 대신 어두운 밑바닥이 비친다(RoadReflections.cars). */
  darkUnderside?: boolean;
}

/** 공기층이 날씨마다 짙어지는 배수: 눈은 산이 어렴풋하게, 비·안개는 산이 가려지게. */
const HAZE_MUL: Record<Weather, number> = { clear: 1, snow: 1.8, rain: 13, fog: 150 };

/** 흐림 정도만큼 색을 같은 밝기의 회색 쪽으로 옮긴다. */
function overcastTint(c: Rgb, w: WeatherPreset): Rgb {
  const y = luma(c) * w.overcastLevel;
  const grey: Rgb = [y * 0.97, y, y * 1.04];
  return mix(c, grey, w.overcast);
}

/** 시간대 × 날씨 → 렌더러·시뮬레이션이 쓰는 최종 값. */
export function resolveConditions(time: TimeOfDay, weather: Weather, look: TrackLook = {}): Conditions {
  const t = TIMES[time];
  const w = WEATHER[weather];
  const sunAzimuthDeg = look.sunAzimuthDeg?.[time] ?? t.sunAzimuthDeg;
  const sunIntensity = time === 'night' ? (look.moonIntensity ?? t.sunIntensity) : t.sunIntensity;
  const countryside = look.countryside === true;
  const wild = countryside && weather !== 'clear';
  const darkNight = countryside && time === 'night';
  const base = (countryside ? COUNTRYSIDE_SKY[weather]?.[time] : undefined) ?? SKY_BY_WEATHER[weather]?.[time] ?? t.clearSky;
  const lift = time === 'night' && weather === 'clear' ? look.nightSky : undefined;
  const choice: SkyChoice = lift ? { ...base, intensity: base.intensity * lift.gain, flatten: lift.flatten, tint: lift.tint } : base;
  const meta = SKY_META[choice.sky];
  // 맑은 낮·노을은 사진 속 태양 고도를 그대로 써서 그림자와 하늘이 맞게 한다.
  const sunElevationDeg = look.sunElevationDeg?.[time] ?? (weather === 'clear' && time !== 'night' ? meta.sun.elevationDeg : t.sunElevationDeg);
  // 흐린 밤: 하늘이 도시 불빛으로 빛난다(cityGlowSky).
  const cityGlow = choice.cityGlow !== undefined;
  const zenithTint = choice.cityGlow?.zenithTint ?? choice.top ?? choice.tint;
  const flatten = choice.cityGlow?.flatten ?? choice.flatten ?? 0;
  // 하늘 사진의 지평선·천정 띠가 화면에서 갖는 색.
  const grey = wild && weather === 'snow' ? 1 : 0;
  const photoHorizon = flattened(meta.horizon, meta, flatten, grey);
  const photoZenith = flattened(meta.zenith, meta, flatten, grey);
  const skyHorizon: Rgb = [0, 1, 2].map((i) => photoHorizon[i]! * choice.intensity * choice.tint[i]!) as Rgb;
  const skyZenith: Rgb = [0, 1, 2].map((i) => photoZenith[i]! * choice.intensity * zenithTint[i]!) as Rgb;
  const sunColor = mix(lift?.moon ?? (darkNight ? COUNTRYSIDE_NIGHT.moonColor : t.sunColor), [0.85, 0.88, 0.92], wild ? COUNTRYSIDE_GRADE.sunGrey : w.overcast * 0.7);
  // 안개는 하늘 사진의 지평선 색을 따른다(먼 건물이 하늘에 녹아들게).
  const fogColor = scale(skyHorizon, 1);
  // 해(달) 쪽 안개는 그 빛으로 물든다. 흐린 밤은 달이 구름 뒤라 안개가 도시 불빛 색 그대로다
  // (달빛을 섞으면 먼 건물이 뒤의 하늘보다 허옇게 뜬다).
  const fogSunMix = mix(sunColor, fogColor, time === 'night' ? 0.85 : 0.45 + w.overcast * 0.5);
  const fogSunGain = time === 'night' ? 1 : 1.15;
  const fogSunColor: Rgb = cityGlow ? fogColor : [fogSunMix[0] * fogSunGain, fogSunMix[1] * fogSunGain, fogSunMix[2] * fogSunGain];
  const { clearSky: _clearSky, aeRefLog2, aeStrength, aeMinEv, aeMaxEv, ...preset } = t;
  const { aeBias, ...weatherRest } = w;
  // 젖은 바닥은 어둡고(빛을 거울처럼 튕겨 확산 반사가 준다), 눈 덮인 바닥은 아주 밝다.
  const ground = scale(mix(t.groundAlbedo, SNOW_ALBEDO, w.snowCover * 0.85), 1 - 0.35 * w.wetness * (1 - w.snowCover));
  const facade = scale(t.facadeAlbedo, (1 + 0.12 * w.snowCover) * (1 - 0.1 * w.wetness));
  const hemiIntensity = t.hemiIntensity * (1 + w.overcast * 0.5) * (wild && time === 'night' ? COUNTRYSIDE_NIGHT.hemi : 1);
  const hemiSky = overcastTint(t.hemiSky, w);
  const sunPower = sunIntensity * w.sunMul * (wild && time !== 'day' ? COUNTRYSIDE_GRADE.lowSun : 1);
  const exposure = t.exposure * (wild && time === 'night' ? COUNTRYSIDE_NIGHT.gain : 1);
  const seenExposure = darkNight ? exposure * 2 ** aeMaxEv : exposure;
  // 차 둘레의 알갱이는 머리 위 하늘을 가장 많이 본다(지평선은 땅과 벽에 가린다).
  const own = AIR_SKY * (time === 'night' && (weather === 'rain' || weather === 'snow') ? AIR_LAMPS : 1);
  const bounce = mix(look.airLight?.ground ?? [1, 1, 1], [1, 1, 1], w.snowCover);
  const air = look.airLight && {
    sky: (weather === 'clear' ? look.airLight.shade?.[time] : undefined) ?? ([0, 1, 2].map((i) => own * ((skyHorizon[i]! * 0.2 + skyZenith[i]! * 0.8) * bounce[i]! + ((hemiSky[i]! + t.hemiGround[i]!) / 2) * (hemiIntensity / Math.PI))) as Rgb),
    sun: sunColor.map((v) => v * sunPower * AIR_SUN) as Rgb,
  };
  return {
    ...preset,
    ...weatherRest,
    ...(air && { air }),
    autoExposure: { refLog2: aeRefLog2 + aeBias + (look.exposureBias ?? 0) + (wild && time === 'night' ? COUNTRYSIDE_NIGHT.exposure : 0), strength: aeStrength, minEv: aeMinEv, maxEv: aeMaxEv, tauUp: AE_TAU_UP, tauDown: AE_TAU_DOWN },
    groundAlbedo: ground,
    facadeAlbedo: facade,
    // 흐린 날은 빛이 모두 하늘에서 오므로 접촉 그늘이 더 또렷하다.
    aoIntensity: t.aoIntensity * (1 + 0.15 * w.overcast),
    // 비·안개 속 불빛은 공기 중 물방울에 번져 후광이 넓다.
    bloomRadius: Math.min(0.92, t.bloomRadius + (weather === 'fog' ? 0.08 : weather === 'rain' ? 0.05 : 0)),
    sunElevationDeg,
    sunAzimuthDeg,
    skyMap: choice.sky,
    skyIntensity: choice.intensity,
    skyTint: choice.tint,
    skyZenithTint: zenithTint,
    skyFlatten: flatten,
    skyGrey: grey,
    skyRotationDeg: sunAzimuthDeg - meta.sun.azimuthDeg,
    time,
    weather,
    grip: SURFACE_GRIP[surfaceOf(weather)],
    sunColor,
    sunIntensity: sunPower,
    // 계산 하늘(사진이 도착하기 전): 흐린 밤은 사진과 같은 도시 불빛 색에서 출발한다.
    skyZenith: cityGlow ? skyZenith : overcastTint(t.skyZenith, w),
    skyHorizon: cityGlow ? skyHorizon : overcastTint(t.skyHorizon, w),
    hemiSky,
    exposure,
    seenExposure,
    speedLines: darkNight ? COUNTRYSIDE_NIGHT.speedLines / seenExposure : SPEED_LINES,
    tailLight: [TAIL_SEEN[time].run / seenExposure, TAIL_SEEN[time].stop / exposure],
    contrast: t.contrast * (wild && time === 'night' ? COUNTRYSIDE_NIGHT.contrast : 1),
    hemiIntensity,
    fogColor,
    fogSunColor,
    fogDensity: look.hazeM ? -HAZE_MUL[weather] / look.hazeM : t.fogDensity * w.fogMul,
    temperature: t.temperature * (wild ? 1 - w.overcast * COUNTRYSIDE_GRADE.temperature : 1),
    saturation: t.saturation * (darkNight ? COUNTRYSIDE_NIGHT.saturation : 1) * (1 - w.overcast * (wild ? COUNTRYSIDE_GRADE.saturation : 0.18)),
    bloomIntensity: t.bloomIntensity * (w.precipitation === 'rain' ? 1.25 : 1),
    streetLights: Math.max(t.streetLights, w.overcast * 0.35) * (wild && time === 'night' ? COUNTRYSIDE_NIGHT.lamps : 1),
    windowLights: Math.max(t.windowLights, w.overcast * 0.3),
    headlights: t.headlights || w.headlights,
    headlightCd: darkNight ? COUNTRYSIDE_NIGHT.headlightCd : HEADLIGHT_CD,
    lightning: time === 'night' && weather === 'rain',
  };
}
