import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import type { GhostEntry } from '../src/save/ghostStore';
import { GHOSTS_KEY, STILL_MOTION, testGhosts } from '../src/save/ghostTestKit';
import { SAVE_KEY, SaveStore, type StorageLike } from '../src/save/store';
import { readBestLap, readReturning } from './returning';

const store = (items: Record<string, unknown>): Pick<Storage, 'getItem'> => ({
  getItem: (k) => (k in items ? (typeof items[k] === 'string' ? (items[k] as string) : JSON.stringify(items[k])) : null),
});

describe('readReturning', () => {
  it('처음 온 사람(저장 없음)은 null', () => {
    expect(readReturning(store({}))).toBeNull();
    expect(readReturning(null)).toBeNull();
  });

  it('깨진 저장은 조용히 null', () => {
    expect(readReturning(store({ 'apex-overdrive:save': '{oops' }))).toBeNull();
  });

  it('레이스 기록: 지난번 차, 서킷 순서대로 최고 랩, 레이스 수', () => {
    const r = readReturning(
      store({
        'apex-overdrive:save': {
          version: 3,
          last: { carId: 'porsche-911-gt3-rs' },
          records: { city: { bestLapMs: 95_432 }, coast: { bestLapMs: 63_061 }, proving: { bestLapMs: 30_000 } },
          stats: { races: 4, wins: 1 },
        },
      }),
    );
    expect(r?.carId).toBe('porsche-911-gt3-rs');
    expect(r?.challenge).toEqual({ track: 'coast', ghost: false });
    expect(r?.facts).toEqual([
      ['지난번에 탄 차', 'Porsche 911 GT3 RS'],
      ['크레센트 베이 최고 랩', '1:03.061'],
      ['네오 시티 최고 랩', '1:35.432'],
      ['레이스', '4회 · 우승 1회'],
    ]);
  });

  it('기록 도전만 한 사람도 다시 온 사람으로 보고, 더 빠른 랩을 쓴다', () => {
    const r = readReturning(
      store({
        'apex-overdrive:save': { version: 3, records: { coast: { bestLapMs: 64_000 } } },
        'apex-overdrive:ghosts': { version: 2, slots: { 'coast:wet': { best: { lapMs: 70_000 } }, 'coast:dry': { best: { lapMs: 62_500 } } } },
      }),
    );
    expect(r?.facts).toEqual([['크레센트 베이 최고 랩', '1:02.500']]);
    expect(r?.challenge).toEqual({ track: 'coast', ghost: true });
  });

  it('모르는 차와 음수 값은 보이지 않는다', () => {
    const r = readReturning(store({ 'apex-overdrive:save': { version: 3, last: { carId: 'nope' }, stats: { races: 2, wins: -3 } } }));
    expect(r?.carId).toBeUndefined();
    expect(r?.challenge).toBeUndefined();
    expect(r?.facts).toEqual([['레이스', '2회 · 우승 0회']]);
  });

  it('기록 깨러 가기: 고스트가 남은 칸의 서킷과 날씨(젖은 노면 = 비)', () => {
    const r = readReturning(
      store({
        'apex-overdrive:save': { version: 3, records: { coast: { bestLapMs: 64_000 } } },
        'apex-overdrive:ghosts': { version: 2, slots: { 'city:wet': { best: { lapMs: 99_000 } } } },
      }),
    );
    expect(r?.challenge).toEqual({ track: 'city', weather: 'rain', ghost: true });
  });

  it('최고 랩이 없는 빈 고스트 칸만 있으면 처음 온 사람으로 본다', () => {
    expect(readReturning(store({ 'apex-overdrive:ghosts': { version: 2, slots: { 'coast:dry': {}, 'city:wet': { best: null } } } }))).toBeNull();
  });
});

