import { describe, expect, it } from 'vitest';
import { SURFACES, surfaceOf, type Surface } from '../../../data/challenge';
import { WEATHERS } from '../../../data/conditions';
import type { ChallengeSlot, GhostEntry, GhostStore } from '../../../save/ghostStore';
import { BOARD_LABEL } from '../../copy';
import { PICK_ENTER, PICK_MOVE, boardCourse, boardQuery, recordsBoardCourse, stepTab, weatherFor } from './leaderboardModel';

describe('랭킹 화면 — 줄 고르기 조작 안내(UI/UX 검토 문구)', () => {
  it('「↑↓ 상대 · Enter 겨루기」', () => {
    expect([PICK_MOVE, PICK_ENTER].map((p) => [p.keys.join(''), p.label])).toEqual([
      ['↑↓', '상대'],
      ['Enter', '겨루기'],
    ]);
  });
});

describe('랭킹에서 줄을 고른 코스의 날씨(1-c 설계 2-1) — 기록 도전 설정을 그 노면에 맞춘다', () => {
  it('지금 날씨가 그 노면이면 그대로(마름 = 맑음·안개 · 젖음 = 비 · 눈 = 눈)', () => {
    expect(weatherFor('dry', 'clear')).toBe('clear');
    expect(weatherFor('dry', 'fog')).toBe('fog');
    expect(weatherFor('wet', 'rain')).toBe('rain');
    expect(weatherFor('snow', 'snow')).toBe('snow');
  });

  it('아니면 그 노면의 날씨: 마름 = 맑음 · 젖음 = 비 · 눈 = 눈', () => {
    expect(weatherFor('dry', 'rain')).toBe('clear');
    expect(weatherFor('dry', 'snow')).toBe('clear');
    expect(weatherFor('wet', 'clear')).toBe('rain');
    expect(weatherFor('wet', 'fog')).toBe('rain');
    expect(weatherFor('wet', 'snow')).toBe('rain');
    expect(weatherFor('snow', 'clear')).toBe('snow');
    expect(weatherFor('snow', 'rain')).toBe('snow');
  });

  it('어느 날씨에서 골라도 맞춘 날씨의 노면은 고른 코스의 노면(기록 도전 칸이 같다)', () => {
    for (const surface of SURFACES) for (const now of WEATHERS) expect(surfaceOf(weatherFor(surface, now))).toBe(surface);
  });
});

describe('랭킹 화면 — 요청', () => {
  it('「전체」 탭은 등급 없이, 등급 탭은 그 등급으로 그 코스(트랙 × 노면)를 묻는다', () => {
    const course = { trackId: 'coast', surface: 'wet' } as const;
    expect(boardQuery(course, 'all')).toEqual({ trackId: 'coast', surface: 'wet' });
    expect(boardQuery(course, 'S')).toEqual({ trackId: 'coast', surface: 'wet', carClass: 'S' });
    expect(boardQuery(course, 'B')).toEqual({ trackId: 'coast', surface: 'wet', carClass: 'B' });
  });
});

describe('랭킹 화면 — 등급 탭 ←→ · Q/E', () => {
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

describe('랭킹 화면 — 들어가는 곳의 코스', () => {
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

  it('들어가는 키의 이름은 「랭킹」(결과 화면 · 기록 도전 설정 · 기록 화면이 같다)', () => {
    expect(BOARD_LABEL).toBe('랭킹');
  });
});

describe('기록 화면의 L — 내 기록이 있는 노면', () => {
  /** 이 기기의 기록 도전 기록: 해안 코스에서 기록이 있는 노면들. */
  const mine = (...surfaces: Surface[]): Pick<GhostStore, 'slot'> => ({
    slot: (trackId: string, surface: Surface): ChallengeSlot | undefined =>
      trackId === 'coast' && surfaces.includes(surface) ? { best: { lapMs: 90_000 } as GhostEntry, cars: {} } : undefined,
  });

  it('지금 고른 날씨의 노면에 기록이 있으면 그 노면', () => {
    expect(recordsBoardCourse('coast', 'rain', mine('dry', 'wet'))).toEqual({ trackId: 'coast', surface: 'wet' });
    expect(recordsBoardCourse('coast', 'fog', mine('dry', 'snow'))).toEqual({ trackId: 'coast', surface: 'dry' });
  });

  it('없으면 기록이 있는 첫 칸(마름 → 젖음 → 눈) — 젖은 노면 기록만 있는 사람이 맑음에서 눌러도 자기 줄이 있는 순위', () => {
    expect(recordsBoardCourse('coast', 'clear', mine('wet'))).toEqual({ trackId: 'coast', surface: 'wet' });
    expect(recordsBoardCourse('coast', 'clear', mine('snow', 'wet'))).toEqual({ trackId: 'coast', surface: 'wet' });
    expect(recordsBoardCourse('coast', 'snow', mine('dry', 'wet'))).toEqual({ trackId: 'coast', surface: 'dry' });
  });

  it('하나도 없으면 지금 고른 날씨의 노면(기록 도전 설정의 L과 같다)', () => {
    expect(recordsBoardCourse('coast', 'rain', mine())).toEqual({ trackId: 'coast', surface: 'wet' });
    expect(recordsBoardCourse('city', 'snow', mine('dry'))).toEqual({ trackId: 'city', surface: 'snow' });
  });

  it('기록 도전 트랙이 아니면 순위표가 없다', () => {
    expect(recordsBoardCourse('proving', 'clear', mine('dry'))).toBeUndefined();
  });
});
