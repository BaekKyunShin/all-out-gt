import { describe, expect, it } from 'vitest';
import { CARS } from '../../data/cars';
import { canDrive } from '../../online/room/protocol';
import { aiClassOf, capLabel, CLASS_CAPS, classesUpTo, classCapOf, isOverCap } from './classLimit';

describe('방의 차 등급 제한', () => {
  it('고를 수 있는 것은 셋이다: 제한 없음 · A 이하 · B 이하(S 이하는 제한 없음과 같다)', () => {
    expect(CLASS_CAPS).toEqual([null, 'A', 'B']);
  });

  it('상한 → 방에 보내는 등급 목록(높은 것부터)', () => {
    expect(classesUpTo('A')).toEqual(['A', 'B']);
    expect(classesUpTo('B')).toEqual(['B']);
    for (const none of [null, 'S'] as const) expect(classesUpTo(none)).toBeNull();
  });

  it('목록 → 상한(차례와 모르는 등급은 보지 않는다)', () => {
    for (const cap of CLASS_CAPS) expect(classCapOf(classesUpTo(cap))).toBe(cap);
    expect(classCapOf(['B', 'A'])).toBe('A');
    expect(classCapOf(['x', 'B'])).toBe('B');
    for (const all of [['S', 'A', 'B'], ['x']]) expect(classCapOf(all)).toBeNull();
  });

  it('A 이하면 S만 못 고르고, B 이하면 B만 고른다', () => {
    const open = (classes: readonly string[] | null): string => [...new Set(CARS.filter((c) => canDrive(classes, c.carClass)).map((c) => c.carClass))].sort().join('');
    expect(CLASS_CAPS.map((cap) => open(classesUpTo(cap)))).toEqual(['ABS', 'AB', 'B']);
  });

  it('상한을 넘는 등급: 제한이 없으면 없다', () => {
    expect(CLASS_CAPS.map((cap) => (['S', 'A', 'B'] as const).filter((c) => isOverCap(cap, c)).join(''))).toEqual(['', 'S', 'SA']);
  });

  it('상한의 이름', () => {
    expect([capLabel('A'), capLabel('B')]).toEqual(['A 등급 이하', 'B 등급만']);
  });

  it('대기실의 AI 등급: 방장 차의 등급, 그 차가 제한에 걸리면 고를 수 있는 가장 높은 등급', () => {
    expect(aiClassOf(null, 'S')).toBe('S');
    expect(aiClassOf(['A', 'B'], 'B')).toBe('B');
    expect(aiClassOf(['A', 'B'], 'S')).toBe('A');
    expect(aiClassOf(['B', 'A'], 'S')).toBe('A');
    expect(aiClassOf(['B'], 'A')).toBe('B');
  });
});
