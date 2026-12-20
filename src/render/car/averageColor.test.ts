import { describe, expect, it } from 'vitest';
import { averageColor } from './averageColor';

/** 작은 텍스처 픽셀(sRGB 8비트 RGBA). */
const px = (rgba: number[]): { w: number; h: number; data: Uint8ClampedArray } => ({ w: rgba.length / 4, h: 1, data: new Uint8ClampedArray(rgba) });

describe('averageColor — 텍스처 평균색(선형)', () => {
  it('픽셀 평균을 sRGB → 선형으로', () => {
    const c = averageColor(px([255, 0, 0, 255, 255, 0, 0, 255]));
    expect([c.r, c.g, c.b]).toEqual([1, 0, 0]);
    const grey = averageColor(px([128, 128, 128, 255]));
    expect(grey.r).toBeCloseTo(0.2158, 3); // sRGB 128 → 선형 약 0.216
  });

  it('같은 픽셀 배열은 한 번만 센다 — 차 부품마다 같은 텍스처를 다시 세지 않는다(AI 차 짓기 119ms 낭비, 2026-12-20 측정)', () => {
    const a = px([0, 0, 255, 255]);
    expect(averageColor(a).b).toBe(1);
    a.data[2] = 0; // 같은 배열을 바꿔도(실제로는 바뀌지 않는다) 처음 센 값을 돌려준다 = 다시 세지 않았다
    expect(averageColor(a).b).toBe(1);
    expect(averageColor({ ...a }).b).toBe(1); // 열쇠는 배열 자체
  });

  it('돌려준 색을 바꿔도 다음 답은 그대로(복사본을 준다)', () => {
    const a = px([0, 255, 0, 255]);
    averageColor(a).setRGB(0, 0, 0);
    expect(averageColor(a).g).toBe(1);
  });
});
