import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/** 자주 묻는 질문. 같은 글이 네 곳(화면 · 검색용 구조화 데이터 · README · llms.txt)에 있어 하나만 고치면 어긋난다. */
const read = (path: string): string => readFileSync(path, 'utf8');
const html = read('site/index.html').replace(/<!--[\s\S]*?-->/g, '');
const shown = [...html.matchAll(/<details[^>]*><summary>([^<]+)<\/summary><p>([^<]+)<\/p>/g)].map((m) => [m[1]!, m[2]!] as const);
const answer = (question: string): string => shown.find(([q]) => q === question)?.[1] ?? '';

describe('자주 묻는 질문', () => {
  it('화면의 질문과 답이 검색용 구조화 데이터와 글자까지 같다', () => {
    const graph = (JSON.parse(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(html)![1]!) as { '@graph': { '@type': string; mainEntity?: { name: string; acceptedAnswer: { text: string } }[] }[] })['@graph'];
    expect(graph.find((g) => g['@type'] === 'FAQPage')!.mainEntity!.map((q) => [q.name, q.acceptedAnswer.text])).toEqual(shown);
  });

  it('어떤 PC: 그래픽카드가 따로 있는 PC를 권한다', () => {
    expect(answer('어떤 PC가 필요한가요?')).toContain('그래픽카드가 따로 있는 PC를 권장');
  });

  it('화면이 끊기면: 품질을 「낮음」으로, 게이밍 노트북(그래픽카드가 둘)이면 윈도우에서 바꾸는 자리도', () => {
    const a = answer('화면이 끊기면 어떻게 하나요?');
    expect(a).toMatch(/^게임 설정에서 그래픽 품질을 ‘낮음’으로/);
    // 윈도우 메뉴 이름은 마이크로소프트의 한국어 안내 그대로(support.microsoft.com 「Windows 11의 창 게임에 대한 최적화」)
    expect(a).toMatch(/게이밍 노트북인데도 끊기면 윈도우 설정 > 시스템 > 디스플레이 > 그래픽에서 브라우저를 ‘고성능’으로/);
  });

  it('키보드: 드리프트가 걸리지 않는 것(키 셋을 함께 읽지 못하는 키보드)과, Shift를 이어서 누르면 뜨는 윈도우 창을 한 답에 묶는다', () => {
    const a = answer('키보드가 말을 듣지 않으면 어떻게 하나요?');
    // ↑ 없이도 같은 각으로 미끄러지지만 방향키는 있어야 한다(누르는 동안 드리프트 — src/sim/vehicle/vehicle.ts updateDrift)
    expect(a).toMatch(/^드리프트가 걸리지 않으면 ↑에서 손을 떼고 ← →로 꺾으면서 Space/);
    // support.microsoft.com 「손쉬운 사용을 위한 Windows 바로 가기 키」 · 「마우스, 키보드 및 기타 입력 장치를 사용하기가 더 쉬워졌습니다」
    expect(a).toMatch(/Shift를 다섯 번[^.]*‘고정 키’ 창이 뜨면 윈도우 설정 > 접근성 > 키보드/);
  });

  it('README에도 같은 질문과 답이 있다', () => {
    const readme = read('README.md');
    expect([...readme.matchAll(/<summary>([^<]+\?)<\/summary>/g)].map((m) => m[1])).toEqual(shown.map(([q]) => q));
    for (const q of ['어떤 PC가 필요한가요?', '화면이 끊기면 어떻게 하나요?', '키보드가 말을 듣지 않으면 어떻게 하나요?']) expect(readme, q).toContain(`<summary>${q}</summary>\n<br>\n${answer(q)}\n`);
  });

  it('AI 검색용 소개(llms.txt)도 같은 사실을 말한다', () => {
    const llms = read('public/llms.txt');
    for (const says of ['그래픽카드가 따로 있는 PC를 권장', '설정 > 시스템 > 디스플레이 > 그래픽', '설정 > 접근성 > 키보드']) expect(llms).toContain(says);
  });

  it('답은 짧다: 길어야 네 문장', () => {
    for (const [q, a] of shown) expect(a.split(/(?<=[다요])\. /).length, q).toBeLessThanOrEqual(4);
  });
});
