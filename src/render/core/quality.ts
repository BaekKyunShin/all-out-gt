export type QualityLevel = 'low' | 'medium' | 'high';

export const QUALITY_LEVELS: readonly QualityLevel[] = ['low', 'medium', 'high'];

export interface QualitySettings {
  level: QualityLevel;
  /** 레티나 화면에서 픽셀 수가 폭증하지 않게 devicePixelRatio 상한(해상도 자동 조절의 맨 위). */
  maxPixelRatio: number;
  /**
   * 해상도 자동 조절이 내려갈 수 있는 픽셀 비율 하한. 높음 · 중간은 CSS 1픽셀 = 1픽셀까지(그 밑은 흐려 보인다 — 그 전에 낮음을 권한다). 낮음은 절반까지:
   * 낮음도 화소마다 하는 셈은 거의 같아(그리는 시간의 60%), 내장 그래픽에서 남은 지렛대가 화소 수뿐이다. 계기판은 DOM이라 늘 또렷하다.
   */
  minPixelRatio: number;
  /** 합성기 MSAA 샘플 수(0이면 끔): 해상도 자동 조절의 맨 위 단계. */
  msaa: number;
  /** 자동 조절로 한 단계라도 내려가면 쓰는 MSAA(같은 비용이면 해상도를 지키는 쪽이 더 선명하다). */
  msaaReduced: number;
  shadowMapSize: number;
  /** PCF 그림자 가장자리 부드러움. */
  shadowRadius: number;
  bloomLevels: number;
  maxParticles: number;
  /** 장식 밀도 배수(0~1). */
  sceneryDensity: number;
  /** 화면 공간 앰비언트 오클루전(N8AO). */
  ao: boolean;
  /** AO를 반 해상도로 계산하고 깊이를 맞춰 키운다(전체 해상도와 눈으로 구분되지 않고 3ms 가량 싸다). */
  aoHalfRes: boolean;
}

const TABLE: Record<QualityLevel, QualitySettings> = {
  low: { level: 'low', maxPixelRatio: 1, minPixelRatio: 0.5, msaa: 0, msaaReduced: 0, shadowMapSize: 1024, shadowRadius: 2, bloomLevels: 5, maxParticles: 600, sceneryDensity: 0.55, ao: false, aoHalfRes: true },
  medium: { level: 'medium', maxPixelRatio: 1.25, minPixelRatio: 1, msaa: 2, msaaReduced: 2, shadowMapSize: 2048, shadowRadius: 3, bloomLevels: 6, maxParticles: 1400, sceneryDensity: 0.8, ao: true, aoHalfRes: true },
  high: { level: 'high', maxPixelRatio: 1.5, minPixelRatio: 1, msaa: 4, msaaReduced: 2, shadowMapSize: 4096, shadowRadius: 3, bloomLevels: 7, maxParticles: 2600, sceneryDensity: 1, ao: true, aoHalfRes: true },
};

/** 품질 단계 설정(복사본). 모르는 값은 높음. */
export function qualitySettings(level: string | undefined): QualitySettings {
  const key = (QUALITY_LEVELS as readonly string[]).includes(level ?? '') ? (level as QualityLevel) : 'high';
  return { ...TABLE[key] };
}

/** 해상도 자동 조절 한 단계: 렌더러 픽셀 비율과 MSAA 샘플 수. */
export interface RenderRung {
  pixelRatio: number;
  msaa: number;
}

/** 픽셀 비율 단계 간격(그리는 픽셀 수로 단계마다 1배 위에서는 16~21%, 밑에서는 23~36%). */
export const PIXEL_RATIO_STEP = 0.125;

/**
 * 해상도 자동 조절 단계(비싼 것 → 싼 것). 맨 위는 원래 화질(화면 배율과 상한 중 작은 값, 최고 MSAA)이고,
 * 먼저 MSAA를 낮춘 뒤 픽셀 비율을 0.125씩 하한까지 내린다. 단계가 하나뿐이면 자동 조절이 없다.
 */
export function renderLadder(q: QualitySettings, devicePixelRatio: number): RenderRung[] {
  const dpr = Number.isFinite(devicePixelRatio) && devicePixelRatio > 0 ? devicePixelRatio : 1;
  const top = Math.min(dpr, q.maxPixelRatio);
  const bottom = Math.min(top, q.minPixelRatio);
  const out: RenderRung[] = [];
  if (q.msaa > q.msaaReduced) out.push({ pixelRatio: top, msaa: q.msaa });
  out.push({ pixelRatio: top, msaa: q.msaaReduced });
  // 맨 위 아래로는 간격의 배수만(화면 배율이 1.1처럼 어중간해도 1.0으로 바로 이어진다).
  for (let r = Math.ceil(top / PIXEL_RATIO_STEP - 1e-6) - 1; r * PIXEL_RATIO_STEP >= bottom - 1e-6; r--) {
    out.push({ pixelRatio: r * PIXEL_RATIO_STEP, msaa: q.msaaReduced });
  }
  return out;
}

/** 흐려 보이는 첫 단계(1배 밑, 화면 배율이 1배보다 작으면 그 밑). 없으면 단계 수. */
export function blurFrom(ladder: readonly RenderRung[]): number {
  const clear = Math.min(1, ladder[0]!.pixelRatio);
  const i = ladder.findIndex((r) => r.pixelRatio < clear);
  return i < 0 ? ladder.length : i;
}
