import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/** 게임을 만든 사람의 영문 이름(사용자 확정 2026-12-27). 바닥글 · 검색용 정보 · 게임 크레딧의 서명이 같은 꼴로 적는다. */
const MAKER = 'Baek Kyun Shin';
const html = readFileSync('site/index.html', 'utf8');
const footer = /<footer class="foot">[\s\S]*?<\/footer>/.exec(html)![0];

describe('만든 사람 이름', () => {
  it('바닥글의 맨 끝 줄이 「A game by 이름」이다(영문이라 lang="en")', () => {
    const line = /<p class="foot__by" lang="en">([\s\S]*?)<\/p>/.exec(footer)![1]!;
    expect(line.replace(/<[^>]+>/g, '')).toBe(`A game by ${MAKER}`);
    expect(footer.indexOf('foot__by')).toBeGreaterThan(footer.indexOf('foot__legal'));
  });

  it('검색용 정보(구조화 데이터)와 게임 크레딧의 서명도 같은 이름이다', () => {
    const graph = (JSON.parse(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(html)![1]!) as { '@graph': { '@type': string; author?: { name: string } }[] })['@graph'];
    expect(graph.find((g) => g['@type'] === 'VideoGame')!.author!.name).toBe(MAKER);
    expect(readFileSync('src/ui/menu/screens/makerSignature.ts', 'utf8')).toContain(`'aria-label': '${MAKER}'`);
  });

  it('바닥글에 한글 이름은 적지 않는다(사용자 결정 2026-12-27)', () => {
    expect(footer).not.toContain('신백균');
  });
});
