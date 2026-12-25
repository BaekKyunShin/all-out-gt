import { readFileSync } from 'node:fs';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';

/**
 * 게임 첫 로딩 화면의 자리 그림(index.html head의 body 배경): 새 페이지의 첫 한두 프레임은 사진(#boot-art)을 아직 못 그린다 — 캐시에 있어도
 * 새 문서는 다시 읽고 풀어야 해서, 랜딩 「게임 시작」 덮개(같은 그림)에서 오면 그 사이 어두운 화면이 한 번 끼었다. 문서 안에 넣은 아주 작은 같은 사진이
 * 그 자리를 채운다(문서에 든 작은 그림은 첫 프레임에 그려진다). 만들기: node scripts/site/boot-lqip.mjs
 */
const html = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
const style = [...html.matchAll(/<style>([\s\S]*?)<\/style>/g)].map((m) => m[1]).join('\n');
const rule = (sel: string): string[] => [...style.matchAll(new RegExp(`${sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\{([^}]*)\\}`, 'g'))].map((m) => m[1]!.trim());

describe('로딩 화면 자리 그림 — 사진이 그려지기 전 첫 프레임', () => {
  const root = rule(':root')[0] ?? '';
  const data = /--boot-lqip: url\(data:image\/webp;base64,([A-Za-z0-9+/=]+)\);/.exec(root)?.[1];

  it('문서 안의 작은 webp 하나(:root --boot-lqip)를 페이지 바탕과 사진 층(#boot-art) 바탕에 사진과 같은 맞춤(62% 55%, 좁은 창 70% 55%)으로 깐다', () => {
    expect(data, '자리 그림').toBeDefined();
    // 페이지 바탕: 새 페이지는 사진 층을 읽기 전에 먼저 한 번 그려진다 — 그 첫 프레임을 채운다(global.css의 html, body 배경보다 앞서게 html body).
    expect(rule('html body')[0]).toBe('background: #05070b var(--boot-lqip) 62% 55% / cover no-repeat;');
    // 사진 층 바탕: 장면 가림막(캔버스 바로 뒤) 위에 있어 사진이 늦어도 흐림 → 어두움 → 사진으로 깜빡이지 않는다. 사진 층과 같이 걷힌다.
    expect(rule('#boot-art')[0]).toMatch(/background: var\(--boot-lqip\) 62% 55% \/ cover no-repeat;/);
    expect(style).toMatch(/@media \(max-aspect-ratio: 13\/10\) \{\s*html body,\s*#boot-art \{\s*background-position: 70% 55%;/);
    // 문서를 무겁게 하지 않는다(첫 그림이 HTML 받기를 기다린다).
    expect(data!.length).toBeLessThan(2400);
  });

  it('사진 층이 걷히면(hidden) 페이지 바탕은 어두운 바탕으로 돌아간다', () => {
    expect(rule('html body:has(#boot-art[hidden])')[0]).toBe('background: #05070b;');
  });

  it.each([
    ['sunset-lambo', ':root'],
    ['alpine-amg', ":root[data-boot-photo='alpine-amg']"],
    ['feature-cars', ":root[data-boot-photo='feature-cars']"],
  ])('%s: 로딩 사진을 줄인 그림과 닮았다 — 사진을 바꾸고 다시 만들지 않으면 깨진다', async (name, sel) => {
    const data = /--boot-lqip: url\(data:image\/webp;base64,([A-Za-z0-9+/=]+)\);/.exec(rule(sel)[0] ?? '')?.[1];
    expect(data, '자리 그림').toBeDefined();
    expect(data!.length).toBeLessThan(2400);
    const lq = await sharp(Buffer.from(data!, 'base64')).raw().toBuffer({ resolveWithObject: true });
    expect(lq.info.width / lq.info.height).toBeCloseTo(16 / 9, 1);
    // 흐리게 만든 그림이라 아주 작게(16×9) 줄여 견준다.
    const small = (src: string | Buffer): Promise<Buffer> => sharp(src).resize(16, 9).removeAlpha().raw().toBuffer();
    const ref = await small(new URL(`../../public/site/${name}-960.webp`, import.meta.url).pathname);
    const got = await small(Buffer.from(data!, 'base64'));
    let diff = 0;
    for (let i = 0; i < ref.length; i++) diff += Math.abs(ref[i]! - got[i]!);
    expect(diff / ref.length).toBeLessThan(10);
  });
});
