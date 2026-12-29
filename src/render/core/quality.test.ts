import { describe, expect, it } from 'vitest';
import { QUALITY_LEVELS, blurFrom, qualitySettings, renderLadder } from './quality';

describe('qualitySettings', () => {
  it('단계가 높을수록 MSAA·그림자·픽셀 비율이 커진다', () => {
    const [low, mid, high] = QUALITY_LEVELS.map((l) => qualitySettings(l));
    expect(low!.msaa).toBe(0);
    expect(mid!.msaa).toBe(2);
    expect(high!.msaa).toBe(4);
    expect(low!.shadowMapSize).toBeLessThan(mid!.shadowMapSize);
    expect(mid!.shadowMapSize).toBeLessThanOrEqual(high!.shadowMapSize);
    expect(low!.maxPixelRatio).toBeLessThan(high!.maxPixelRatio);
    expect(low!.maxParticles).toBeLessThan(high!.maxParticles);
  });

  it('모르는 값이나 빈 값은 높음으로 처리한다', () => {
    expect(qualitySettings(undefined).level).toBe('high');
    expect(qualitySettings('ultra').level).toBe('high');
  });

  it('반환값을 고쳐도 원본 표가 바뀌지 않는다', () => {
    const a = qualitySettings('low');
    a.msaa = 8;
    expect(qualitySettings('low').msaa).toBe(0);
  });
});

describe('앰비언트 오클루전', () => {
  it('낮음에서는 끄고, 중간·높음에서는 켠다', () => {
    expect(qualitySettings('low').ao).toBe(false);
    expect(qualitySettings('medium').ao).toBe(true);
    expect(qualitySettings('high').ao).toBe(true);
  });

  it('AO는 반 해상도로 계산한다(깊이 맞춰 키우면 전체 해상도와 눈으로 구분되지 않는다)', () => {
    expect(qualitySettings('medium').aoHalfRes).toBe(true);
    expect(qualitySettings('high').aoHalfRes).toBe(true);
  });
});

describe('renderLadder(해상도 자동 조절 단계)', () => {
  const rungs = (level: string, dpr: number): string[] => renderLadder(qualitySettings(level), dpr).map((r) => `${r.pixelRatio}/${r.msaa}`);

  it('높음·레티나: 맨 위는 원래 화질(1.5배·MSAA 4), MSAA를 먼저 2로 낮춘 뒤 0.125씩 1배까지', () => {
    expect(rungs('high', 2)).toEqual(['1.5/4', '1.5/2', '1.375/2', '1.25/2', '1.125/2', '1/2']);
  });

  it('중간·레티나: 1.25배에서 1배까지', () => {
    expect(rungs('medium', 2)).toEqual(['1.25/2', '1.125/2', '1/2']);
  });

  it('낮음은 1배에서 절반까지: 내장 그래픽 노트북은 낮음으로도 버겁고, 거기서 남은 지렛대는 화소 수뿐이다(그리는 시간의 60%)', () => {
    expect(rungs('low', 1)).toEqual(['1/0', '0.875/0', '0.75/0', '0.625/0', '0.5/0']);
    expect(rungs('low', 2)).toEqual(rungs('low', 1));
  });

  it('화면 배율보다 크게 그리지 않고, 높음과 중간은 1배 밑으로 내리지 않는다(흐려지기 전에 낮음을 권한다)', () => {
    expect(rungs('medium', 1)).toEqual(['1/2']);
    expect(rungs('high', 1)).toEqual(['1/4', '1/2']);
    expect(rungs('high', 1.25)).toEqual(['1.25/4', '1.25/2', '1.125/2', '1/2']);
    expect(rungs('high', 1.1)).toEqual(['1.1/4', '1.1/2', '1/2']);
    expect(rungs('high', 3)).toEqual(rungs('high', 2));
  });

  it('화면 배율을 모르면(0·NaN) 1배로 본다', () => {
    expect(rungs('high', 0)).toEqual(['1/4', '1/2']);
    expect(rungs('high', Number.NaN)).toEqual(['1/4', '1/2']);
  });

  it('흐린 단계(blurFrom)는 1배 밑부터다: 낮음에만 있고, 높음 · 중간에는 없다(단계 수와 같다)', () => {
    const from = (level: string, dpr: number): number => blurFrom(renderLadder(qualitySettings(level), dpr));
    expect([from('low', 1), from('low', 2)]).toEqual([1, 1]);
    for (const level of ['medium', 'high']) for (const dpr of [1, 1.25, 2]) expect(from(level, dpr)).toBe(rungs(level, dpr).length);
    // 브라우저를 80%로 줄여 보는 화면: 맨 위가 0.8배다
    expect(from('low', 0.8)).toBe(1);
    expect(from('high', 0.8)).toBe(rungs('high', 0.8).length);
  });

  it('위 단계일수록 그리는 양(픽셀 × 표본)이 줄지 않는다', () => {
    for (const level of QUALITY_LEVELS)
      for (const dpr of [1, 1.25, 2]) {
        const cost = renderLadder(qualitySettings(level), dpr).map((r) => r.pixelRatio ** 2 * Math.max(1, r.msaa));
        for (let i = 1; i < cost.length; i++) expect(cost[i]).toBeLessThan(cost[i - 1]!);
      }
  });
});
