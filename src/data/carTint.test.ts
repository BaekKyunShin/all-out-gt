import { readFileSync, readdirSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { inflateSync } from 'node:zlib';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { PAINTS } from '../ui/menu/model';
import { CARS } from './cars';
import { STOCK_SATURATION, encodeLight, packTint, tintPixels, unpackTint } from './carTint';
import { CAR_THUMB, carTintUrl } from './carThumbs';
import { stockPaint } from './stockPaints';

const ids = CARS.map((c) => c.id);
const thumbs = fileURLToPath(new URL('../../public/assets/cars/thumbs/', import.meta.url));
const pixels = CAR_THUMB.width * CAR_THUMB.height;
const layersOf = (id: string): Uint8Array => unpackTint(new Uint8Array(inflateSync(readFileSync(`${thumbs}${id}.tint.z`))), CAR_THUMB.width);
const stockOf = (id: string): Promise<Buffer> => sharp(`${thumbs}${id}.webp`).ensureAlpha().raw().toBuffer();

describe('색 입히기(순수)', () => {
  it('담았다 풀면 그대로다(줄마다 왼쪽 이웃과의 차이)', () => {
    const layers = Uint8Array.from({ length: 24 }, (_, i) => (i * 91) % 256);
    const packed = packTint(layers, 4);
    expect(packed).not.toEqual(layers);
    expect(unpackTint(packed, 4)).toEqual(layers);
  });

  it('색을 받지 않는 화소(유리 · 바퀴 · 램프 · 빈 곳)는 비워 두고, 받는 화소는 불투명하게 칠한다', () => {
    // 화소 셋: 빈 곳 · 비친 빛만 있는 유리 · 도장
    const out = tintPixels(Uint8Array.of(0, 120, encodeLight(0.02), 0, 0, encodeLight(0.6)), 0xb5121b);
    expect([...out.subarray(0, 8)]).toEqual([0, 0, 0, 0, 0, 0, 0, 0]);
    const [r, g, b, a] = out.subarray(8);
    expect(a).toBe(255);
    expect(r!).toBeGreaterThan(120);
    expect(Math.max(g!, b!)).toBeLessThan(r! / 3);
  });

  it('비친 빛은 고른 색과 상관없이 남는다: 검은 차에서도 반사가 보인다', () => {
    const at = (reflect: number): number => tintPixels(Uint8Array.of(encodeLight(reflect), encodeLight(0.4)), 0x0d0e10)[1]!;
    expect(at(0)).toBeLessThan(40);
    expect(at(0.5)).toBeGreaterThan(150);
  });
});

describe('구워 둔 층(public/assets/cars/thumbs/<id>.tint.z)', () => {
  it('차마다 한 장이고 모두 합쳐 0.6MB 아래다', () => {
    expect(carTintUrl('mazda-rx7')).toMatch(/assets\/cars\/thumbs\/mazda-rx7\.tint\.z$/);
    expect(readdirSync(thumbs).filter((f) => f.endsWith('.z')).sort()).toEqual(ids.map((id) => `${id}.tint.z`).sort());
    expect(ids.reduce((sum, id) => sum + statSync(`${thumbs}${id}.tint.z`).size, 0)).toBeLessThan(600_000);
  });

  it.each(ids)('%s: 기본 색을 입히면 구워 둔 그림과 같다(모델이나 빛을 바꾸고 한쪽만 다시 구우면 깨진다)', async (id) => {
    const layers = layersOf(id);
    expect(layers).toHaveLength(pixels * 2);
    const stock = await stockOf(id), tinted = tintPixels(layers, stockPaint(id), STOCK_SATURATION);
    let error = 0, body = 0, outside = 0;
    for (let i = 0; i < pixels * 4; i += 4) {
      if (tinted[i + 3] === 0) continue;
      if (stock[i + 3]! < 8) outside++;
      if (stock[i + 3]! < 250) continue;
      body++;
      for (let k = 0; k < 3; k++) error += Math.abs(tinted[i + k]! - stock[i + k]!) / 3;
    }
    // 차체가 옆모습의 큰 부분이고, 차 밖을 칠하지 않으며, 색은 255 가운데 4 안쪽으로 맞는다
    expect(body / pixels).toBeGreaterThan(0.15);
    expect(outside / body).toBeLessThan(0.01);
    expect(error / body).toBeLessThan(4);
  });

  it('고르는 색마다 그 색으로 읽힌다: 열두 대 모두 차체의 색상(hue)이 견본과 가깝고, 무채색은 무채색이다', () => {
    const hue = ([r, g, b]: readonly number[]): { h: number; s: number } => {
      const max = Math.max(r!, g!, b!), d = max - Math.min(r!, g!, b!);
      const h = d === 0 ? 0 : max === r ? ((g! - b!) / d + 6) % 6 : max === g ? (b! - r!) / d + 2 : (r! - g!) / d + 4;
      return { h: h * 60, s: d / Math.max(1, max) };
    };
    for (const id of ids) {
      const layers = layersOf(id);
      for (const { name, color } of PAINTS) {
        if (color === undefined) continue;
        const px = tintPixels(layers, color), sum = [0, 0, 0];
        let n = 0;
        for (let i = 0; i < px.length; i += 4) if (px[i + 3]) { n++; for (let k = 0; k < 3; k++) sum[k]! += px[i + k]!; }
        const got = hue(sum.map((v) => v / n)), want = hue([color >> 16, (color >> 8) & 255, color & 255]);
        if (want.s < 0.2) expect(got.s, `${id} ${name}`).toBeLessThan(0.25);
        else {
          const turn = Math.abs(((got.h - want.h + 540) % 360) - 180);
          expect(turn, `${id} ${name}`).toBeLessThan(20);
          expect(got.s, `${id} ${name}`).toBeGreaterThan(0.35);
        }
      }
    }
  });
});
