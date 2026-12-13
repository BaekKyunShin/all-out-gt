import { describe, expect, it } from 'vitest';
import { latestNews } from './news';
import { readBestLap } from './returning';

const store = (items: Record<string, unknown>): Pick<Storage, 'getItem'> => ({
  getItem: (k) => (k in items ? (typeof items[k] === 'string' ? (items[k] as string) : JSON.stringify(items[k])) : null),
});

describe('기록 띠: 내 최고 랩(readBestLap)', () => {
  it('저장이 없거나 깨졌으면 null(「아직 기록이 없어요」)', () => {
    expect(readBestLap(null)).toBeNull();
    expect(readBestLap(store({}))).toBeNull();
    expect(readBestLap(store({ 'apex-overdrive:save': '{oops', 'apex-overdrive:ghosts': 'null' }))).toBeNull();
  });

  it('레이스만 했고 랩 기록이 없으면 null', () => {
    expect(readBestLap(store({ 'apex-overdrive:save': { version: 3, stats: { races: 3 } } }))).toBeNull();
  });

  it('두 서킷과 기록 도전 칸을 모두 보고 가장 빠른 랩 하나를 1:02.847 꼴로 서킷 이름과 함께', () => {
    const r = readBestLap(
      store({
        'apex-overdrive:save': { version: 3, records: { coast: { bestLapMs: 63_061 }, city: { bestLapMs: 95_432 } } },
        'apex-overdrive:ghosts': { version: 2, slots: { 'coast:wet': { best: { lapMs: 62_847 } }, 'city:dry': { best: { lapMs: 70_000 } } } },
      }),
    );
    expect(r).toEqual({ track: 'coast', name: '크레센트 베이', ms: 62_847, time: '1:02.847' });
  });

  it('숨은 연습장(proving)과 0·음수·숫자 아닌 값은 세지 않는다', () => {
    const r = readBestLap(
      store({
        'apex-overdrive:save': { version: 3, records: { proving: { bestLapMs: 20_000 }, coast: { bestLapMs: 0 }, city: { bestLapMs: '1' } } },
        'apex-overdrive:ghosts': { version: 2, slots: { 'city:snow': { best: { lapMs: 101_005 } }, 'coast:dry': { best: { lapMs: -5 } } } },
      }),
    );
    expect(r).toEqual({ track: 'city', name: '네오 시티', ms: 101_005, time: '1:41.005' });
  });
});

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
