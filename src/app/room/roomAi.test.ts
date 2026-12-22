import { afterEach, describe, expect, it, vi } from 'vitest';
import { hashString } from '../../core/rng';
import { CARS } from '../../data/cars';
import { ROOM_RULES } from '../../online/room/version';
import { LINEUP, colorDistance, type RivalEntry } from '../lineup';
import { roomAi } from './roomAi';

/** 방 코드: 양 끝 · 이웃한 번호 · 고르게 흩은 것. */
const CODES = ['000000', '000001', '482913', '482914', '999999', ...Array.from({ length: 60 }, (_, i) => String((i * 16_661 + 7) % 1_000_000).padStart(6, '0'))];
const CLASSES = [null, 'S', 'A', 'B'] as const;
/** AI 번호는 0~6이다(사람이 적어도 하나라 일곱 대까지). */
const NUMBERS = [0, 1, 2, 3, 4, 5, 6];
const crew = (code: string, carClass: string | null): RivalEntry[] => NUMBERS.map((n) => roomAi(code, n, carClass));
const brief = (e: RivalEntry): string => `${e.driver.tag} ${e.spec.id} ${e.color}`;

describe.each(CLASSES)('방의 AI: 등급 %s', (carClass) => {
  it('번호끼리 드라이버 · 팀 · 색이 겹치지 않는다', () => {
    for (const code of CODES) {
      const all = crew(code, carClass);
      for (const keys of [all.map((e) => e.driver.name), all.map((e) => e.team.code), all.map((e) => e.paint)]) {
        expect(new Set<string | number>(keys).size, code).toBe(NUMBERS.length);
      }
      for (const e of all) expect(e.team.code).toBe(e.driver.team);
    }
  });

  it('같은 차가 여러 대면 색이 뚜렷이 다르다', () => {
    for (const code of CODES) {
      const all = crew(code, carClass);
      all.forEach((a, i) => all.slice(i + 1).filter((b) => b.spec.id === a.spec.id).forEach((b) => {
        expect(colorDistance(a.paint, b.paint), `${code}: ${brief(a)} · ${brief(b)}`).toBeGreaterThanOrEqual(LINEUP.minPaintDistance);
      }));
    }
  });

  it('다른 AI를 먼저 뽑았든, 더하거나 뺐든 같은 번호는 늘 같은 AI다', () => {
    for (const code of CODES) {
      const all = crew(code, carClass);
      expect([...NUMBERS].reverse().map((n) => roomAi(code, n, carClass)).reverse()).toEqual(all);
      expect([0, 2, 5].map((n) => roomAi(code, n, carClass))).toEqual([all[0], all[2], all[5]]);
    }
  });

  it('방이 다르면 AI도 다르다', () => {
    expect(new Set(CODES.map((code) => crew(code, carClass).map(brief).join())).size).toBe(CODES.length);
  });
});

describe('방의 AI가 타는 차', () => {
  it('등급을 정한 방이면 그 등급 차만, 차마다 고르게 나온다(대수 차이는 한 대 이하)', () => {
    for (const carClass of ['S', 'A', 'B']) {
      const pool = CARS.filter((c) => c.carClass === carClass);
      for (const code of CODES) {
        const ids = crew(code, carClass).map((e) => e.spec.id);
        const counts = pool.map((c) => ids.filter((id) => id === c.id).length);
        expect(counts.reduce((a, b) => a + b), code).toBe(NUMBERS.length);
        expect(Math.max(...counts) - Math.min(...counts), code).toBeLessThanOrEqual(1);
      }
    }
  });

  it('자유면 여러 등급에서 일곱 대가 모두 다른 차다', () => {
    for (const code of CODES) {
      const specs = crew(code, null).map((e) => e.spec);
      expect(new Set(specs.map((s) => s.id)).size, code).toBe(NUMBERS.length);
      expect(new Set(specs.map((s) => s.carClass)).size, code).toBeGreaterThan(1);
    }
  });

  it('모르는 등급이면 자유로 친다(방은 등급의 뜻을 보지 않는다)', () => {
    expect(crew('482913', 'Z')).toEqual(crew('482913', null));
  });
});

describe('모두의 화면에서 같게', () => {
  afterEach(() => vi.restoreAllMocks());

  it('Math의 난수와 초월 함수를 쓰지 않는다', () => {
    const banned = (['random', 'sin', 'cos', 'tan', 'atan', 'atan2', 'pow', 'exp', 'log', 'hypot'] as const).map((name) => vi.spyOn(Math, name));
    for (const carClass of CLASSES) crew('482913', carClass);
    for (const spy of banned) expect(spy).not.toHaveBeenCalled();
  });

  // 배정이 바뀐 게임과 옛 게임이 한 방에서 달리면 서로 다른 AI를 본다 → 버전이 섞이면 출발을 막는 ROOM_RULES가 같이 올라가야 한다
  it('배정이 바뀌면 ROOM_RULES를 올리고 이 값을 고친다', () => {
    const all = hashString(CODES.flatMap((code) => CLASSES.flatMap((c) => crew(code, c).map(brief))).join());
    expect({ rules: ROOM_RULES, all, sample: crew('482913', 'S').map(brief) }).toEqual({
      rules: 1,
      all: 361733968,
      sample: [
        'FAI bugatti-chiron-super-sport #1f7a3a',
        'WRE ferrari-812-competizione #2aa8e0',
        'LAS mclaren-720s #5b2a86',
        'HAL lamborghini-aventador-svj #0b3d91',
        'DUN mercedes-amg-gt-black-series #ff8a00',
        'QUE lamborghini-aventador-svj #ffcc00',
        'GRA mercedes-amg-gt-black-series #c9ced6',
      ],
    });
  });
});
