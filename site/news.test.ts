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
  // 첫 화면에는 맨 위 NEWS_MAX줄만 보이고 나머지는 「업데이트 기록」 창에 있다(renderNews · renderLog).
  it('최신순이고, 항목마다 커밋이 있고, 탭 분류 안에 있다', () => {
    const dates = NEWS.map((n) => n.date);
    expect([...dates].sort().reverse()).toEqual(dates);
    for (const n of NEWS) {
      expect(n.source).toMatch(/^[0-9a-f]{7,40}$/);
      expect(NEWS_TABS).toContain(n.tag);
      // 공지 제목은 명사로 끝내고, 느낌표·대시를 쓰지 않는다.
      expect(n.title).not.toMatch(/[!—–]|요$|다$/);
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
  });
  it('첫 화면 줄 수만큼만 그린다', () => {
    const many = Array.from({ length: NEWS_MAX + 3 }, () => item('2026-12-01'));
    expect(renderNews(many).match(/news__row/g)).toHaveLength(NEWS_MAX);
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
});
