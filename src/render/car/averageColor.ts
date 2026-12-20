import { Color } from 'three';

/** 텍스처 픽셀(작은 캔버스로 줄여 읽은 sRGB 8비트 RGBA). */
export interface Pixels {
  w: number;
  h: number;
  data: Uint8ClampedArray;
}

/** 픽셀 배열마다 센 평균색: 차 한 대의 여러 부품이 같은 텍스처를 쓰므로 한 번만 센다(AI 차 짓기에서 119ms 낭비 — 2026-12-20 측정). */
const cache = new WeakMap<Uint8ClampedArray, Color>();

/** 텍스처 평균색(선형). 돌려준 색은 복사본이다. */
export function averageColor(px: Pixels): Color {
  let c = cache.get(px.data);
  if (!c) {
    let r = 0;
    let g = 0;
    let b = 0;
    const d = px.data;
    for (let i = 0; i < d.length; i += 4) {
      r += d[i]!;
      g += d[i + 1]!;
      b += d[i + 2]!;
    }
    const n = d.length / 4;
    c = new Color().setRGB(r / n / 255, g / n / 255, b / n / 255).convertSRGBToLinear();
    cache.set(px.data, c);
  }
  return c.clone();
}
