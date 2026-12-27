import { describe, expect, it } from 'vitest';
import { NEWS, NEWS_MAX, NEWS_TABS, newsDate, pruneNewsTabs, renderLog, renderNews } from './news';

describe('newsDate', () => {
  it('월.일(요일) 형식, 요일은 달력으로 계산한다', () => {
    expect(newsDate('2026-12-12')).toBe('12.12(토)');
    expect(newsDate('2026-12-07')).toBe('12.7(월)');
    expect(newsDate('2026-11-30')).toBe('11.30(월)');
  });
});

describe('NEWS', () => {
  // 첫 화면에는 탭마다 맨 위 NEWS_MAX줄만 보이고 나머지는 「지난 소식 모두 보기」로 여는 소식 창에 있다(renderNews · renderLog).
  it('최신순이고, 항목마다 커밋이 있고, 탭 분류 안에 있다', () => {
    const dates = NEWS.map((n) => n.date);
    expect([...dates].sort().reverse()).toEqual(dates);
    for (const n of NEWS) {
      expect(n.source).toMatch(/^[0-9a-f]{7,40}$/);
      expect(NEWS_TABS).toContain(n.tag);
      // 제목은 명사로 끝내고 대시를 쓰지 않는다. 느낌표는 업데이트에만(사용자가 고른 알프스 소식, 2026-12-24) — 공지에는 쓰지 않는다.
      expect(n.title).not.toMatch(/[—–]|요$|다$/);
      if (n.tag === '공지') expect(n.title).not.toContain('!');
    }
  });
});

describe('renderNews', () => {
  it('태그 제목 날짜(요일) 줄을 그리고, 글자를 이스케이프한다', () => {
    const html = renderNews([{ date: '2026-12-12', tag: '공지', title: 'A <b> & "c"', source: 'abc1234' }]);
    expect(html).toContain('data-tag="공지"');
    expect(html).toContain('data-t="공지">공지</span>');
    expect(html).toContain('A &lt;b&gt; &amp; &quot;c&quot;');
    expect(html).toContain('<time class="news__date" datetime="2026-12-12">12.12(토)</time>');
    expect(html).toContain('href="#info-log" data-info-open="log"');
    expect(html).not.toMatch(/github/i);
  });
});

describe('renderNews N 표시', () => {
  const item = (date: string) => ({ date, tag: '업데이트' as const, title: 't', source: 'abc1234' });
  it('빌드 날짜에서 사흘 안의 소식에만 붙고, 날짜를 모르면 붙이지 않는다', () => {
    expect(renderNews([item('2026-12-12')], '2026-12-12')).toContain('news__new');
    expect(renderNews([item('2026-12-10')], '2026-12-12')).toContain('news__new');
    expect(renderNews([item('2026-12-09')], '2026-12-12')).not.toContain('news__new');
    expect(renderNews([item('2026-12-12')])).not.toContain('news__new');
    // 밤에 올리며 다음 날로 적은 소식
    expect(renderNews([item('2026-12-13')], '2026-12-12')).toContain('news__new');
  });
  it('첫 화면 줄 수만큼만 그린다', () => {
    const many = Array.from({ length: NEWS_MAX + 3 }, () => item('2026-12-01'));
    expect(renderNews(many).match(/news__row/g)).toHaveLength(NEWS_MAX);
  });
});

describe('소식이 많을 때', () => {
  const row = (tag: '공지' | '업데이트', n: number) => ({ date: '2026-12-01', tag, title: `${tag} ${n}`, source: 'abc1234' });
  // 최신부터 업데이트 일곱, 그 뒤로 공지 일곱
  const many = [...Array.from({ length: 7 }, (_, i) => row('업데이트', i + 1)), ...Array.from({ length: 7 }, (_, i) => row('공지', i + 1))];
  const titles = (html: string): string[] => [...html.matchAll(/news__title">([^<]+)</g)].map((m) => m[1]!);

  it('탭마다 그 분류의 최근 줄이 다 차게 그린다. 「전체」에 안 드는 줄은 숨겨 둔다', () => {
    const html = renderNews(many);
    expect(titles(html)).toEqual(['업데이트 1', '업데이트 2', '업데이트 3', '업데이트 4', '업데이트 5', '공지 1', '공지 2', '공지 3', '공지 4', '공지 5']);
    const hidden = [...html.matchAll(/<li class="news__row" data-tag="([^"]+)" data-older hidden>/g)].map((m) => m[1]);
    expect(hidden).toEqual(Array(5).fill('공지'));
  });
  it('맨 위 줄들에 없는 분류도 지난 소식이 있으면 탭을 남긴다', () => {
    const tab = '<button type="button" role="tab" data-tab="공지">공지</button>';
    expect(pruneNewsTabs(tab, many)).toBe(tab);
  });
});

describe('pruneNewsTabs', () => {
  const tabs = NEWS_TABS.map((t) => `            <button type="button" role="tab" aria-selected="false" data-tab="${t}" tabindex="-1">${t}</button>\n`).join('');
  const item = (tag: '공지' | '업데이트') => ({ date: '2026-12-01', tag, title: 't', source: 'abc1234' });
  it('보이는 소식에 없는 분류의 탭은 빼고, 「전체」는 늘 남긴다', () => {
    const out = pruneNewsTabs(tabs, [item('업데이트'), item('업데이트')]);
    expect(out).toContain('data-tab="전체"');
    expect(out).toContain('data-tab="업데이트"');
    expect(out).not.toContain('data-tab="공지"');
  });
  it('지금 소식은 두 분류가 다 있어 탭이 그대로다', () => {
    expect(pruneNewsTabs(tabs)).toBe(tabs);
  });
});

describe('renderLog', () => {
  it('모든 소식을 날짜·분류·제목으로 그리고, 바깥 링크가 없다', () => {
    const html = renderLog();
    expect(html.match(/<li>/g)).toHaveLength(NEWS.length);
    expect(html).not.toContain('href');
    expect(html).toContain('data-t="업데이트"');
  });
  it('해가 바뀌면 해마다 머리줄을 넣는다. 한 해뿐이면 넣지 않는다', () => {
    const at = (date: string) => ({ date, tag: '업데이트' as const, title: date, source: 'abc1234' });
    const html = renderLog([at('2027-01-02'), at('2026-12-31'), at('2026-12-23')]);
    expect([...html.matchAll(/<li class="log__year">(\d+)<\/li>|<time datetime="([^"]+)"/g)].map((m) => m[1] ?? m[2])).toEqual(['2027', '2027-01-02', '2026', '2026-12-31', '2026-12-23']);
    expect(renderLog([at('2026-12-31'), at('2026-12-23')])).not.toContain('log__year');
  });
});
