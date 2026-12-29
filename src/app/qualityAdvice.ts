import type { QualityLevel } from '../render/core/quality';
import type { PerfCheck } from './launchParams';
import type { PerfReading } from './perfProbe';

/**
 * 출발 전 품질 안내(순수 로직): 플레이어가 보는 것을 잰다 — 조용한 메뉴 프레임의 rAF 간격 평균(src/app/perfProbe.ts)을
 * 목표 주기 T = max(화면 주기, 16.7ms)에 견준다. 기준은 이렇게 정했다.
 * - GPU 타이머(EXT_disjoint_timer_query)는 쓰지 않는다: ANGLE-Metal 측정에서 타이머 12ms인데 실제 프레임 간격은 4.5ms였다
 *   — 겹쳐 도는 프레임 때문에 경과 시간이 비용이 아니다(윈도우는 확인할 수 없다).
 * - 화면 주기에 견준다(src/app/framePeriod.ts): 절전 모드의 30fps 상한·50Hz 화면·4K 30Hz 모니터처럼 상한에 묶인 빠른 PC는
 *   간격이 길어도 T가 그만큼 길어 묻지 않는다. 60Hz보다 빠른 화면(75·85·120Hz)은 T = 16.7(60fps면 충분하다).
 * - 평균 ≥ 1.25 × T면 느리다: 60Hz 이상 화면에서는 평균 20.8ms = 메뉴 약 48fps 미만, 주사율과 상관없이 같다.
 *   60Hz에서는 옛 규칙(16.7 · 33.3만 나오므로 놓친 프레임 25% = 평균 0.75 × 16.7 + 0.25 × 33.3 = 20.8)과 같고,
 *   75·85Hz에서 60fps로 도는 PC(13.3 · 26.7 섞여 평균 16.7)를 '놓친 프레임'으로 세어 잘못 묻던 것이 없어진다.
 *   이만큼 느리면 레이스(메뉴보다 약 15% 무겁다)는 약 42fps 미만이라 중간으로는 60fps에 못 미치므로 늘 낮음을 권한다.
 * - 해상도 자동 조절이 먼저 나선다(느리면 MSAA·해상도를 내린다). 단계가 자리 잡은 뒤에만 재므로, 그래도 느리면 이미 맨 아래 단계다.
 * - 경계 PC(메뉴 약 48~60fps)는 일부러 묻지 않는다: 빠른 PC에 잘못 묻는 것이 가장 피할 일이다.
 */
export const ADVICE = {
  /** 평균 간격이 목표 주기의 이만큼 배 이상이면 느린 PC(60Hz 이상 화면에서 메뉴 약 48fps 미만). */
  slowFactor: 1.25,
  /** 다 재지 못했으면 한 장 값이 목표 주기의 이만큼 배 이상일 때만 확실히 느린 PC(surelySlow). */
  sureFactor: 2,
} as const;

/** 목표 주기의 하한(ms): 120Hz 화면이라도 60fps면 느린 것이 아니다. */
const MIN_TARGET_MS = 1000 / 60;

/** 목표 주기 T(ms) = max(화면 주기, 16.7). 화면 주기를 모르면 Infinity(느리다고 하지 않는다). */
export function targetMs(periodMs: number): number {
  return Number.isFinite(periodMs) && periodMs > 0 ? Math.max(periodMs, MIN_TARGET_MS) : Infinity;
}

/** 낮출 단계(필요 없으면 undefined): 느리면 낮음. 이미 낮음이면 묻지 않는다. */
export function recommendQuality(current: QualityLevel, r: PerfReading): QualityLevel | undefined {
  if (current === 'low') return undefined;
  return r.meanMs >= ADVICE.slowFactor * targetMs(r.periodMs) ? 'low' : undefined;
}

/** 이보다 느린 화면은 없다고 본다(ms). 화면 주기는 첫 화면을 짓느라 바쁜 동안 재므로 0.1초로 잘못 재기도 한다. */
const SLOWEST_SCREEN_MS = 1000 / 30;

/**
 * 다 재지 못했어도 확실히 느린가: frameMs = 장면 한 장을 그리고 GPU가 끝낼 때까지 걸린 시간(frameCost.ts). 처음 온 사람은 대개 다 재기 전에 출발한다 —
 * 느린 PC일수록 첫 화면이 천천히 밝아지고 하늘 사진을 올리는 데도 오래 걸려, 재기가 끝나는 데 10초쯤 든다.
 * 프레임 간격을 잠깐 보고 정하지 않는 까닭: 받아 온 차와 하늘을 짓는 동안에는 CPU만 느린 PC도 간격이 0.1~0.2초로 벌어진다. 한 장 값은 그렇지 않다 —
 * 빠른 맥 10ms · CPU를 6배 늦춘 맥 16ms · 30fps 흉내 35ms · 12fps 흉내 76ms(2026-12-29에 잼).
 */