describe('게임이 이번 업데이트에서 한 번 비운 옛 기록(사용자 결정 2026-12-13)은 세지 않는다', () => {
  const oldSave = { version: 2, last: { carId: 'porsche-911-gt3-rs' }, records: { coast: { bestLapMs: 63_061 } }, stats: { races: 4, wins: 1 } };
  const oldGhosts = { version: 1, slots: { 'city:wet': { best: { lapMs: 92_480 } } } };

  it('레이스 저장 버전 2의 기록·통산만 있으면 처음 온 사람이고 최고 랩도 없다', () => {
    expect(readReturning(store({ 'apex-overdrive:save': oldSave }))).toBeNull();
    expect(readBestLap(store({ 'apex-overdrive:save': oldSave }))).toBeNull();
    // 버전이 없는 저장도 게임은 옛 저장(0)으로 본다.
    expect(readReturning(store({ 'apex-overdrive:save': { ...oldSave, version: undefined } }))).toBeNull();
  });

  it('기록 도전 저장 버전 1의 칸은 읽지 않는다', () => {
    expect(readReturning(store({ 'apex-overdrive:ghosts': oldGhosts }))).toBeNull();
    expect(readBestLap(store({ 'apex-overdrive:ghosts': oldGhosts }))).toBeNull();
  });

  it('다음 판이 쓴 기록 도전 저장(버전 3)은 게임처럼 그대로 읽는다', () => {
    const r = readReturning(store({ 'apex-overdrive:ghosts': { ...oldGhosts, version: 3 } }));
    expect(r?.facts).toEqual([['네오 시티 최고 랩', '1:32.480']]);
    expect(r?.challenge).toEqual({ track: 'city', weather: 'rain', ghost: true });
  });

  it('옛 레이스 저장 + 새 기록 도전 저장: 기록은 기록 도전 것만, 지난번 차는 게임처럼 남는다', () => {
    const items = {
      'apex-overdrive:save': { ...oldSave, records: { coast: { bestLapMs: 50_000 }, city: { bestLapMs: 80_000 } } },
      'apex-overdrive:ghosts': { version: 2, slots: { 'coast:dry': { best: { lapMs: 62_500 } } } },
    };
    const r = readReturning(store(items));
    expect(r?.carId).toBe('porsche-911-gt3-rs');
    expect(r?.facts).toEqual([
      ['지난번에 탄 차', 'Porsche 911 GT3 RS'],
      ['크레센트 베이 최고 랩', '1:02.500'],
    ]);
    expect(r?.challenge).toEqual({ track: 'coast', ghost: true });
    expect(readBestLap(store(items))).toMatchObject({ track: 'coast', ms: 62_500 });
  });
});

/** 메모리 저장소(게임 저장소 시험용). */
class MemStorage implements StorageLike {
  readonly map = new Map<string, string>();
  getItem(k: string): string | null {
    return this.map.get(k) ?? null;
  }
  setItem(k: string, v: string): void {
    this.map.set(k, v);
  }
  removeItem(k: string): void {
    this.map.delete(k);
  }
}

describe('게임 저장소(src/save)와 같은 기준', () => {
  // 문자열 '3'·null은 숫자가 아니라 버전 없음으로 읽힌다(레이스 저장은 0 = 옛 저장, 기록 도전 저장은 버전 없음 = 읽음).
  const VERSIONS = [undefined, null, '3', 1, 2, 3, 4];

  it('레이스 저장: 게임이 기록을 남기는 버전에서만 랜딩도 최고 랩을 읽는다', () => {
    for (const version of VERSIONS) {
      const raw = JSON.stringify({ version, last: { carId: 'mclaren-720s' }, records: { coast: { bestLapMs: 63_061, carId: 'mclaren-720s' } }, stats: { races: 2, wins: 0 } });
      const mem = new MemStorage();
      mem.setItem(SAVE_KEY, raw);
      const game = new SaveStore(mem).data;
      expect(readBestLap(mem)?.ms, `version ${version}`).toBe(game.records.coast?.bestLapMs);
      expect(readReturning(mem) !== null, `version ${version}`).toBe(game.stats.races > 0);
    }
  });

  it('기록 도전 저장: 게임이 칸을 읽는 버전에서만 랜딩도 읽는다', () => {
    const best: GhostEntry = {
      format: 1,
      sim: 2,
      trackId: 'coast',
      surface: 'dry',
      carId: 'mazda-rx7',
      paint: 0xff0000,
      timeOfDay: 'day',
      weather: 'clear',
      assists: 0,
      lapMs: 62_500,
      date: '2026-12-13T00:00:00.000Z',
      motion: STILL_MOTION,
      inputs: '',
      marks: '',
    };
    for (const version of VERSIONS) {
      const raw = JSON.stringify({ version, slots: { 'coast:dry': { best, cars: {} } } });
      const mem = new MemStorage();
      mem.setItem('apex-overdrive:ghosts', raw); // 랜딩이 읽는 키
      mem.setItem(GHOSTS_KEY, raw); // 같은 원문을 게임 사본으로
      const game = testGhosts(mem).slot('coast', 'dry')?.best?.lapMs;
      expect(readBestLap(mem)?.ms, `version ${version}`).toBe(game);
      expect(readReturning(mem) !== null, `version ${version}`).toBe(game !== undefined);
    }
  });
});

