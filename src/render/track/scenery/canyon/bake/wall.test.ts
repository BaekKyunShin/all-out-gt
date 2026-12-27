import { describe, expect, it } from 'vitest';
import { WallPaint, type WallSpot } from './wall';
import { DecalField, placeDecals, type DecalKind, type WallPoint } from './decals';
import { pieceOf } from './photo';

const points: WallPoint[] = [];
for (let s = -100; s <= 100; s += 1.5) for (let y = -20; y <= 60; y += 1.5) points.push({ at: [s, y, 0], n: [0, 0, -1], t: Math.min(1, Math.max(0, y / 60)) });
/** 값이 1인(무늬 없는) 사진: 색은 바탕색에서만 온다. */
const flat = (wide: number): DecalKind[] => [0, 1, 2].map(() => ({ piece: pieceOf(new Float32Array(16 * 16 * 3).fill(1), 16, 16, wide, wide), from: 0, to: 1 }));
const layer = (wide: number): DecalField => new DecalField(placeDecals(points, flat(wide), 5), flat(wide));
const paint = new WallPaint({ broad: layer(40), close: layer(12), thin: layer(9) });
const at = (x: number, rel: number, more: Partial<WallSpot> = {}): number[] => {
  const out = [0, 0, 0];
  paint.color({ at: [x, rel, 0], n: [0, 0, -1], rel, cut: 0, texel: 0.1, ...more }, out);
  return out;
};
const mean = (rel: number, more: Partial<WallSpot> = {}): number[] => {
  const sum = [0, 0, 0];
  let n = 0;
  for (let x = -90; x <= 90; x += 0.7) {
    at(x, rel, more).forEach((v, c) => (sum[c]! += v));
    n++;
  }
  return sum.map((v) => v / n);
};
const srgb = (v: number): number => 255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);

describe('WallPaint(절벽의 색)', () => {
  it('매끈한 절벽은 실제 사진의 색(살굿빛 갈색)이고, 자리마다 조금씩 다르다', () => {
    const [r, g, b] = mean(30).map(srgb) as [number, number, number];
    expect(r).toBeGreaterThan(150);
    expect(r).toBeLessThan(190);
    expect(g / r).toBeGreaterThan(0.6);
    expect(g / r).toBeLessThan(0.76);
    expect(b / r).toBeGreaterThan(0.42);
    expect(b / r).toBeLessThan(0.62);
    const v = Array.from({ length: 200 }, (_, k) => at(-90 + k * 0.9, 30)[0]!);
    expect(Math.max(...v) / Math.min(...v)).toBeGreaterThan(1.15);
  });

  it('발치 아래의 얇은 층은 더 붉고 어둡다', () => {
    const wall = mean(30);
    const thin = mean(-8);
    expect(thin[0]!).toBeLessThan(wall[0]! * 0.92);
    expect(thin[1]! / thin[0]!).toBeLessThan((wall[1]! / wall[0]!) * 0.95);
  });

  it('얇은 층의 경계에는 어두운 줄이 벽을 따라 이어진다', () => {
    // 세로로 훑으면 층마다 한 번씩 어두워지고, 가로로는 거의 그대로다.
    const down = Array.from({ length: 900 }, (_, k) => at(20, -12 + k * 0.01, { texel: 0.05 })[1]!);
    const along = Array.from({ length: 200 }, (_, k) => at(20 + k * 0.05, -8, { texel: 0.05 })[1]!);
    const span = (v: number[]): number => Math.max(...v) / Math.min(...v);
    expect(span(down)).toBeGreaterThan(1.8);
    expect(span(along)).toBeLessThan(span(down) * 0.75);
  });

  it('경계보다 높아도 얇은 층으로 칠하라면 얇은 층의 색과 줄이 나온다(작은 바위 혹)', () => {
    const [thin, wall, knob] = [mean(-8), mean(5), mean(5, { thin: 1 })];
    expect(Math.abs(knob[0]! / thin[0]! - 1)).toBeLessThan(0.2);
    expect(knob[0]!).toBeLessThan(wall[0]! * 0.92);
    const down = Array.from({ length: 900 }, (_, k) => at(20, 1 + k * 0.01, { texel: 0.05, thin: 1 })[1]!);
    expect(Math.max(...down) / Math.min(...down)).toBeGreaterThan(1.8);
  });

  it('깎은 지 얼마 안 된 벽은 조금 더 밝다', () => {
    expect(mean(30, { cut: 1 })[1]!).toBeGreaterThan(mean(30)[1]! * 1.03);
  });

  it('이웃한 칸의 색이 튀지 않는다', () => {
    let worst = 0;
    for (let x = -90; x < 90; x += 0.1) worst = Math.max(worst, Math.abs(at(x, 12)[0]! - at(x + 0.1, 12)[0]!));
    expect(worst).toBeLessThan(0.05);
  });

  it('흙과 만나는 발치는 그 자리 흙의 색으로 이어진다', () => {
    const soil = [0.4, 0.19, 0.1];
    const out = [0, 0, 0];
    for (let x = -40; x < 40; x += 1.3) {
      paint.color({ at: [x, -8, 0], n: [0, 0, -1], rel: -8, cut: 0, texel: 0.1, foot: 1, soil }, out);
      out.forEach((v, c) => expect(v).toBeCloseTo(soil[c]!, 5));
      paint.color({ at: [x, -8, 0], n: [0, 0, -1], rel: -8, cut: 0, texel: 0.1, foot: 0, soil }, out);
      at(x, -8).forEach((v, c) => expect(out[c]!).toBeCloseTo(v, 6));
    }
  });
});
