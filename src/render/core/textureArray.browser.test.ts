import { describe, expect, it, vi } from 'vitest';
import { loadTextureArray } from './textureArray';

/** 위 절반은 a색, 아래 절반은 b색인 PNG data URL. */
function twoTone(a: string, b: string, size = 8): string {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const g = c.getContext('2d')!;
  g.fillStyle = a;
  g.fillRect(0, 0, size, size / 2);
  g.fillStyle = b;
  g.fillRect(0, size / 2, size, size / 2);
  return c.toDataURL('image/png');
}

describe('loadTextureArray', () => {
  it('이미지마다 층 하나씩, 순서대로 담는다', async () => {
    const tex = await loadTextureArray([twoTone('#ff0000', '#ff0000'), twoTone('#00ff00', '#00ff00')], 4, false);
    const d = tex.image.data as Uint8Array;
    expect(tex.image.depth).toBe(2);
    expect([d[0], d[1], d[2]]).toEqual([255, 0, 0]);
    const layer1 = 4 * 4 * 4;
    expect([d[layer1], d[layer1 + 1], d[layer1 + 2]]).toEqual([0, 255, 0]);
  });

  it('이미지 위쪽이 v=1(데이터 마지막 행)에 오도록 뒤집는다', async () => {
    const tex = await loadTextureArray([twoTone('#ffffff', '#000000')], 4, false);
    const d = tex.image.data as Uint8Array;
    // 데이터 첫 행(v=0) = 이미지 아래(검정), 마지막 행(v=1) = 이미지 위(흰색)
    expect(d[0]).toBe(0);
    expect(d[(3 * 4) * 4]).toBe(255);
  });

  it('한 장이 끊기거나 오류 답이면 그 장만 한 번 더 받는다', async () => {
    const real = globalThis.fetch;
    const asked: string[] = [];
    const [red, green, blue] = [twoTone('#ff0000', '#ff0000'), twoTone('#00ff00', '#00ff00'), twoTone('#0000ff', '#0000ff')];
    vi.stubGlobal('fetch', (url: string) => {
      asked.push(url);
      const first = asked.filter((u) => u === url).length === 1;
      if (first && url === green) return Promise.reject(new TypeError('Failed to fetch'));
      if (first && url === blue) return Promise.resolve(new Response(null, { status: 503 }));
      return real(url);
    });
    const tex = await loadTextureArray([red, green, blue], 4, false).finally(() => vi.unstubAllGlobals());
    const d = tex.image.data as Uint8Array;
    expect([0, 1, 2].map((l) => [...d.subarray(l * 64, l * 64 + 3)])).toEqual([[255, 0, 0], [0, 255, 0], [0, 0, 255]]);
    expect(asked).toHaveLength(5);
  });
});
