import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CAR_THUMB, carThumbUrl } from '../../data/carThumbs';
import { carPicture, prepareTint, type CarPicture } from './carPicture';

/** 작은 차 그림: 구워 둔 그림의 차체에만 고른 색을 입혀, 보이는 크기에 맞춰 그린다. */
const RED = 0xb5121b;
const YELLOW = 0xf2c000;
/** RX-7의 자리(그림 px): 문짝 · 앞 타이어 · 차 밖. */
const DOOR = [430, 205], TIRE = [700, 285], OUTSIDE = [480, 8];

let host: HTMLDivElement;
let picture: CarPicture;
beforeEach(() => {
  host = document.createElement('div');
  host.style.cssText = 'position:fixed;left:0;top:0;width:480px';
  document.body.append(host);
  picture = carPicture(host, 'pic');
  picture.el.style.cssText = 'display:block;width:100%;aspect-ratio:3/1';
});
afterEach(() => {
  host.remove();
  vi.restoreAllMocks();
});

const shown = (): string | undefined => picture.el.dataset.shown;
/** 그림 px 자리의 색(그려진 크기에 맞춰 옮겨 읽는다). */
function at([x, y]: readonly number[], el = picture.el): number[] {
  const k = el.width / CAR_THUMB.width;
  return [...el.getContext('2d')!.getImageData(Math.round(x! * k), Math.round(y! * k), 1, 1).data];
}
async function stock(id: string): Promise<HTMLCanvasElement> {
  const img = new Image();
  img.src = carThumbUrl(id);
  await img.decode();
  const el = document.createElement('canvas');
  [el.width, el.height] = [picture.el.width, picture.el.height];
  el.getContext('2d')!.drawImage(img, 0, 0, el.width, el.height);
  return el;
}
const near = (a: number[], b: number[]): number => Math.max(...a.map((v, i) => Math.abs(v - b[i]!)));

describe('작은 차 그림', () => {
  it('색을 고르지 않은 차는 구워 둔 그림 그대로다', async () => {
    picture.set('mazda-rx7', undefined);
    await expect.poll(shown).toBe('mazda-rx7');
    const want = await stock('mazda-rx7');
    for (const p of [DOOR, TIRE, OUTSIDE]) expect(near(at(p), at(p, want)), String(p)).toBeLessThan(24);
    expect(at(OUTSIDE)[3]).toBe(0);
  });

  it('고른 색은 차체에만 입힌다: 타이어와 빈 곳은 그대로', async () => {
    picture.set('mazda-rx7', RED);
    await expect.poll(shown).toBe('mazda-rx7:b5121b');
    const [r, g, b, a] = at(DOOR);
    expect(a).toBe(255);
    expect(r!).toBeGreaterThan(110);
    expect(Math.max(g!, b!)).toBeLessThan(r! / 2);
    const want = await stock('mazda-rx7');
    for (const p of [TIRE, OUTSIDE]) expect(near(at(p), at(p, want)), String(p)).toBeLessThan(24);
  });

  it('새 그림이 다 될 때까지 앞 그림을 둔다: 기본 색 그림이 잠깐 비치지 않고 한 번에 바뀐다', async () => {
    picture.set('mazda-rx7', RED);
    await expect.poll(shown).toBe('mazda-rx7:b5121b');
    // 바뀌는 동안 프레임마다 문짝의 색을 읽는다: 빨강에서 노랑으로 곧장 — 사이에 흰 차(기본 색)가 없다
    const seen = new Set([at(DOOR).join()]);
    picture.set('ferrari-812-competizione', YELLOW);
    for (let after = 0; after < 5; after += shown() === 'ferrari-812-competizione:f2c000' ? 1 : 0) {
      await new Promise(requestAnimationFrame);
      seen.add(at(DOOR).join());
    }
    expect(seen.size).toBe(2);
    const [r, g, b] = at(DOOR);
    expect(Math.min(r!, g!)).toBeGreaterThan(b! + 60);
  });

  it('빠르게 바꾸면 마지막에 고른 것만 그린다', async () => {
    const seen = new Set<string | undefined>();
    const watch = new MutationObserver(() => seen.add(shown()));
    watch.observe(picture.el, { attributes: true, attributeFilter: ['data-shown'] });
    for (const paint of [RED, YELLOW, undefined, 0x2366c4]) picture.set('bugatti-chiron-super-sport', paint);
    await expect.poll(shown).toBe('bugatti-chiron-super-sport:2366c4');
    await new Promise((r) => setTimeout(r, 100));
    watch.disconnect();
    expect([...seen]).toEqual(['bugatti-chiron-super-sport:2366c4']);
  });

  it('보이는 크기(화면 배율까지)로 그리고, 크기가 바뀌면 다시 그린다', async () => {
    picture.set('mazda-rx7', RED);
    await expect.poll(() => picture.el.width).toBe(Math.min(CAR_THUMB.width, 480 * devicePixelRatio));
    host.style.width = '150px';
    await expect.poll(() => [picture.el.width, picture.el.height]).toEqual([150 * devicePixelRatio, 50 * devicePixelRatio]);
    expect(at(DOOR)[0]!).toBeGreaterThan(110);
  });

  it('감춰 두었던 그림도 보이는 때에 그린다', async () => {
    host.style.display = 'none';
    picture.set('mazda-rx7', RED);
    await expect.poll(shown).toBe('mazda-rx7:b5121b');
    host.style.display = '';
    await expect.poll(() => at(DOOR)[0]!).toBeGreaterThan(110);
  });

  it('미리 받아 두면 색을 고른 그 자리에서(다음 프레임 전에) 바뀐다', async () => {
    picture.set('audi-r8-v10', undefined);
    await expect.poll(shown).toBe('audi-r8-v10');
    await prepareTint('audi-r8-v10');
    picture.set('audi-r8-v10', RED);
    // 프레임을 넘기지 않는 기다림만(약속이 풀리는 차례) — 그 사이에 화면이 그려질 틈이 없다
    for (let i = 0; i < 20; i++) await Promise.resolve();
    expect(shown()).toBe('audi-r8-v10:b5121b');
  });

  // 한 번 끊긴 것은 fetchPacked가 스스로 다시 받는다(src/core/askAgain.ts). 여기서는 두 번 다 끊는다.
  it('색 층을 끝내 받지 못하면 우선 구워 둔 그림을 보이고, 잠시 뒤 다시 받아 색을 입힌다', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const real = window.fetch;
    let asked = 0;
    vi.spyOn(window, 'fetch').mockImplementation((url, init) => (String(url).includes('mclaren-720s.tint') && ++asked <= 2 ? Promise.reject(new TypeError('끊김')) : real(url, init)));
    picture.set('mclaren-720s', RED);
    await expect.poll(shown, { timeout: 3000 }).toBe('mclaren-720s'); // 적힌 것도 실제로 보이는 것이다
    expect(near(at(DOOR), at(DOOR, await stock('mclaren-720s')))).toBeLessThan(24);
    await expect.poll(shown, { timeout: 6000 }).toBe('mclaren-720s:b5121b');
    expect(at(DOOR)[0]!).toBeGreaterThan(110);
  });

  it('그림이 없는 차면 감추고, 있는 차로 바꾸면 다시 보인다', async () => {
    picture.set('no-such-car', undefined);
    await expect.poll(() => picture.el.hidden).toBe(true);
    picture.set('mazda-rx7', undefined);
    await expect.poll(() => picture.el.hidden).toBe(false);
  });
});
