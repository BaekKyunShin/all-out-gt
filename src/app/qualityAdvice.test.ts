import { describe, expect, it } from 'vitest';
import type { QualityLevel } from '../render/core/quality';
import { PerfProbe, median, type PerfReading } from './perfProbe';
import { ADVICE, adviseQuality, mayAsk, planQualityApply, recommendQuality, reopensFor, surelySlow, targetMs, vsyncTimestamps, type AdviceGate } from './qualityAdvice';

const HZ60 = 1000 / 60;

/** 화면 주기(ms)에서 이 간격 무늬로 돈 메뉴 표본(무늬 그대로의 평균·중앙값 — 표본기의 4초 끊는 자리와 무관하게). */
function reading(periodMs: number, pattern: readonly number[]): PerfReading {
  return { meanMs: pattern.reduce((a, b) => a + b, 0) / pattern.length, medianMs: median(pattern), periodMs, seconds: 4 };
}

const judge = (period: number, pattern: readonly number[], current: QualityLevel = 'high') => recommendQuality(current, reading(period, pattern));

/** 표본기(PerfProbe)에 이 무늬를 되풀이해 넣고 다 모은 값. */
function measure(period: number, pattern: readonly number[]): PerfReading {
  const p = new PerfProbe(period);
  for (let i = 0; !p.complete && i < 10_000; i++) p.tick(pattern[i % pattern.length]!, true);
  return p.reading()!;
}

const repeat = (value: number, n: number): number[] => Array.from({ length: n }, () => value);

describe('targetMs — 목표 주기 T = max(화면 주기, 60fps 한 프레임)', () => {
  it('120Hz·75Hz 화면이라도 16.7, 50Hz는 20, 30fps 상한은 33.3', () => {
    expect(targetMs(8.33)).toBeCloseTo(HZ60, 5);
    expect(targetMs(13.3)).toBeCloseTo(HZ60, 5);
    expect(targetMs(20)).toBe(20);
    expect(targetMs(33.3)).toBe(33.3);
  });
  it('화면 주기를 모르면(Infinity·NaN·0) Infinity', () => {
    for (const p of [Infinity, NaN, 0, -1]) expect(targetMs(p)).toBe(Infinity);
  });
});

describe('recommendQuality — 평균 간격이 목표 주기의 1.25배 이상이면 낮음', () => {
  it('경계: 평균 ≥ 1.25 × T', () => {
    expect(ADVICE.slowFactor).toBe(1.25);
    expect(recommendQuality('high', { meanMs: 20.9, medianMs: 16.7, periodMs: HZ60, seconds: 4 })).toBe('low');
    expect(recommendQuality('high', { meanMs: 20.7, medianMs: 16.7, periodMs: HZ60, seconds: 4 })).toBeUndefined();
  });

  it('60Hz: 늘 16.7 → 묻지 않는다', () => {
    expect(judge(HZ60, [16.7])).toBeUndefined();
  });
  it('60Hz: 25%가 33.3(옛 규칙의 경계, 평균 20.8 ≈ 48fps) → 낮음', () => {
    expect(judge(HZ60, [33.3, 16.7, 16.7, 16.7])).toBe('low');
  });
  it('60Hz: 10%만 놓친다(경계 PC) → 묻지 않는다', () => {
    expect(judge(HZ60, [...repeat(16.7, 9), 33.3])).toBeUndefined();
  });
  it('60Hz: 늘 30fps · 40%가 33.3 → 낮음', () => {
    expect(judge(HZ60, [33.3])).toBe('low');
    expect(judge(HZ60, [16.7, 33.3, 16.7, 33.3, 16.7])).toBe('low');
  });
  it('30fps로 묶인 화면(절전 모드·4K 30Hz): 늘 33.3인 빠른 PC → 묻지 않는다', () => {
    expect(judge(33.3, [33.3])).toBeUndefined();
  });
  it('30fps로 묶인 화면: 40%가 66.7(15fps)인 느린 PC → 낮음', () => {
    expect(judge(33.3, [33.3, 66.7, 33.3, 66.7, 33.3])).toBe('low');
  });
  it('50Hz 화면: 늘 20인 빠른 PC → 묻지 않는다', () => {
    expect(judge(20, [20])).toBeUndefined();
  });
  it('75Hz 화면(13.3): 60fps(13.3·26.7 섞여 평균 16.7) → 묻지 않는다', () => {
    expect(judge(13.3, [26.7, 13.3, 13.3, 13.3])).toBeUndefined();
  });
  it('75Hz 화면: 약 45fps(평균 22.2) → 낮음', () => {
    expect(judge(13.3, [26.7, 26.7, 13.3])).toBe('low');
  });
  it('85Hz 화면(11.8): 60fps(11.8·23.5 섞임) → 묻지 않는다', () => {
    expect(judge(11.76, [23.5, 11.76, 23.5, 11.76, 11.76])).toBeUndefined();
  });
  it('120Hz 화면: 약 100fps(8.3·16.7 섞임) → 묻지 않는다', () => {
    expect(judge(8.33, [8.33, 8.33, 8.33, 16.7])).toBeUndefined();
  });
  it('화면 주기를 모르면 느려도 묻지 않는다', () => {
    expect(judge(Infinity, [80])).toBeUndefined();
  });
  it('지금 중간이어도 낮음을 권하고, 이미 낮음이면 묻지 않는다', () => {
    expect(judge(HZ60, [33.3], 'medium')).toBe('low');
    expect(judge(HZ60, [33.3], 'low')).toBeUndefined();
  });
  it('표본기로 잰 값으로도 같다', () => {
    expect(recommendQuality('high', measure(HZ60, [16.7]))).toBeUndefined();
    expect(recommendQuality('high', measure(HZ60, [33.3]))).toBe('low');
    expect(recommendQuality('high', measure(33.3, [33.3]))).toBeUndefined();
  });
});

