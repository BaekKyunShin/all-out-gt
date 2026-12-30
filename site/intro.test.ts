import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * 게임을 한 줄로 소개하는 글과 이름(사용자 결정 2026-12-30). 같은 글이 검색 설명 · 구조화 데이터 · llms.txt에 있어 하나만 고치면 어긋난다.
 * - 한글 이름 「올아웃 GT」는 소개 글과 게임 정보에만 넣는다. 제목(브라우저 탭에도 보인다)과 구글의 사이트 이름 후보에는 넣지 않는다.
 * - 게임은 「3D 레이싱 게임」이라고 부른다. 「실사」는 찍은 영상으로 읽힐 수 있어 쓰지 않는다.
 */
const read = (path: string): string => readFileSync(path, 'utf8');
const bare = (path: string): string => read(path).replace(/<!--[\s\S]*?-->/g, '');
const html = bare('site/index.html');
const game = bare('index.html');
const llms = read('public/llms.txt');
const readme = read('README.md');
const KO_NAME = '올아웃 GT';
const descriptionOf = (page: string): string => /<meta name="description" content="([^"]+)"/.exec(page)![1]!;
const description = descriptionOf(html);
const graph = (JSON.parse(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(html)![1]!) as { '@graph': { '@type': string; name?: string; alternateName?: string; description?: string }[] })['@graph'];
const node = (type: string) => graph.find((n) => n['@type'] === type)!;

describe('소개 글', () => {
  it('검색 설명은 한글 이름을 함께 적고, 「3D 레이싱 게임」이라고 부르며, 「-습니다」체다', () => {
    expect(description).toMatch(new RegExp(`^ALL OUT GT\\(${KO_NAME}\\)는 .*무료 3D 레이싱 게임입니다\\. .*니다\\.$`));
    // 구글 검색 결과의 두 줄에 들어간다
    expect([...description].length).toBeLessThanOrEqual(100);
  });

  it('구조화 데이터의 게임 설명은 검색 설명과 글자까지 같다', () => {
    expect(node('VideoGame').description).toBe(description);
  });

  it('게임 페이지(/play/)의 설명도 같은 글이다', () => {
    expect(descriptionOf(game)).toBe(description);
  });

  it('AI 검색용 소개(llms.txt)와 README의 첫 문장도 같은 이름으로 시작한다', () => {
    expect(llms).toContain(`\n> ${description.split('. ')[0]}.`);
    expect(llms).toContain(`\n- 한글 이름: ${KO_NAME}\n`);
    expect(readme).toContain(`\nALL OUT GT(${KO_NAME})는 PC 브라우저에서`);
  });

  it('「실사」라고 부르지 않는다', () => {
    for (const text of [html, game, llms, readme]) expect(text).not.toContain('실사');
  });
});

describe('한글 이름을 넣지 않는 자리', () => {
  it('제목(브라우저 탭)과 공유 카드', () => {
    expect(/<title>([^<]+)<\/title>/.exec(html)![1]).not.toContain('올아웃');
    for (const [tag] of html.matchAll(/<meta property="og:[^>]+>/g)) expect(tag).not.toContain('올아웃');
  });

  it('게임 정보에는 다른 이름으로 알리고, 사이트 이름 후보로는 알리지 않는다(검색 결과의 「ALL OUT GT」가 한글로 바뀔 수 있다)', () => {
    expect(node('VideoGame')).toMatchObject({ name: 'ALL OUT GT', alternateName: KO_NAME });
    expect(node('WebSite').name).toBe('ALL OUT GT');
    expect(node('WebSite')).not.toHaveProperty('alternateName');
  });
});

describe('모드 이름은 게임 메뉴와 같다', () => {
  // 메인 메뉴의 세 모드(src/ui/menu/screens/main.ts) — 고르면 가는 화면으로 찾는다
  const menu = read('src/ui/menu/screens/main.ts');
  const label = (screen: string): string => new RegExp(`label: '([^']+)'[^\\n]*ctx\\.go\\('${screen}'\\)`).exec(menu)![1]!;
  const [single, challenge, friends] = [label('setup'), label('challenge'), label('friends')];

  it('내 기록 표의 열', () => {
    const table = /<table class="laps"[\s\S]*?<\/table>/.exec(html)![0];
    expect([...table.matchAll(/<th scope="col">([^<]+?) <span/g)].map((m) => m[1])).toEqual([single, challenge]);
  });

  it('README와 llms.txt의 모드 소개', () => {
    for (const name of [single, challenge, friends]) {
      expect(readme).toContain(`**${name}**에서는`);
      expect(llms).toContain(`\n- ${name}: `);
    }
  });
});
