/**
 * 작은 차 그림(썸네일)의 차체에 색 입히기 — 색마다 새로 굽지 않는다.
 *
 * 굽는 장면은 도장 색에 대해 선형이다: 화소의 빛 = 비친 빛(도장이 검정이어도 남는 반사) + 도장 색 × 받는 빛. 차마다 검은 도장과 하얀 도장으로 한 번씩
 * 구우면 두 빛이 나오고(둘 다 무채색이라 회색 한 층씩), 거기에 고른 색을 곱해 그림과 같은 톤 매핑을 거치면 그 색으로 구운 그림이 된다
 * (12종 × 8색을 실제로 구운 그림과 견주면 255 가운데 평균 1.8~3.3 차이). 받는 빛이 0인 화소(유리 · 바퀴 · 램프)는 칠하지 않는다 — 구워 둔 그림 그대로다.
 *
 * 순수 셈만 있고 가져오는 것이 없다: 굽는 스크립트(scripts/assets/car-thumbs.mjs — Node가 바로 읽는다)와 게임이 같은 부호를 쓴다.
 * 노출 · 대비 · 톤 매핑은 scripts/assets/carThumbBake.browser.js와 같아야 한다(carTint.test.ts가 구워 둔 그림과 견준다).
 */

/** 층에 담는 가장 센 빛(선형). 그보다 센 빛은 어차피 하얗다. */
const MAX_LIGHT = 4;
const GAMMA = 2.4;
const EXPOSURE = 1.1;
const CONTRAST = 1.12;
/** 구워 둔 그림의 채도. */
export const STOCK_SATURATION = 1.28;
/** 고른 색을 입힐 때의 채도: 더 진해야 색 견본과 같은 색으로 읽힌다(그림의 채도로는 바래 보인다). */
const SATURATION = 1.7;

/** 빛(선형) → 층의 한 바이트. 어두운 쪽을 촘촘히 담는다. */
export function encodeLight(v: number): number {
  return Math.round(255 * Math.min(1, Math.max(0, v / MAX_LIGHT)) ** (1 / GAMMA));
}

const LIGHT = Float64Array.from({ length: 256 }, (_, i) => MAX_LIGHT * (i / 255) ** GAMMA);

/** 두 층(비친 빛을 모두, 그다음 받는 빛을 모두)을 줄마다 왼쪽 이웃과의 차이로 바꾼다 — deflate가 잘 줄인다. */
export function packTint(layers: Uint8Array, width: number): Uint8Array {
  return layers.map((v, i) => v - (i % width ? layers[i - 1]! : 0));
}

export function unpackTint(packed: Uint8Array, width: number): Uint8Array {
  const layers = packed.slice();
  for (let i = 0; i < layers.length; i++) if (i % width) layers[i]! += layers[i - 1]!;
  return layers;
}

const toLinear = (v: number): number => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const toSrgb = (v: number): number => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);
const unit = (v: number): number => Math.min(1, Math.max(0, v));
const luma = (r: number, g: number, b: number): number => 0.2126 * r + 0.7152 * g + 0.0722 * b;

/** AgX의 한 채널(로그 → 곡선). */
function agxCurve(v: number): number {
  const x = unit((Math.log2(Math.max(v, 1e-10)) + 12.47393) / 16.5), x2 = x * x, x4 = x2 * x2;
  return 15.5 * x4 * x2 - 40.14 * x4 * x + 31.96 * x4 - 6.868 * x2 * x + 0.4298 * x2 + 0.1191 * x - 0.00232;
}

/** 선형 빛 → 화면 색(노출 → 대비 → AgX → 채도 → sRGB). 불투명한 화소 하나로 담는다(바이트 차례 RGBA). */
function tone(red: number, green: number, blue: number, saturation: number): number {
  const y = Math.max(luma(red, green, blue) * EXPOSURE, 1e-7), k = (EXPOSURE * 0.18 * (y / 0.18) ** CONTRAST) / y;
  const r = red * k, g = green * k, b = blue * k;
  // Rec.2020 → AgX 안쪽
  const r2 = 0.6274 * r + 0.3293 * g + 0.0433 * b, g2 = 0.0691 * r + 0.9195 * g + 0.0113 * b, b2 = 0.0164 * r + 0.088 * g + 0.8956 * b;
  const ri = agxCurve(0.856627153315983 * r2 + 0.0951212405381588 * g2 + 0.0482516061458583 * b2);
  const gi = agxCurve(0.137318972929847 * r2 + 0.761241990602591 * g2 + 0.101439036467562 * b2);
  const bi = agxCurve(0.11189821299995 * r2 + 0.0767994186031903 * g2 + 0.811302368396859 * b2);
  // 바깥쪽 → Rec.709
  const ro = Math.max(0, 1.1271005818144368 * ri - 0.11060664309660323 * gi - 0.016493938717834573 * bi) ** 2.2;
  const go = Math.max(0, -0.1413297634984383 * ri + 1.157823702216272 * gi - 0.016493938717834257 * bi) ** 2.2;
  const bo = Math.max(0, -0.14132976349843826 * ri - 0.11060664309660294 * gi + 1.2519364065950405 * bi) ** 2.2;
  const rs = unit(1.6605 * ro - 0.5876 * go - 0.0728 * bo) ** (1 / 2.2);
  const gs = unit(-0.1246 * ro + 1.1329 * go - 0.0083 * bo) ** (1 / 2.2);
  const bs = unit(-0.0182 * ro - 0.1006 * go + 1.1187 * bo) ** (1 / 2.2);
  const grey = luma(rs, gs, bs);
  const byte = (v: number): number => Math.round(255 * toSrgb(unit(grey + (v - grey) * saturation) ** 2.2));
  return ((255 << 24) | (byte(bs) << 16) | (byte(gs) << 8) | byte(rs)) >>> 0;
}

/**
 * 고른 색(0xRRGGBB)을 입힌 차체만의 그림(RGBA). 차체가 아닌 화소는 투명하다 — 구워 둔 그림 위에 얹는다.
 * 같은 빛의 화소가 많아 두 빛의 짝마다 한 번만 셈한다(한 장에 짝은 오천 개 안팎이다).
 */
export function tintPixels(layers: Uint8Array, paint: number, saturation = SATURATION): Uint8ClampedArray<ArrayBuffer> {
  const n = layers.length / 2, out = new Uint8ClampedArray(n * 4), px = new Uint32Array(out.buffer), known = new Uint32Array(0x10000);
  const r = toLinear((paint >> 16) / 255), g = toLinear(((paint >> 8) & 255) / 255), b = toLinear((paint & 255) / 255);
  for (let i = 0; i < n; i++) {
    const body = layers[n + i]!;
    if (body === 0) continue;
    const reflect = layers[i]!, key = (body << 8) | reflect;
    if (known[key] === 0) {
      const s = LIGHT[reflect]!, d = LIGHT[body]!;
      known[key] = tone(s + r * d, s + g * d, s + b * d, saturation);
    }
    px[i] = known[key]!;
  }
  return out;
}