describe('mayAsk / adviseQuality', () => {
  const gate: AdviceGate = { menu: true, perfCheck: 'auto', urlQuality: false, answered: false, current: 'high', canApply: true, vsyncClock: true };
  const slow = reading(HZ60, [33.3]);
  const fast = reading(HZ60, [16.7]);
  it('메뉴로 시작했고, 끄지 않았고, 주소로 품질을 정하지 않았고, 답한 적 없고, 낮음이 아니고, 고른 품질을 저장할 수 있을 때만', () => {
    expect(mayAsk(gate)).toBe(true);
    expect(mayAsk({ ...gate, canApply: false })).toBe(false);
    expect(mayAsk({ ...gate, vsyncClock: false })).toBe(false);
    expect(mayAsk({ ...gate, menu: false })).toBe(false);
    expect(mayAsk({ ...gate, perfCheck: 'off' })).toBe(false);
    expect(mayAsk({ ...gate, urlQuality: true })).toBe(false);
    expect(mayAsk({ ...gate, answered: true })).toBe(false);
    expect(mayAsk({ ...gate, current: 'low' })).toBe(false);
  });
  it('덜 쟀으면 묻지 않는다', () => {
    expect(adviseQuality(gate, undefined)).toBeUndefined();
    expect(adviseQuality(gate, slow)).toBe('low');
    expect(adviseQuality(gate, fast)).toBeUndefined();
  });
  it('서둘러 출발해 다 재지 못했어도 확실히 느리면 묻는다. 다 쟀으면 그 값이 먼저다', () => {
    expect(adviseQuality(gate, undefined, true)).toBe('low');
    expect(adviseQuality(gate, undefined, false)).toBeUndefined();
    expect(adviseQuality(gate, fast, true)).toBeUndefined();
    expect(adviseQuality({ ...gate, answered: true }, undefined, true)).toBeUndefined();
  });
  it('물어볼 수 없는 실행이면 느려도 묻지 않는다', () => {
    expect(adviseQuality({ ...gate, answered: true }, slow)).toBeUndefined();
    expect(adviseQuality({ ...gate, canApply: false }, slow)).toBeUndefined();
  });
  it('perfcheck=slow(시험): 재지 않고 낮음을 권한다', () => {
    expect(adviseQuality({ ...gate, perfCheck: 'slow' }, undefined)).toBe('low');
    expect(adviseQuality({ ...gate, perfCheck: 'slow', answered: true }, undefined)).toBeUndefined();
    expect(adviseQuality({ ...gate, perfCheck: 'slow', canApply: false }, undefined)).toBeUndefined();
  });
});