export const surelySlow = (frameMs: number, periodMs: number): boolean => frameMs >= ADVICE.sureFactor * targetMs(Math.min(periodMs, SLOWEST_SCREEN_MS));

export interface AdviceGate {
  /** 메뉴로 시작했다(주소로 바로 달리거나 '바로 출발'로 다시 열린 실행은 아니다). */
  menu: boolean;
  perfCheck: PerfCheck;
  /** 주소에 quality가 있다(시험·측정). */
  urlQuality: boolean;
  /** 이미 답했거나 설정에서 품질을 직접 골랐다(저장 settings.qualityCheck). */
  answered: boolean;
  /** 이번 실행의 품질. */
  current: QualityLevel;
  /**
   * 고른 품질을 적용할 수 있다(저장소에 남는다, save.persistent). 품질은 다시 열어야 바뀌므로 저장소를 아예 못 쓰면
   * (사이트 데이터 차단 등) 낮추라고 물어도 적용할 길이 없다 → 묻지 않는다.
   */
  canApply: boolean;
  /** rAF 시각이 화면 갱신에 맞춰 찍힌다(vsyncTimestamps): 아니면 화면 주기를 믿을 수 없어 재지도 묻지도 않는다. */
  vsyncClock: boolean;
}

/** 이번 실행에서 재고 물어볼 수 있는가. */
export function mayAsk(g: AdviceGate): boolean {
  return g.menu && g.perfCheck !== 'off' && !g.urlQuality && !g.answered && g.current !== 'low' && g.canApply && g.vsyncClock;
}

/**
 * rAF 시각이 화면 갱신에 맞춰 찍히는 브라우저인가(크로미움 계열·파이어폭스). 사파리(WebKit)는 렌더링 갱신이 실제로 돈 시각이라
 * 늦은 프레임 뒤 간격이 한 주기보다 짧게 찍혀 화면 주기를 짧게 볼 수 있다 → 저전력 모드(30fps)의 빠른 맥을 느리다고 잘못 볼 수 있어 묻지 않는다.
 * (헤드리스 WebKit 실측: 주기를 52~54ms로 잡아 판정이 사실상 꺼진다 — 느린 맥은 놓치지만 빠른 맥을 잘못 묻는 일은 없게 아예 끈다.)
 */
export function vsyncTimestamps(userAgent: string): boolean {
  return !isSafari(userAgent);
}

/** 사파리(WebKit)인가. 크로미움 계열도 AppleWebKit이라 적으므로 그것들을 뺀다. */
export function isSafari(userAgent: string): boolean {
  return /AppleWebKit/.test(userAgent) && !/Chrome|Chromium|CriOS|Edg/.test(userAgent);
}

/** 출발할 때 권할 단계(없으면 바로 출발). 덜 쟀으면(measured 없음) 확실히 느릴 때(sure — surelySlow)만 묻는다. */
export function adviseQuality(g: AdviceGate, measured: PerfReading | undefined, sure = false): QualityLevel | undefined {
  if (!mayAsk(g)) return undefined;
  if (g.perfCheck === 'slow') return 'low';
  if (measured) return recommendQuality(g.current, measured);
  return sure ? 'low' : undefined;
}

/** 설정에서 나올 때(App). */
export interface QualityPick {
  /** 설정에 남은 품질과 지금 도는 품질. */
  chosen: QualityLevel;
  current: QualityLevel;
  /** AdviceGate와 같다. */
  urlQuality: boolean;
  canApply: boolean;
  /** 친구 방에 있다. */
  inRoom: boolean;
}

/** 고른 품질을 적용하려고 페이지를 다시 여는가: 품질은 시작할 때 고정이다. 다시 열어도 적용되지 않거나 친구들이 기다리면 열지 않는다. */
export const reopensFor = (p: QualityPick): boolean => p.chosen !== p.current && !p.urlQuality && p.canApply && !p.inRoom;

export interface QualityApply {
  /** 다시 열어 적용한다(false면 다시 열지 않고 지금 품질로 바로 출발). */
  reload: boolean;
  /** 저장 데이터(적어도 이번 실행의 메모리)에 남길 품질: 다시 열지 않으면 지금 도는 품질 그대로. */
  quality: QualityLevel;
}

/**
 * 고른 품질을 적용하는 방법(saved = 고른 품질을 저장소에 썼다): 품질은 시작할 때 고정이라(셰이더 재컴파일 방지) 다시 열어야 바뀐다.
 * 쓰지 못했으면 다시 열어도 남지 않으므로(옛 품질로 열려 또 묻는다) 다시 열지 않고 지금 품질로 바로 출발한다.
 */
export function planQualityApply(chosen: QualityLevel, current: QualityLevel, saved: boolean): QualityApply {
  return saved ? { reload: true, quality: chosen } : { reload: false, quality: current };
}
