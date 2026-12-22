import { describe, expect, it } from 'vitest';
import { CARS } from '../../data/cars';
import { luminance, parseColor, type Rgb } from '../../ui/hud/teamColor';
import { friendPaint } from './friendPaint';

const paintOf = (paint: number | null, carId = 'mazda-rx7') => friendPaint({ carId, paint });
const rgbOf = (n: number): Rgb => [(n >> 16) & 255, (n >> 8) & 255, n & 255];
const contrast = (a: number, b: number): number => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
/** 색상(도). 무채색이면 의미가 없다. */
function hue([r, g, b]: Rgb): number {
  const max = Math.max(r, g, b), d = max - Math.min(r, g, b);
  const h = max === r ? (g - b) / d : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return (h * 60 + 360) % 360;
}

const BLACK = 0x0d0e10, VIOLET = 0x36005b, YELLOW = 0xf2c000, BLUE = 0x2366c4;

describe('friendPaint(차고에서 고른 색 → 레이스에서 그 사람의 색)', () => {
  it('확정한 시안의 색 그대로(사용자 확인 2026-12-23)', () => {
    expect(paintOf(BLUE)).toEqual({ mark: '#3274d4', body: 0x6e9adc, rim: 0x8abaee, light: expect.closeTo(0.536, 3) });
    expect(paintOf(BLACK)).toEqual({ mark: '#747678', body: 0x7e838d, rim: 0xa4bac9, light: 0.62 });
    expect(paintOf(YELLOW)).toEqual({ mark: '#f2c000', body: 0xead066, rim: 0xd6d899, light: 0.3 });
  });

  it('색을 고르지 않았으면 그 차의 기본 색', () => {
    expect(paintOf(null, 'mclaren-720s')).toEqual(paintOf(0xd05e00));
    expect(paintOf(null, 'porsche-taycan-turbo-gt')).toEqual(paintOf(VIOLET));
  });

  it('띠와 점은 어떤 색이든 어두운 판 위에서 보인다(3:1)', () => {
    const panel = luminance(parseColor('#282b33')!);
    for (const p of [0x000000, BLACK, VIOLET, 0x00004a, 0x400000, 0x003000]) {
      expect(contrast(luminance(parseColor(paintOf(p).mark)!), panel), p.toString(16)).toBeGreaterThanOrEqual(3);
    }
    for (const c of CARS) expect(contrast(luminance(parseColor(paintOf(null, c.id).mark)!), panel), c.id).toBeGreaterThanOrEqual(3);
  });

  it('어두운 색은 밝기만 올린다: 검정은 회색, 남색은 남색, 빨강은 빨강', () => {
    const black = parseColor(paintOf(0x000000).mark)!;
    expect(Math.max(...black) - Math.min(...black)).toBeLessThanOrEqual(1);
    for (const p of [0x004aa7, 0x004285, 0xa90016, 0x0b5a2a]) {
      const turn = Math.abs(hue(parseColor(paintOf(p).mark)!) - hue(rgbOf(p)));
      expect(Math.min(turn, 360 - turn), p.toString(16)).toBeLessThan(12);
    }
  });

  it('차는 띠보다 고른 색의 명암을 더 남긴다: 검은 차는 흰 차보다 훨씬 어둡다', () => {
    expect(luminance(rgbOf(paintOf(BLACK).body))).toBeLessThan(luminance(rgbOf(paintOf(0xffffff).body)) * 0.3);
  });

  it('밤과 비에는 어두운 색일수록 더 밝혀, 몸체가 내는 빛이 비슷해진다', () => {
    const glow = (p: number): number => luminance(rgbOf(paintOf(p).body)) * paintOf(p).light;
    expect(paintOf(BLACK).light).toBeGreaterThan(paintOf(BLUE).light);
    expect(paintOf(BLUE).light).toBeGreaterThan(paintOf(0xffffff).light);
    for (const p of [BLACK, VIOLET, BLUE, 0xd05e00]) expect(glow(p), p.toString(16)).toBeGreaterThan(0.12);
  });
});