/**
 * 처음 온 사람은 대개 타이틀 → 싱글 레이스 → 출발을 바로 누른다: 다 재기 전에 떠나, 느린 PC가 묻지 않은 채 「높음」으로 10fps를 달렸다.
 * 그래서 출발을 누른 그 자리에서 장면 한 장을 그리는 데 드는 시간을 잰다(frameCost).
 */
describe('surelySlow — 한 장을 그리는 데 드는 시간만 보고도 확실히 느린가', () => {
  it('목표 주기의 두 배(33ms)부터다', () => {
    // 2026-12-29에 잰 한 장 값: 12fps 흉내 76ms · 30fps 흉내 35ms
    for (const ms of [76, 35]) expect(surelySlow(ms, HZ60)).toBe(true);
    expect(surelySlow(33, HZ60)).toBe(false);
  });
  it('받아 온 것을 짓느라 간격이 벌어진 PC에는 묻지 않는다: 빠른 맥 10ms · CPU를 6배 늦춰도 16ms · 해상도 조절로 풀리는 4K 화면 13ms', () => {
    for (const ms of [10, 13, 16]) expect(surelySlow(ms, HZ60)).toBe(false);
  });
  it('30Hz 화면이나 상한이면 그만큼 느긋하게 보고, 주기를 모르거나 터무니없이 길게 쟀으면(시작하느라 바빴다) 30Hz로 친다', () => {
    for (const period of [1000 / 30, Infinity, 99.9]) expect([surelySlow(66, period), surelySlow(67, period)]).toEqual([false, true]);
  });
});

describe('planQualityApply — 고른 품질을 적용하는 방법', () => {
  it('저장했으면 다시 열어 고른 품질로', () => {
    expect(planQualityApply('low', 'high', true)).toEqual({ reload: true, quality: 'low' });
  });
  it('쓰다가 실패했으면(다시 열어도 남지 않는다) 다시 열지 않고 지금 품질로 바로 출발', () => {
    expect(planQualityApply('low', 'high', false)).toEqual({ reload: false, quality: 'high' });
    expect(planQualityApply('low', 'medium', false)).toEqual({ reload: false, quality: 'medium' });
  });
});

describe('reopensFor — 설정에서 나올 때 고른 품질을 적용하려고 다시 여는가', () => {
  const pick = { chosen: 'low', current: 'high', urlQuality: false, canApply: true, inRoom: false } as const;
  it('지금 도는 품질과 다를 때만: 바꿨다가 되돌려 놓았으면 그대로 나온다', () => {
    expect(reopensFor(pick)).toBe(true);
    expect(reopensFor({ ...pick, chosen: 'high' })).toBe(false);
  });
  it('다시 열어도 적용되지 않으면 열지 않는다: 주소가 품질을 정했거나 저장하지 못한다', () => {
    expect(reopensFor({ ...pick, urlQuality: true })).toBe(false);
    expect(reopensFor({ ...pick, canApply: false })).toBe(false);
  });
  it('친구 방에 있으면 다시 열지 않는다(친구들이 기다린다)', () => {
    expect(reopensFor({ ...pick, inRoom: true })).toBe(false);
  });
});

describe('vsyncTimestamps — rAF 시각이 화면 갱신에 맞춰 찍히는 브라우저인가', () => {
  it('크로미움 계열(크롬·엣지·웨일)·파이어폭스는 그렇다', () => {
    expect(vsyncTimestamps('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36')).toBe(true);
    expect(vsyncTimestamps('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0')).toBe(true);
    expect(vsyncTimestamps('Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:133.0) Gecko/20100101 Firefox/133.0')).toBe(true);
  });
  it('사파리(WebKit)는 아니다: 렌더링 갱신이 돈 시각이라 늦은 프레임 뒤 간격이 짧게 찍힌다', () => {
    expect(vsyncTimestamps('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15')).toBe(false);
  });
});