/**
 * 랜딩 머리의 인라인 스크립트(그리기 전에 html[data-returning]을 적는다)를 데스크톱 브라우저 흉내 속에서 돌린다.
 * 그린 뒤 site/main.ts가 readReturning으로 다시 적으므로 둘이 다르면 화면이 한 번 바뀐다.
 */
function inlineReturning(items: Record<string, unknown>): boolean {
  const html = readFileSync(new URL('./index.html', import.meta.url), 'utf8');
  const code = /<script>([\s\S]*?)<\/script>/.exec(html)![1]!.replace('%GAME_PARAMS%', '[]');
  const root = { classList: { add() {}, remove() {} }, dataset: {} as Record<string, string>, style: {} };
  runInNewContext(code, {
    document: { documentElement: root },
    location: { pathname: '/', search: '', hash: '' },
    URLSearchParams,
    matchMedia: () => ({ matches: false }),
    navigator: { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', platform: 'MacIntel' },
    localStorage: store(items),
    sessionStorage: { getItem: () => '1' },
    setTimeout: () => 0,
  });
  return root.dataset.returning === '1';
}

describe('머리의 인라인 스크립트도 readReturning과 같은 판정', () => {
  const cases: [string, Record<string, unknown>][] = [
    ['저장 없음', {}],
    ['깨진 저장', { 'apex-overdrive:save': '{oops' }],
    ['레이스 기록(버전 3)', { 'apex-overdrive:save': { version: 3, records: { coast: { bestLapMs: 63_061 } } } }],
    ['레이스 수만(버전 3)', { 'apex-overdrive:save': { version: 3, stats: { races: 2 } } }],
    ['옛 레이스 저장(버전 2)', { 'apex-overdrive:save': { version: 2, records: { coast: { bestLapMs: 63_061 } }, stats: { races: 4 } } }],
    ['버전 없는 레이스 저장', { 'apex-overdrive:save': { records: { coast: { bestLapMs: 63_061 } }, stats: { races: 4 } } }],
    ['기록 도전(버전 2)', { 'apex-overdrive:ghosts': { version: 2, slots: { 'coast:dry': { best: { lapMs: 62_500 } } } } }],
    ['옛 기록 도전(버전 1)', { 'apex-overdrive:ghosts': { version: 1, slots: { 'coast:dry': { best: { lapMs: 62_500 } } } } }],
    ['다음 판 기록 도전(버전 3)', { 'apex-overdrive:ghosts': { version: 3, slots: { 'coast:dry': { best: { lapMs: 62_500 } } } } }],
    ['빈 기록 도전 칸', { 'apex-overdrive:ghosts': { version: 2, slots: { 'coast:dry': {} } } }],
    ['문자열 버전 레이스 저장', { 'apex-overdrive:save': { version: '3', records: { coast: { bestLapMs: 63_061 } }, stats: { races: 4 } } }],
    ['null 버전 기록 도전', { 'apex-overdrive:ghosts': { version: null, slots: { 'coast:dry': { best: { lapMs: 62_500 } } } } }],
    [
      '옛 레이스 저장 + 새 기록 도전',
      {
        'apex-overdrive:save': { version: 2, records: { coast: { bestLapMs: 63_061 } } },
        'apex-overdrive:ghosts': { version: 2, slots: { 'city:wet': { best: { lapMs: 92_480 } } } },
      },
    ],
    [
      '새 레이스 저장 + 옛 기록 도전',
      {
        'apex-overdrive:save': { version: 3, stats: { races: 1 } },
        'apex-overdrive:ghosts': { version: 1, slots: { 'city:wet': { best: { lapMs: 92_480 } } } },
      },
    ],
  ];
  it.each(cases)('%s', (_, items) => {
    expect(inlineReturning(items)).toBe(readReturning(store(items)) !== null);
  });

  it('흉내가 실제로 판정한다(다시 온 사람이면 data-returning)', () => {
    expect(inlineReturning({ 'apex-overdrive:save': { version: 3, stats: { races: 2 } } })).toBe(true);
    expect(inlineReturning({})).toBe(false);
  });
});
