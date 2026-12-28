import { describe, expect, it } from 'vitest';
import { isMac, isRetryCode, retryCodes, retryKeyLabel } from './platform';

describe('platform', () => {
  it('맥을 알아본다(userAgentData 우선, 없으면 platform)', () => {
    expect(isMac({ userAgentData: { platform: 'macOS' }, platform: '' })).toBe(true);
    expect(isMac({ userAgentData: { platform: 'Windows' }, platform: 'MacIntel' })).toBe(false);
    expect(isMac({ platform: 'MacIntel' })).toBe(true);
    expect(isMac({ platform: 'Win32' })).toBe(false);
    expect(isMac({ platform: 'iPhone' })).toBe(false);
    expect(isMac({})).toBe(false);
  });

  it('다시 시작 키캡: 맥은 delete(맥 자판의 Backspace 자리 글자), 그 밖은 Backspace', () => {
    expect(retryKeyLabel(true)).toBe('delete');
    expect(retryKeyLabel(false)).toBe('Backspace');
  });

  it('다시 시작 키: 맥은 delete라고 적힌 키 둘 다, 윈도우의 Delete(방향키 옆)는 받지 않는다', () => {
    expect(retryCodes(true)).toEqual(['Backspace', 'Delete']);
    expect(retryCodes(false)).toEqual(['Backspace']);
    expect(['Backspace', 'Delete', 'KeyR'].map((code) => isRetryCode(code, true))).toEqual([true, true, false]);
    expect(['Backspace', 'Delete', 'KeyR'].map((code) => isRetryCode(code, false))).toEqual([true, false, false]);
  });
});
