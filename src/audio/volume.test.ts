import { describe, expect, it } from 'vitest';
import { defaultSave } from '../save/store';
import { VOLUME_CHOICES } from '../ui/menu/model';
import { outputGain, REFERENCE_VOLUME } from './volume';

/** 2026-12-27까지 공개돼 있던 「보통」의 배수. 단계의 크기는 사용자가 이것을 100으로 놓고 정했다. */
const BEFORE = 0.2;

describe('소리 크기 설정 → 맨 끝에 거는 배수', () => {
  it('고를 수 있는 네 단계는 사용자가 정한 크기다: 끔 0 · 작게 30 · 보통 90 · 크게 140(예전 보통 = 100)', () => {
    const levels = VOLUME_CHOICES.map((c) => [c.label, Math.round((outputGain(c.value) / BEFORE) * 1000) / 10]);
    expect(levels).toEqual([['끔', 0], ['작게', 30], ['보통', 90], ['크게', 140]]);
  });

  it('저장 기본값은 보통이다', () => {
    expect(REFERENCE_VOLUME).toBe(defaultSave().settings.volume);
    expect(VOLUME_CHOICES.find((c) => c.value === REFERENCE_VOLUME)!.label).toBe('보통');
  });

  it('단조 증가하고, 범위를 벗어난 값·숫자가 아닌 값은 범위 안으로 본다', () => {
    let prev = -1;
    for (let i = 0; i <= 20; i++) {
      const g = outputGain(i / 20);
      expect(g).toBeGreaterThan(prev);
      prev = g;
    }
    expect(outputGain(-1)).toBe(0);
    expect(outputGain(5)).toBe(outputGain(1));
    expect(outputGain(Number.NaN)).toBe(outputGain(REFERENCE_VOLUME));
  });

  it('가장 크게 해도 1을 넘지 않는다(클리퍼가 막아 둔 상한을 다시 넘기지 않아 찢어지지 않는다)', () => {
    expect(outputGain(1)).toBeLessThan(1);
  });
});
