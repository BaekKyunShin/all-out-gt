import { describe, expect, it } from 'vitest';
import { NEWS, NEWS_TABS, newsDate, renderNews } from './news';

describe('newsDate', () => {
  it('월.일(요일) 형식, 요일은 달력으로 계산한다', () => {
    expect(newsDate('2026-12-12')).toBe('12.12(토)');
    expect(newsDate('2026-12-07')).toBe('12.7(월)');
    expect(newsDate('2026-11-30')).toBe('11.30(월)');
  });
});

describe('NEWS', () => {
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
  it('[태그] 제목 날짜(요일) 줄을 그리고, 글자를 이스케이프한다', () => {
    const html = renderNews([{ date: '2026-12-12', tag: '공지', title: 'A <b> & "c"', source: 'abc1234' }]);
    expect(html).toContain('data-tag="공지"');
    expect(html).toContain('[공지]');
    expect(html).toContain('A &lt;b&gt; &amp; &quot;c&quot;');
    expect(html).toContain('<time class="news__date" datetime="2026-12-12">12.12(토)</time>');
    expect(html).toContain('https://github.com/BaekKyunShin/all-out-gt/commit/abc1234');
  });
});
