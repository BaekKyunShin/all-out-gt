import { describe, expect, it } from 'vitest';
import { latestNews } from './news';

describe('기록 띠: 최신 소식(latestNews)', () => {
  it('목록 맨 위 소식의 제목·날짜를 그린다', () => {
    const html = latestNews([
      { date: '2026-12-12', tag: '공지', title: '새 <소식>', source: 'abc1234' },
      { date: '2026-12-01', tag: '업데이트', title: '옛 소식', source: 'def5678' },
    ]);
    expect(html).toContain('새 &lt;소식&gt;');
    expect(html).toContain('<time datetime="2026-12-12">12.12(토)</time>');
    expect(html).not.toContain('옛 소식');
  });
  it('소식이 없으면 빈 문자열', () => {
    expect(latestNews([])).toBe('');
  });
});
