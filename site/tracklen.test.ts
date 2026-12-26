import { describe, expect, it } from 'vitest';
import { CIRCUITS, trackKm } from './tracklen';

describe('트랙 카드 길이(km)', () => {
  it('게임 트랙 데이터로 잰 소수 첫째 자리 km', () => {
    expect(CIRCUITS.map((t) => t.id)).toEqual(['coast', 'canyon', 'alpine', 'city']);
    expect(CIRCUITS.map((t) => trackKm(t.id))).toEqual(['3.5', '3.8', '3.7', '3.3']);
    expect(() => trackKm('proving')).toThrow();
  });
});
