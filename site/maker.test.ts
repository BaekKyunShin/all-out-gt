import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/** 게임을 만든 사람의 영문 이름(사용자 확정 2026-12-27). 바닥글 · 검색용 정보 · 게임 크레딧의 서명이 같은 꼴로 적는다. */
const MAKER = 'Baek Kyun Shin';
const html = readFileSync('site/index.html', 'utf8');
const footer = /<footer class="foot">[\s\S]*?<\/footer>/.exec(html)![0];
const by = /<p class="foot__by" lang="en">([\s\S]*?)<\/p>/.exec(footer)![1]!;

describe('만든 사람 이름', () => {
  it('바닥글의 로고 바로 다음에 「A game by 이름」이 온다(사용자 결정 2026-12-28, 영문이라 lang="en")', () => {
    expect(by.replace(/<svg[\s\S]*?<\/svg>/g, '').replace(/<[^>]+>/g, '').trim()).toBe(`A game by ${MAKER}`);
    const at = ['foot__logo', 'foot__by', 'foot__links'].map((c) => footer.indexOf(`class="${c}"`));
    expect(at.every((i) => i > 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
  });

  it('보이는 글자는 그림이라 읽어 주는 도구에는 감추고, 누르는 것으로 만들지 않는다', () => {
    expect(by).toMatch(/<svg[^>]*aria-hidden="true"/);
    expect(by).toContain('<span class="sr-only">');
    expect(by).not.toContain('<a ');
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

describe('라이선스 · 상표 안내', () => {
  it('바닥글에는 없고 「에셋 출처·라이선스」 창에 둘 다 있다(사용자 결정 2026-12-28)', () => {
    const sheet = /<dialog[^>]*id="info-credits"[\s\S]*?<\/dialog>/.exec(html)![0];
    for (const says of ['CC BY-NC-SA 4.0', '각 소유자의 상표이며, 이 게임은 제조사와 관계가 없습니다']) {
      expect(footer).not.toContain(says);
      expect(sheet).toContain(says);
    }
    // 에셋 목록은 휴대폰에서 화면 열 개 길이다 → 두 안내는 그 앞에 있어야 창을 열자마자 보인다.
    for (const says of ['CC BY-NC-SA 4.0', '이 게임은 제조사와 관계가 없습니다']) expect(sheet.indexOf(says)).toBeLessThan(sheet.indexOf('class="credits"'));
    expect(footer).toContain('data-info-open="credits"');
  });

  it('같은 창에서 라이브러리와 글꼴의 라이선스 한 장을 연다(누를 때만 받는다 — 목록보다 앞에 있어 바로 보인다)', () => {
    const sheet = /<dialog[^>]*id="info-credits"[\s\S]*?<\/dialog>/.exec(html)![0];
    const link = '<a href="/licenses.txt" target="_blank" rel="noopener">라이브러리와 글꼴의 라이선스</a>';
    expect(sheet).toContain(link);
    expect(sheet.indexOf(link)).toBeLessThan(sheet.indexOf('class="credits"'));
    expect(html.match(/licenses\.txt/g)).toHaveLength(1);
  });
});
