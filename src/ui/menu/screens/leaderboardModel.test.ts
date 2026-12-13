import { describe, expect, it } from 'vitest';
import { BOARD_TEXT, boardCourse, boardQuery, stepTab } from './leaderboardModel';

describe('전체 순위 화면 — 요청', () => {
  it('「전체」 탭은 등급 없이, 등급 탭은 그 등급으로 그 코스(트랙 × 노면)를 묻는다', () => {
    const course = { trackId: 'coast', surface: 'wet' } as const;
    expect(boardQuery(course, 'all')).toEqual({ trackId: 'coast', surface: 'wet' });
    expect(boardQuery(course, 'S')).toEqual({ trackId: 'coast', surface: 'wet', carClass: 'S' });
    expect(boardQuery(course, 'B')).toEqual({ trackId: 'coast', surface: 'wet', carClass: 'B' });
  });
});

describe('전체 순위 화면 — 등급 탭 ←→ · Q/E', () => {
  it('전체 · S · A · B 차례로 옮기고 끝에서 멈춘다(돌지 않는다 — 메뉴의 좌우 규칙)', () => {
    expect(stepTab('all', 1)).toBe('S');
    expect(stepTab('S', 1)).toBe('A');
    expect(stepTab('A', 1)).toBe('B');
    expect(stepTab('B', 1)).toBeUndefined();
    expect(stepTab('B', -1)).toBe('A');
    expect(stepTab('S', -1)).toBe('all');
    expect(stepTab('all', -1)).toBeUndefined();
  });
});

describe('전체 순위 화면 — 들어가는 곳의 코스', () => {
  it('그 트랙 × 지금 고른 날씨의 노면(맑음·안개 = 마름 · 비 = 젖음 · 눈 = 눈 — 기록 도전 칸과 같다)', () => {
    expect(boardCourse('coast', 'clear')).toEqual({ trackId: 'coast', surface: 'dry' });
    expect(boardCourse('coast', 'fog')).toEqual({ trackId: 'coast', surface: 'dry' });
    expect(boardCourse('city', 'rain')).toEqual({ trackId: 'city', surface: 'wet' });
    expect(boardCourse('city', 'snow')).toEqual({ trackId: 'city', surface: 'snow' });
  });

  it('기록 도전 트랙이 아니면(주소로만 여는 시험 트랙 · 없는 트랙) 순위표가 없다 — 서버도 묻지 않는다', () => {
    expect(boardCourse('proving', 'clear')).toBeUndefined();
    expect(boardCourse('nowhere', 'clear')).toBeUndefined();
  });

  it('들어가는 키의 이름은 「전체 순위」(결과 화면 · 기록 도전 설정 · 기록 화면이 같다)', () => {
    expect(BOARD_TEXT.open).toBe('전체 순위');
  });
});
