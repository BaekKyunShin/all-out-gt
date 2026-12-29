import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * 없는 주소를 열었을 때의 한 장(public/404.html). 빌드 결과물의 맨 위에 404.html이 있으면 Vercel이 상태 404로 내준다(설정 없이 —
 * vercel.com/docs/routing/custom-404-pages, `/api`로 시작하는 주소는 제외). 없으면 영어 한 줄(NOT_FOUND)이 뜬다.
 */
const page = readFileSync('public/404.html', 'utf8');
const body = /<body>([\s\S]*)<\/body>/.exec(page)![1]!;
const says = body.replace(/<svg[\s\S]*?<\/svg>/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

describe('없는 주소 안내', () => {
  it('한국어로 무엇이 잘못됐는지와 첫 화면으로 가는 링크 하나만 둔다', () => {
    expect(page).toMatch(/^<!doctype html>\s*<html lang="ko">/);
    expect(page).toContain('<title>페이지를 찾을 수 없습니다 | ALL OUT GT</title>');
    expect(says).toBe('페이지를 찾을 수 없습니다 주소를 다시 확인해 주세요. 첫 화면으로');
    expect([...body.matchAll(/<a [^>]*href="([^"]+)"/g)].map((m) => m[1])).toEqual(['/']);
  });

  it('바깥 파일을 받지 않는다 — 어느 깊이의 주소에서 떠도, 다른 파일이 없어도 그대로 보인다', () => {
    expect(page).not.toMatch(/<script|<link|<img|\ssrc=|@import|url\((?!#)/);
  });

  it('검색 결과에 나오지 않고, 휴대폰 폭에 맞는다', () => {
    expect(page).toContain('<meta name="robots" content="noindex" />');
    expect(page).toContain('<meta name="viewport" content="width=device-width, initial-scale=1" />');
  });

  it('랜딩과 같은 모습: 로고는 원본 그대로이고 색은 랜딩의 값이다', () => {
    const shapes = (svg: string): string[] => [...svg.matchAll(/\sd="([^"]+)"/g)].map((m) => m[1]!);
    const logo = shapes(readFileSync('public/assets/brand/logo.svg', 'utf8'));
    expect(logo.length).toBeGreaterThan(0);
    expect(shapes(page)).toEqual(logo);
    const css = readFileSync('site/site.css', 'utf8');
    for (const name of ['bg', 'text-1', 'text-2', 'line-3']) {
      const value = new RegExp(`--${name}: ([^;]+);`).exec(css)![1]!;
      expect(page, name).toContain(`--${name}: ${value};`);
    }
  });
});
