import { describe, expect, it } from 'vitest';
import { createRng, type Rng } from '../core/rng';
import { CARS as ALL_CARS } from '../data/cars';
import { TRACKS as ALL_TRACKS } from '../data/tracks';
import type { RaceResult, RaceTrackRow } from '../online/types';
import { emptyCopy, mergeCopies, parseCopy, serialize, type LocalRace, type RaceCopy, type Settled } from './raceCopy';

/**
 * 두 탭의 레이스 사본 합치기 성질(무작위): 어느 탭에서 어느 차례로 합쳐도 같은 사본이 나와야 두 탭이 서로 끝없이 고쳐 쓰지 않는다.
 * 사본은 판 번호·시각을 좁은 범위에서 뽑아 같은 판·같은 시각이 자주 겹치게 한다(같은 번호에 내용이 다른 판도 — 생기지 않지만 순서와 상관없어야 한다).
 * 크기는 상한(MAX_LOCAL 50 · MAX_SETTLED 200)보다 한참 작다: 상한에 걸려 버린 판은 그 판을 아직 가진 탭과 합치는 차례에 따라 남기도 하므로
 * 결합은 상한 안에서만 성립한다(대칭·멱등은 늘).
 */

const TRIALS = 300;

const uuid = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const iso = (minute: number): string => new Date(Date.UTC(2026, 11, 14, 10, minute)).toISOString();

const TRACKS = ['coast', 'city'] as const;
const CARS = ['mazda-rx7', 'porsche-911-gt3-rs'] as const;
const TIMES = ['day', 'night'] as const;
const WEATHERS = ['clear', 'rain'] as const;

/** 칸 차례는 checkRaceResult·readRow가 내는 차례와 같게(원문 왕복을 글자로 견준다). */
function raceResult(r: Rng): RaceResult {
  return {
    id: uuid(r.int(1, 10)),
    trackId: r.pick(TRACKS),
    carId: r.pick(CARS),
    timeOfDay: r.pick(TIMES),
    weather: r.pick(WEATHERS),
    bestLapMs: r.chance(0.2) ? null : r.int(80_000, 80_010),
    won: r.chance(0.5),
    distanceKm: r.pick([0, 3, 9.9, 12.5]),
  };
}

function row(r: Rng, trackId: string): RaceTrackRow {
  const counts = { races: r.int(0, 9), wins: r.int(0, 3), distanceKm: r.pick([0, 10.1, 50]) };
  if (r.chance(0.3)) return { trackId, ...counts };
  return { trackId, best: { lapMs: r.int(80_000, 80_010), carId: r.pick(CARS), timeOfDay: r.pick(TIMES), weather: r.pick(WEATHERS), date: iso(r.int(0, 9)) }, ...counts };
}

function list<T>(r: Rng, max: number, make: (r: Rng) => T): T[] {
  return Array.from({ length: r.int(0, max) }, () => make(r));
}

function copy(r: Rng): RaceCopy {
  const server = r.chance(0.3) ? null : { rows: TRACKS.filter(() => r.chance(0.6)).map((t) => row(r, t)), at: iso(r.int(0, 4)) };
  const settled = list(r, 5, (x): Settled => ({ id: uuid(x.int(1, 10)), date: iso(x.int(0, 9)) }));
  const local = list(r, 8, (x): LocalRace => ({ result: raceResult(x), date: iso(x.int(0, 9)), sent: x.chance(0.5) }));
  return { server, settled, local };
}

/** 시드마다 사본 셋. 실패하면 그 시드를 알린다. */
function eachTrial(check: (a: RaceCopy, b: RaceCopy, c: RaceCopy, seed: number) => void): void {
  for (let seed = 1; seed <= TRIALS; seed++) {
    const r = createRng(seed);
    check(copy(r), copy(r), copy(r), seed);
  }
}

