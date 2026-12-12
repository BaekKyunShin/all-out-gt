import { describe, expect, it } from 'vitest';
import { trackKm } from './tracklen';

describe('트랙 카드 길이(km)', () => {
  it('게임 트랙 데이터로 잰 소수 첫째 자리 km', () => {
    expect(trackKm('coast')).toMatch(/^\d+\.\d$/);
    expect(trackKm('city')).toMatch(/^\d+\.\d$/);
    expect(() => trackKm('proving')).toThrow();
  });
});
