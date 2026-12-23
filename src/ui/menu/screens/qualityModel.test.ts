import { describe, expect, it } from 'vitest';
import { qualityPromptText } from './qualityModel';

describe('qualityPromptText', () => {
  it('높음 → 중간', () => {
    expect(qualityPromptText('high', 'medium')).toEqual({
      title: '그래픽 품질',
      lines: ['이 PC에서는 ‘높음’으로 달리면 화면이 끊길 수 있습니다.', '‘중간’으로 바꾸면 더 부드럽게 달립니다.'],
      note: '설정에서 언제든 다시 바꿀 수 있습니다.',
      lower: '중간으로 바꾸고 출발',
      keep: '그대로 출발',
    });
  });
  it('중간 → 낮음', () => {
    const t = qualityPromptText('medium', 'low');
    expect(t.lines[0]).toBe('이 PC에서는 ‘중간’으로 달리면 화면이 끊길 수 있습니다.');
    expect(t.lines[1]).toBe('‘낮음’으로 바꾸면 더 부드럽게 달립니다.');
    expect(t.lower).toBe('낮음으로 바꾸고 출발');
  });
});

describe('친구 방에서', () => {
  it('출발하는 것이 아니므로 버튼이 출발을 말하지 않는다. 나머지는 같다', () => {
    const { lower, keep, ...rest } = qualityPromptText('high', 'low', true);
    expect([lower, keep]).toEqual(['낮음으로 바꾸기', '그대로 두기']);
    const { lower: _, keep: __, ...solo } = qualityPromptText('high', 'low');
    expect(rest).toEqual(solo);
  });
});
