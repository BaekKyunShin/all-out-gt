import { describe, expect, it } from 'vitest';
import { classifyDevice } from './device';

const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15';
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
const ANDROID = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Mobile Safari/537.36';
const ANDROID_TAB = 'Mozilla/5.0 (Linux; Android 14; SM-X710) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36';

describe('classifyDevice', () => {
  it('마우스가 있는 컴퓨터는 바로 플레이', () => {
    expect(classifyDevice({ coarse: false, anyFine: true, userAgent: MAC }).canPlay).toBe(true);
  });
  it('휴대폰은 터치 신호가 없어도 UA로 막는다', () => {
    expect(classifyDevice({ coarse: true, anyFine: false, userAgent: IPHONE }).canPlay).toBe(false);
    expect(classifyDevice({ coarse: false, anyFine: true, userAgent: ANDROID }).canPlay).toBe(false);
  });
  it('터치만 있는 태블릿은 막고, 트랙패드를 붙인 아이패드(데스크톱 UA)는 컴퓨터로 본다', () => {
    expect(classifyDevice({ coarse: true, anyFine: false, userAgent: ANDROID_TAB }).canPlay).toBe(false);
    expect(classifyDevice({ coarse: true, anyFine: true, userAgent: MAC }).canPlay).toBe(true);
  });
  it('데이터 절약·느린 연결이면 미리 받지 않는다', () => {
    expect(classifyDevice({ coarse: false, anyFine: true, userAgent: MAC, saveData: true }).saveData).toBe(true);
    expect(classifyDevice({ coarse: false, anyFine: true, userAgent: MAC, effectiveType: '3g' }).saveData).toBe(true);
    expect(classifyDevice({ coarse: false, anyFine: true, userAgent: MAC, effectiveType: 'slow-2g' }).saveData).toBe(true);
    expect(classifyDevice({ coarse: false, anyFine: true, userAgent: MAC, effectiveType: '4g' }).saveData).toBe(false);
  });
});
