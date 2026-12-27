import { describe, expect, it } from 'vitest';
import { defaultSave } from '../save/store';
import { OUTPUT_TRIM, REFERENCE_VOLUME, volumeGain, volumeStages } from './volume';

const db = (x: number): number => 20 * Math.log10(x);

describe('소리 크기 설정 → 출력 배수', () => {
  it('0이면 무음, 기준(보통 = 저장 기본값)은 다듬어 둔 소리 그대로(1배)', () => {
    expect(volumeGain(0)).toBe(0);
    expect(REFERENCE_VOLUME).toBe(defaultSave().settings.volume);
    expect(volumeGain(REFERENCE_VOLUME)).toBe(1);
  });

  it('단계마다 뚜렷이 다르게 들린다: 작게는 10dB 넘게 작고, 크게는 3dB 넘게 크다', () => {
    expect(db(volumeGain(0.4))).toBeLessThan(-10);
    expect(db(volumeGain(1))).toBeGreaterThan(3);
    expect(db(volumeGain(1))).toBeLessThan(6);
  });

  it('단조 증가하고, 범위를 벗어난 값·숫자가 아닌 값은 범위 안으로 본다', () => {
    let prev = -1;
    for (let v = 0; v <= 1.0001; v += 0.05) {
      const g = volumeGain(v);
      expect(g).toBeGreaterThan(prev);
      prev = g;
    }
    expect(volumeGain(-1)).toBe(0);
    expect(volumeGain(5)).toBe(volumeGain(1));
    expect(volumeGain(Number.NaN)).toBe(1);
  });
});

describe('배수를 어디에 거는가', () => {
  it('줄일 때는 맨 끝에서(다듬은 소리 그대로 작게), 키울 때는 컴프레서 앞에서(출력이 넘치지 않게)', () => {
    expect(volumeStages(0)).toEqual({ drive: 1, output: 0 });
    expect(volumeStages(0.4)).toEqual({ drive: 1, output: volumeGain(0.4) * OUTPUT_TRIM });
    expect(volumeStages(REFERENCE_VOLUME)).toEqual({ drive: 1, output: OUTPUT_TRIM });
    expect(volumeStages(1)).toEqual({ drive: volumeGain(1), output: OUTPUT_TRIM });
  });

  it('맨 끝에서 모든 단계를 약 18dB 줄여 둔다(맥 소리를 1로 해도 크다는 의견에 0.5 → 그 40% → 다시 그 60%)', () => {
    expect(OUTPUT_TRIM).toBeCloseTo(0.5 * 0.4 * 0.6, 10);
    expect(db(OUTPUT_TRIM)).toBeCloseTo(-18.4, 1);
    expect(db(volumeStages(REFERENCE_VOLUME).output)).toBeCloseTo(-18.4, 1);
  });

  it('맨 끝 배수는 줄여 둔 크기를 넘지 않는다(클리퍼가 막아 둔 상한을 다시 넘기지 않는다)', () => {
    for (let v = 0; v <= 1; v += 0.1) expect(volumeStages(v).output).toBeLessThanOrEqual(OUTPUT_TRIM);
  });
});
