// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { bootPhoto } from './bootPhotoTestKit';

/**
 * 첫 화면 로딩의 사진(index.html의 #boot-art)과 그늘(#boot 배경): 랜딩 첫 장·타이틀 화면과 같은 값인지 원본 파일끼리 견준다.
 * 모양(자리·겹친 순서·서서히)은 bootScreen.browser.test.ts가 실제 브라우저에서 본다.
 */
const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8');
const parse = (html: string): Document => new DOMParser().parseFromString(html, 'text/html');
const gameHtml = read('../../index.html');
const game = parse(gameHtml);
const site = parse(read('../../site/index.html'));
const norm = (s: string): string => s.replace(/\s+/g, ' ').trim();

describe('로딩 화면 사진 — 랜딩 첫 장과 같은 사진·같은 후보(랜딩에서 다른 장으로 시작했으면 그 장 — site/launch.test.ts)', () => {
  const boot = bootPhoto(game, null);

  it('사진(#boot-art img)의 src·srcset·sizes가 랜딩 첫 장(.slide__img 첫째)과 같다 — 레티나에서도 랜딩이 받아 둔 크기를 그대로 쓴다', () => {
    const art = game.querySelector('#boot-art img')!;
    const first = site.querySelector('.slide__img')!;
    expect(art).not.toBeNull();
    expect(boot.img).toEqual({ src: first.getAttribute('src'), srcset: first.getAttribute('srcset') });
    expect(art.getAttribute('sizes')).toBe(first.getAttribute('sizes'));
    expect(boot.img.srcset).toContain('2560w');
    // 장식(읽어 주지 않는다) · 먼저 받는다.
    expect(art.getAttribute('alt')).toBe('');
    expect(art.getAttribute('fetchpriority')).toBe('high');
  });

  it('head의 미리 받기도 랜딩과 같은 후보(imagesrcset·imagesizes)·먼저 받기', () => {
    const b = site.head.querySelector('link[rel="preload"][as="image"][imagesrcset*="sunset-lambo"]')!;
    for (const k of ['rel', 'as', 'imagesrcset', 'imagesizes', 'type', 'fetchpriority']) expect(boot.preload[k], k).toBe(b.getAttribute(k));
    // 미리 받기 후보 = 사진 후보(다르면 같은 사진을 두 번 받는다).
    expect(boot.preload.imagesrcset).toBe(boot.img.srcset);
    expect(boot.preload.imagesizes).toBe(game.querySelector('#boot-art img')!.getAttribute('sizes'));
  });

  it('사진은 게임 자리(#app) 안 캔버스 바로 뒤, 메뉴(#ui-root) 앞 — 장면 가림막 위·메뉴 아래', () => {
    const art = game.getElementById('boot-art')!;
    expect(art.parentElement!.id).toBe('app');
    expect(art.previousElementSibling!.id).toBe('game-canvas');
    expect(art.nextElementSibling!.id).toBe('ui-root');
  });
});

describe('로딩 화면 그늘 — 타이틀 화면 그늘과 같은 값', () => {
  it('#boot 배경이 menu.css 타이틀 그늘(.mn[data-screen=title]::before)과 같다 — 넘겨받을 때 로고 뒤 밝기가 바뀌지 않는다', () => {
    const ink = /--ink-rgb:\s*([^;]+);/.exec(read('./kit/tokens.css'))![1]!.trim();
    const title = /\.mn\[data-screen='title'\]::before\s*\{\s*background:([^;]+);/.exec(read('./menu/menu.css'))![1]!.replaceAll('var(--ink-rgb)', ink);
    const style = [...game.head.querySelectorAll('style')].map((s) => s.textContent).join('\n');
    const boot = /#boot\s*\{[^}]*?\sbackground:([^;]+);/.exec(style)![1]!;
    expect(norm(boot)).toBe(norm(title));
    expect(norm(boot)).toContain('radial-gradient');
  });
});

describe('사진이 로딩 화면보다 늦게 왔을 때만 서서히(인라인 스크립트)', () => {
  /**
   * 사진 자리를 흉내 낸 문서에서 index.html의 인라인 스크립트를 돌린다. frame()은 다음 그림(rAF — 그 프레임이 그려진다),
   * fire(종류)는 받기가 끝난 때.
   */
  function run(
    complete: boolean,
    naturalWidth = complete ? 2560 : 0,
  ): { cls: Set<string>; options: Map<string, unknown>; frame(): void; fire(type: 'load' | 'error'): void } {
    const code = [...game.querySelectorAll('script:not([src])')].map((s) => s.textContent!).find((c) => c.includes("'boot-art'"))!;
    expect(code).toBeDefined();
    const cls = new Set<string>();
    const listeners = new Map<string, () => void>();
    const options = new Map<string, unknown>();
    const img = {
      complete,
      naturalWidth,
      addEventListener: (type: string, fn: () => void, opts?: unknown) => {
        listeners.set(type, fn);
        options.set(type, opts);
      },
    };
    const art = { classList: { add: (c: string) => cls.add(c), remove: (c: string) => cls.delete(c) }, querySelector: () => img };
    let frames: (() => void)[] = [];
    runInNewContext(code, {
      document: { getElementById: (id: string) => (id === 'boot-art' ? art : null) },
      requestAnimationFrame: (cb: () => void) => frames.push(cb),
    });
    return {
      cls,
      options,
      frame() {
        const due = frames;
        frames = [];
        for (const cb of due) cb();
      },
      fire(type) {
        listeners.get(type)?.();
      },
    };
  }

  it('이미 받아 두었으면(랜딩에서 와 캐시에 있다) 아무것도 붙이지 않는다 — 첫 그림부터 사진', () => {
    expect([...run(true).cls]).toEqual([]);
  });

  it('받는 중이면 숨겨 두고(조금씩 그려지지 않게), 로딩 화면이 처음 그려지기 전에 오면 서서히 없이 그대로 선다(첫 그림부터 사진)', () => {
    const r = run(false);
    expect([...r.cls]).toEqual(['is-wait']);
    r.fire('load');
    expect([...r.cls]).toEqual([]);
  });

  it('받기 끝을 한 번만 듣는다', () => {
    expect(run(false).options.get('load')).toEqual({ once: true });
  });

  it('로딩 화면이 사진 없이 한 번 그려진 뒤에 오면 0.2초에 서서히 나타난다(is-late)', () => {
    const r = run(false);
    r.frame();
    r.fire('load');
    expect([...r.cls]).toEqual(['is-late']);
  });

  it('못 받으면 숨긴 그대로(어두운 바탕 — 깨진 그림 표시·테두리가 보이지 않게)', () => {
    const r = run(false);
    r.frame();
    r.fire('error');
    expect([...r.cls]).toEqual(['is-wait']);
  });

  it('스크립트가 돌기 전에 이미 못 받았으면(다 받았다지만 크기 0) 숨긴다', () => {
    expect([...run(true, 0).cls]).toEqual(['is-wait']);
  });
});