describe('mergeCopies — 두 탭의 레이스 사본 합치기 성질(무작위)', () => {
  it('대칭: (a, b)와 (b, a)가 같은 사본', () => {
    eachTrial((a, b, _c, seed) => {
      expect(serialize(mergeCopies(a, b)), `시드 ${seed}`).toBe(serialize(mergeCopies(b, a)));
    });
  });

  it('멱등: 합친 사본을 자기와 다시 합치거나 빈 사본과 합쳐도 그대로 — 어느 사본이든 자기와 합치면 빈 사본과 합친 것과 같다', () => {
    eachTrial((a, b, _c, seed) => {
      const m = mergeCopies(a, b);
      expect(serialize(mergeCopies(m, m)), `시드 ${seed}`).toBe(serialize(m));
      expect(serialize(mergeCopies(m, emptyCopy())), `시드 ${seed}`).toBe(serialize(m));
      expect(serialize(mergeCopies(a, a)), `시드 ${seed}`).toBe(serialize(mergeCopies(a, emptyCopy())));
    });
  });

  it('결합(상한 안): 세 탭을 어느 차례로 합쳐도 같은 사본', () => {
    eachTrial((a, b, c, seed) => {
      const want = serialize(mergeCopies(mergeCopies(a, b), c));
      expect(serialize(mergeCopies(a, mergeCopies(b, c))), `시드 ${seed}`).toBe(want);
      expect(serialize(mergeCopies(mergeCopies(c, a), b)), `시드 ${seed}`).toBe(want);
    });
  });

  it('넘긴 사본은 바꾸지 않는다', () => {
    eachTrial((a, b, _c, seed) => {
      const before = JSON.stringify([a, b]);
      mergeCopies(a, b);
      expect(JSON.stringify([a, b]), `시드 ${seed}`).toBe(before);
    });
  });
});

describe('parseCopy · serialize — 사본 원문 왕복(무작위)', () => {
  it('쓴 원문을 다시 읽으면 같은 사본, 다시 쓰면 같은 원문(탭마다 같은 꼴 — 원문을 견주는 다른 탭 합치기가 멈춘다)', () => {
    eachTrial((a, b, _c, seed) => {
      for (const x of [a, mergeCopies(a, b)]) {
        const raw = serialize(x);
        const read = parseCopy(raw);
        expect(read, `시드 ${seed}`).toEqual(x);
        expect(serialize(read as RaceCopy), `시드 ${seed}`).toBe(raw);
      }
    });
  });
});

describe('저장 꼴 버전', () => {
  it('읽기 검사가 아는 서킷과 차가 바뀌면 버전도 올린다 — 안 올리면 배포 날 옛 탭이 모르는 서킷의 판을 지우고 새 탭이 되살리기를 끝없이 되풀이한다', () => {
    const { version } = JSON.parse(serialize(emptyCopy())) as { version: number };
    expect({ version, tracks: ALL_TRACKS.map((t) => t.id).sort(), cars: ALL_CARS.map((c) => c.id).sort() }, 'raceCopy.ts의 VERSION을 올리고 이 목록을 고친다').toEqual({
      version: 3,
      tracks: ['alpine', 'canyon', 'city', 'coast', 'proving'],
      cars: [
        'audi-r8-v10',
        'bmw-m4-csl',
        'bugatti-chiron-super-sport',
        'ferrari-812-competizione',
        'ford-mustang-gt500',
        'lamborghini-aventador-svj',
        'mazda-rx7',
        'mclaren-720s',
        'mercedes-amg-gt-black-series',
        'nissan-gtr-nismo',
        'porsche-911-gt3-rs',
        'porsche-taycan-turbo-gt',
      ],
    });
  });

  it('협곡이 없던 빌드의 사본(2)은 꼴이 같으니 못 보낸 판까지 그대로 읽는다', () => {
    const raw = serialize({ server: null, settled: [], local: [{ result: raceResult(createRng(1)), date: iso(1), sent: false }] });
    expect(parseCopy(raw.replace('"version":3', '"version":2'))).toEqual(parseCopy(raw));
  });
});
