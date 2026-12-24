import { describe, expect, it, vi } from 'vitest';
import { fromBase64, toBase64 } from '../core/base64';
import type { Weather } from '../data/conditions';
import type { CourseBest, MyChallengeRow } from '../online/types';
import { encodeMarks } from '../sim/race/ghostCodec';
import { SIM_VERSION } from '../sim/version';
import { DeferredWriter } from './deferredWriter';
import {
  GhostStore,
  STOCK_PAINT,
  carBestOf,
  mergeSlots,
  needsInputs,
  needsRebuild,
  playbackOf,
  type CarBest,
  type ChallengeSlot,
  type GhostEntry,
} from './ghostStore';
import { GHOSTS_KEY, STILL_MOTION, testGhosts } from './ghostTestKit';
import { FakeWindow, MemStorage } from './storageTestKit';

const entry = (lapMs: number, carId = 'mazda-rx7', over: Partial<GhostEntry> = {}): GhostEntry => ({
  format: 1,
  sim: 1,
  trackId: 'coast',
  surface: 'dry',
  carId,
  paint: 0xff0000,
  timeOfDay: 'day',
  weather: 'clear',
  assists: 0,
  lapMs,
  date: '2026-12-05T00:00:00.000Z',
  motion: STILL_MOTION,
  inputs: 'AAAA',
  marks: '',
  ...over,
});

const car = (lapMs: number, over: Partial<CarBest> = {}): CarBest => ({ lapMs, sim: 1, assists: 0, inputs: 'AAAA', upload: 'pending', ...over });

/** 칸의 차별 최고 시각만(차 id → ms). */
const laps = (slot: ChallengeSlot | undefined): Record<string, number> =>
  Object.fromEntries(Object.entries(slot?.cars ?? {}).map(([id, c]) => [id, c.lapMs]));

describe('GhostStore', () => {
  it('시작 자리 없이 읽고 쓴다 — 예전 기록에 남은 startS·lateral은 무시한다', () => {
    const mem = new MemStorage();
    testGhosts(mem).submit(entry(90000));
    expect(JSON.parse(mem.getItem(GHOSTS_KEY)!).slots['coast:dry'].best).not.toHaveProperty('startS');
    const legacy = new MemStorage();
    legacy.setItem(GHOSTS_KEY, JSON.stringify({ version: 3, slots: { 'coast:dry': { best: { ...entry(91000), startS: 374, lateral: -3 }, cars: {} } } }));
    const store = testGhosts(legacy);
    expect(store.dropped).toBe(false);
    expect(store.slot('coast', 'dry')?.best?.lapMs).toBe(91000);
  });

  it('첫 기록은 새 최고이자 그 차의 최고, 저장소에 남는다', () => {
    const mem = new MemStorage();
    const store = testGhosts(mem);
    expect(store.submit(entry(90000))).toEqual({ newBest: true, carBest: true, prevBestMs: undefined, prevCarBestMs: undefined });
    expect(testGhosts(mem).slot('coast', 'dry')?.best?.lapMs).toBe(90000);
  });

  it('느리면 최고는 그대로, 다른 차라면 그 차의 최고만 남긴다', () => {
    const store = testGhosts(new MemStorage());
    store.submit(entry(90000, 'mazda-rx7'));
    expect(store.submit(entry(91000, 'mazda-rx7'))).toEqual({ newBest: false, carBest: false, prevBestMs: 90000, prevCarBestMs: 90000 });
    expect(store.submit(entry(95000, 'audi-r8-v10'))).toEqual({ newBest: false, carBest: true, prevBestMs: 90000, prevCarBestMs: undefined });
    const slot = store.slot('coast', 'dry')!;
    expect(slot.best?.lapMs).toBe(90000);
    expect(laps(slot)).toEqual({ 'mazda-rx7': 90000, 'audi-r8-v10': 95000 });
  });

  it('빠르면 최고 기록(반투명한 차)을 바꾼다', () => {
    const store = testGhosts(new MemStorage());
    store.submit(entry(90000));
    expect(store.submit(entry(89000, 'audi-r8-v10')).newBest).toBe(true);
    expect(store.slot('coast', 'dry')?.best?.carId).toBe('audi-r8-v10');
  });

  it('JSON이 깨지면 백업 키로 옮기고 빈 상태로 시작, 비운 것을 알린다', () => {
    const mem = new MemStorage();
    mem.setItem(GHOSTS_KEY, '{not json');
    const store = testGhosts(mem);
    expect(store.slot('coast', 'dry')).toBeUndefined();
    expect(store.dropped).toBe(true);
    expect(mem.map.has(`${GHOSTS_KEY}:backup`)).toBe(true);
    // 정리된 상태를 바로 저장해 다시 열어도 또 백업하지 않는다.
    expect(testGhosts(mem).dropped).toBe(false);
  });

  it('takeDropped: 비운 일이 있었는지 한 번만 알려 주고 내린다(읽기와 내리기를 한 번에 — 화면이 그리며 값을 바꾸지 않게)', () => {
    const mem = new MemStorage();
    mem.setItem(GHOSTS_KEY, '{not json');
    const store = testGhosts(mem);
    expect(store.takeDropped()).toBe(true);
    expect(store.dropped).toBe(false);
    expect(store.takeDropped()).toBe(false);
    expect(testGhosts(new MemStorage()).takeDropped()).toBe(false);
  });

  it('칸 하나가 깨지면 그 칸만 버린다', () => {
    const mem = new MemStorage();
    mem.setItem(GHOSTS_KEY, JSON.stringify({ version: 3, slots: { 'coast:dry': { best: entry(90000), cars: { 'mazda-rx7': car(90000) } }, 'city:wet': { best: { lapMs: 'x' }, cars: {} } } }));
    const store = testGhosts(mem);
    expect(store.slot('coast', 'dry')?.best?.lapMs).toBe(90000);
    expect(store.slot('city', 'wet')).toBeUndefined();
    expect(store.dropped).toBe(true);
  });

  it('칸 이름과 기록의 트랙·노면이 다르면 그 칸을 버린다', () => {
    const mem = new MemStorage();
    mem.setItem(GHOSTS_KEY, JSON.stringify({ version: 3, slots: { 'city:dry': { best: entry(90000), cars: { 'mazda-rx7': car(90000) } }, 'coast:wet': { best: entry(91000), cars: {} } } }));
    const store = testGhosts(mem);
    expect(store.slot('city', 'dry')).toBeUndefined();
    expect(store.slot('coast', 'wet')).toBeUndefined();
    expect(store.dropped).toBe(true);
  });

  it('차별 최고 시각이 최고 기록보다 느리거나 없으면 최고 기록에 맞춘다', () => {
    const mem = new MemStorage();
    mem.setItem(
      GHOSTS_KEY,
      JSON.stringify({
        version: 3,
        slots: {
          'coast:dry': { best: entry(90000, 'mazda-rx7'), cars: { 'mazda-rx7': car(95000), 'audi-r8-v10': car(93000) } },
          'city:dry': { best: { ...entry(80000, 'audi-r8-v10'), trackId: 'city' }, cars: {} },
        },
      }),
    );
    const store = testGhosts(mem);
    expect(laps(store.slot('coast', 'dry'))).toEqual({ 'mazda-rx7': 90000, 'audi-r8-v10': 93000 });
    expect(laps(store.slot('city', 'dry'))).toEqual({ 'audi-r8-v10': 80000 });
    expect(store.dropped).toBe(false);
  });

  it('잘못된 기록(시각 NaN · toISOString 꼴이 아닌 날짜 등)은 받지 않고 칸도 그대로 둔다', () => {
    const mem = new MemStorage();
    const store = testGhosts(mem);
    store.submit(entry(90000));
    expect(() => store.submit(entry(Number.NaN))).toThrow();
    expect(() => store.submit({ ...entry(85000), surface: 'mud' as never })).toThrow();
    expect(() => store.submit(entry(85000, 'mazda-rx7', { date: '2026-12-05' }))).toThrow();
    expect(store.slot('coast', 'dry')?.best?.lapMs).toBe(90000);
    expect(testGhosts(mem).slot('coast', 'dry')?.best?.lapMs).toBe(90000);
  });

  it('쓰기에 실패하면 메모리에 두고 persistent = false', () => {
    const mem = new MemStorage();
    mem.failWrites = true;
    const store = testGhosts(mem);
    store.submit(entry(90000));
    expect(store.persistent).toBe(false);
    expect(store.slot('coast', 'dry')?.best?.lapMs).toBe(90000);
  });

  it('discardBest: 풀 수 없는 최고 기록만 버리고(원문은 백업) 차별 최고 시각은 남긴다', () => {
    const mem = new MemStorage();
    const store = testGhosts(mem);
    store.submit(entry(90000, 'mazda-rx7'));
    store.submit(entry(93000, 'audi-r8-v10'));
    store.discardBest('coast', 'dry');
    expect(store.slot('coast', 'dry')).toEqual({ cars: { 'mazda-rx7': car(90000), 'audi-r8-v10': car(93000) } });
    expect(store.dropped).toBe(true);
    expect(JSON.parse(mem.getItem(`${GHOSTS_KEY}:backup`)!).parts['coast:dry/best'].lapMs).toBe(90000);
    const again = testGhosts(mem);
    expect(again.slot('coast', 'dry')).toEqual({ cars: { 'mazda-rx7': car(90000), 'audi-r8-v10': car(93000) } });
    expect(again.dropped).toBe(false);
  });

  it('discardBest: 버릴 기록이 없으면 아무것도 하지 않는다', () => {
    const mem = new MemStorage();
    const store = testGhosts(mem);
    store.discardBest('coast', 'dry');
    expect(store.dropped).toBe(false);
    expect(mem.getItem(`${GHOSTS_KEY}:backup`)).toBeNull();
  });

  it('저장소가 없으면 처음부터 persistent = false', () => {
    expect(testGhosts(null).persistent).toBe(false);
  });
});

/** 백업 키에 남은 깨진 조각들(경로 → 원문 조각). */
const backupParts = (mem: MemStorage): Record<string, unknown> => JSON.parse(mem.getItem(`${GHOSTS_KEY}:backup`) ?? '{"parts":{}}').parts;

describe('GhostStore — 드리프트 업데이트(SIM 2 → 3) 앞의 기록 비우기(사용자 결정 2026-12-24)', () => {
  it.each([
    ['1-a 꼴', 1, { carBest: { 'mazda-rx7': 90000, 'audi-r8-v10': 93000 } }],
    ['드리프트를 바꾸기 전 꼴', 2, { cars: { 'mazda-rx7': car(90000, { sim: 2, inputs: 'RX7', upload: 'pending' }) } }],
  ])('%s(version %i)은 옮기지 않고 빈 저장으로 시작한다 — 백업·알림 없이, 올릴 판도 없이, 다음 쓰기에 version 3으로 덮는다', (_name, version, rest) => {
    const mem = new MemStorage();
    const old = JSON.stringify({ version, slots: { 'coast:dry': { best: entry(90000, 'mazda-rx7', { sim: version, inputs: 'RX7' }), ...rest } } });
    mem.setItem(GHOSTS_KEY, old);
    const writes = mem.writes;
    const store = testGhosts(mem);
    expect(store.slot('coast', 'dry')).toBeUndefined();
    expect(store.pending(version)).toEqual([]);
    expect(store.takeDropped()).toBe(false);
    expect(mem.getItem(`${GHOSTS_KEY}:backup`)).toBeNull();
    expect(mem.writes).toBe(writes);
    // 처음 낸 판은 첫 기록이다(옛 최고와 견주지 않는다).
    expect(store.submit(entry(95000, 'bmw-m4', { sim: 2 }))).toEqual({ newBest: true, carBest: true, prevBestMs: undefined, prevCarBestMs: undefined });
    const written = JSON.parse(mem.getItem(GHOSTS_KEY)!);
    expect(written.version).toBe(3);
    expect(Object.keys(written.slots['coast:dry'].cars)).toEqual(['bmw-m4']);
    expect(mem.getItem(`${GHOSTS_KEY}:backup`)).toBeNull();
  });

  it('새 꼴(version 3) 기록은 비우지 않는다(한 번만)', () => {
    const mem = new MemStorage();
    testGhosts(mem).submit(entry(90000, 'mazda-rx7', { sim: 2 }));
    expect(testGhosts(mem).slot('coast', 'dry')?.best?.lapMs).toBe(90000);
  });
});

describe('GhostStore — 차별 최고의 조작 기록(R-5)', () => {
  it('새 꼴 왕복: 조작 기록·물리 버전·보조·올림 상태를 그대로 읽는다', () => {
    const mem = new MemStorage();
    const store = testGhosts(mem);
    const rx7 = entry(90000, 'mazda-rx7', { inputs: 'RX7' });
    store.submit(rx7);
    store.submit(entry(93000, 'audi-r8-v10', { inputs: 'R8', sim: 2, assists: 2 }));
    store.markUpload(rx7, 'done');
    const again = testGhosts(mem);
    expect(again.dropped).toBe(false);
    expect(again.slot('coast', 'dry')).toEqual(store.slot('coast', 'dry'));
    expect(again.slot('coast', 'dry')?.cars).toEqual({
      'mazda-rx7': { lapMs: 90000, sim: 1, assists: 0, inputs: 'RX7', upload: 'done' },
      'audi-r8-v10': { lapMs: 93000, sim: 2, assists: 2, inputs: 'R8', upload: 'pending' },
    });
  });

  it('조작 기록이 빈 차 항목도 올림 상태를 그대로 읽는다(서버 줄 = 서버가 가진 그 차 최고 · 자동 주행 판) — 올릴 차례(pending)에는 나오지 않는다', () => {
    const mem = new MemStorage();
    mem.setItem(GHOSTS_KEY, JSON.stringify({ version: 3, slots: { 'coast:dry': { cars: { 'mazda-rx7': car(90000, { inputs: '', upload: 'done' }), 'audi-r8-v10': car(91000, { inputs: '' }) } } } }));
    const store = testGhosts(mem);
    expect(Object.values(store.slot('coast', 'dry')!.cars).map((c) => c.upload)).toEqual(['done', 'pending']);
    expect(store.pending(1)).toEqual([]);
    expect(store.dropped).toBe(false);
  });

  it('깨진 차 항목은 그 차만 버리고(그 항목만 백업, 한 번 알린다) 칸의 최고 기록과 다른 차는 남긴다', () => {
    const mem = new MemStorage();
    mem.setItem(
      GHOSTS_KEY,
      JSON.stringify({
        version: 3,
        slots: {
          'coast:dry': {
            best: entry(90000),
            cars: { 'mazda-rx7': car(90000), 'audi-r8-v10': { lapMs: 'x' }, 'bmw-m4': car(95000, { upload: 'maybe' as never }), 'ford-gt': car(97000, { assists: 7 as never }) },
          },
        },
      }),
    );
    const store = testGhosts(mem);
    expect(store.slot('coast', 'dry')?.best?.lapMs).toBe(90000);
    expect(Object.keys(store.slot('coast', 'dry')!.cars)).toEqual(['mazda-rx7']);
    expect(store.dropped).toBe(true);
    expect(backupParts(mem)).toEqual({
      'coast:dry/cars/audi-r8-v10': { lapMs: 'x' },
      'coast:dry/cars/bmw-m4': car(95000, { upload: 'maybe' as never }),
      'coast:dry/cars/ford-gt': car(97000, { assists: 7 as never }),
    });
    expect(testGhosts(mem).dropped).toBe(false);
  });

  it('칸 이름이 「트랙:노면」 꼴이 아니면 그 칸을 버린다(올릴 때 노면을 알 수 없다)', () => {
    const mem = new MemStorage();
    mem.setItem(GHOSTS_KEY, JSON.stringify({ version: 3, slots: { 'coast:mud': { cars: { 'mazda-rx7': car(90000) } }, coast: { cars: {} }, 'coast:dry': { cars: { 'mazda-rx7': car(91000) } } } }));
    const store = testGhosts(mem);
    expect(store.dropped).toBe(true);
    expect(Object.keys(backupParts(mem)).sort()).toEqual(['coast', 'coast:mud']);
    expect(store.pending(1).map((p) => `${p.trackId}:${p.surface}`)).toEqual(['coast:dry']);
  });

  it('submit: 차별 최고를 바꾸면 그 판의 조작·물리 버전·보조를 담고 올릴 차례로 둔다(신기록이 아닌 차별 최고도)', () => {
    const store = testGhosts(new MemStorage());
    store.submit(entry(90000, 'mazda-rx7', { inputs: 'RX7', sim: 2 }));
    store.submit(entry(95000, 'audi-r8-v10', { inputs: 'R8', sim: 2, assists: 1 }));
    expect(store.slot('coast', 'dry')?.cars).toEqual({
      'mazda-rx7': { lapMs: 90000, sim: 2, assists: 0, inputs: 'RX7', upload: 'pending' },
      'audi-r8-v10': { lapMs: 95000, sim: 2, assists: 1, inputs: 'R8', upload: 'pending' },
    });
  });

  it('submit: 느린 판은 그 차의 항목을 바꾸지 않고(올림 상태도), 빠른 판은 새 조작으로 다시 올릴 차례가 된다', () => {
    const store = testGhosts(new MemStorage());
    const first = entry(90000, 'mazda-rx7', { inputs: 'FIRST' });
    store.submit(first);
    store.markUpload(first, 'done');
    store.submit(entry(91000, 'mazda-rx7', { inputs: 'SLOW' }));
    expect(store.slot('coast', 'dry')?.cars['mazda-rx7']).toEqual(car(90000, { inputs: 'FIRST', upload: 'done' }));
    store.submit(entry(89000, 'mazda-rx7', { inputs: 'FAST' }));
    expect(store.slot('coast', 'dry')?.cars['mazda-rx7']).toEqual(car(89000, { inputs: 'FAST', upload: 'pending' }));
  });
});

describe('GhostStore — 물리를 고친 뒤의 차별 최고(설계 1절 「새 순위표로 시작」)', () => {
  /** 올릴 차례(지금 물리 2)의 차·시각·조작만. */
  const pendingOf = (store: GhostStore): [string, number, string][] => store.pending(2).map((p) => [p.carId, p.lapMs, p.inputs]);

  it('옛 물리의 더 빠른 차별 최고가 있어도 지금 물리의 첫 판은 그 차의 올릴 판이 된다 — 화면 결과·칸 최고(반투명한 차)는 1-a 그대로', () => {
    const mem = new MemStorage();
    const store = testGhosts(mem);
    const old = entry(70000, 'mazda-rx7', { sim: 1, inputs: 'OLD' });
    store.submit(old);
    // 화면이 견주는 시각은 물리와 상관없이 그대로(옛 70.000보다 느리다 — 「이 차로는 가장 빠른 기록」이 아니다)
    expect(store.submit(entry(71000, 'mazda-rx7', { sim: 2, inputs: 'NEW' }))).toEqual({ newBest: false, carBest: false, prevBestMs: 70000, prevCarBestMs: 70000 });
    expect(store.slot('coast', 'dry')?.best).toEqual(old);
    expect(pendingOf(store)).toEqual([['mazda-rx7', 71000, 'NEW']]);
    // 다시 읽어도(최고 기록을 낸 차의 항목 맞추기) 옛 물리 기록이 지금 물리 판을 밀어내지 않는다
    const again = testGhosts(mem);
    expect(again.dropped).toBe(false);
    expect(pendingOf(again)).toEqual([['mazda-rx7', 71000, 'NEW']]);
    expect(again.slot('coast', 'dry')?.best).toEqual(old);
    // 같은 물리 안에서는 전처럼 빠른 판만 바꾼다 — 화면은 여전히 옛 70.000과 견준다
    expect(again.submit(entry(72000, 'mazda-rx7', { sim: 2, inputs: 'SLOWER' })).carBest).toBe(false);
    expect(again.submit(entry(70500, 'mazda-rx7', { sim: 2, inputs: 'FASTER' }))).toEqual({ newBest: false, carBest: false, prevBestMs: 70000, prevCarBestMs: 70000 });
    expect(pendingOf(again)).toEqual([['mazda-rx7', 70500, 'FASTER']]);
    expect(again.submit(entry(69000, 'mazda-rx7', { sim: 2, inputs: 'BEST' }))).toEqual({ newBest: true, carBest: true, prevBestMs: 70000, prevCarBestMs: 70000 });
    expect(pendingOf(again)).toEqual([['mazda-rx7', 69000, 'BEST']]);
  });

  it('칸 최고를 내지 않은 차도 옛 물리 항목이 지금 물리 판을 막지 않고, 옛 시각은 화면 비교에만 남는다', () => {
    const mem = new MemStorage();
    const old = entry(70000, 'mazda-rx7', { sim: 1, inputs: 'OLD' });
    mem.setItem(GHOSTS_KEY, JSON.stringify({ version: 3, slots: { 'coast:dry': { best: old, cars: { 'mazda-rx7': carBestOf(old), 'audi-r8-v10': car(75000, { inputs: 'OLD-R8' }) } } } }));
    const store = testGhosts(mem);
    expect(store.submit(entry(71000, 'mazda-rx7', { sim: 2, inputs: 'RX7' })).carBest).toBe(false);
    expect(store.submit(entry(76000, 'audi-r8-v10', { sim: 2, inputs: 'R8' })).carBest).toBe(false);
    expect(pendingOf(store)).toEqual([
      ['audi-r8-v10', 76000, 'R8'],
      ['mazda-rx7', 71000, 'RX7'],
    ]);
    // 옛 75.000은 화면 비교에만 남는다: 그보다 빨라야 「이 차로는 가장 빠른 기록」
    expect(store.submit(entry(75500, 'audi-r8-v10', { sim: 2, inputs: 'R8B' }))).toEqual({ newBest: false, carBest: false, prevBestMs: 70000, prevCarBestMs: 75000 });
    expect(store.submit(entry(74000, 'audi-r8-v10', { sim: 2, inputs: 'R8C' }))).toEqual({ newBest: false, carBest: true, prevBestMs: 70000, prevCarBestMs: 75000 });
    expect(testGhosts(mem).pending(2).map((p) => [p.carId, p.lapMs])).toEqual([
      ['audi-r8-v10', 74000],
      ['mazda-rx7', 71000],
    ]);
  });

  it('두 탭 합치기: 물리 버전이 높은 항목이 이기고 낮은 쪽 시각은 화면 비교용으로만 남는다 — 어느 순서로 합쳐도 같다', () => {
    const one = (slot: ChallengeSlot): Record<string, ChallengeSlot> => ({ 'coast:dry': slot });
    const best = entry(70000, 'mazda-rx7', { sim: 1, inputs: 'OLD' });
    const a = one({ best, cars: { 'mazda-rx7': car(70000, { inputs: 'OLD' }), 'audi-r8-v10': car(74000, { inputs: '' }) } });
    const b = one({ cars: { 'mazda-rx7': car(71000, { sim: 2, inputs: 'NEW' }), 'audi-r8-v10': car(76000, { sim: 2, inputs: 'R8', upload: 'done' }) } });
    const merged = mergeSlots(a, b);
    expect(merged['coast:dry']).toEqual({
      best,
      cars: {
        'mazda-rx7': { lapMs: 71000, sim: 2, assists: 0, inputs: 'NEW', upload: 'pending', olderMs: 70000 },
        'audi-r8-v10': { lapMs: 76000, sim: 2, assists: 0, inputs: 'R8', upload: 'done', olderMs: 74000 },
      },
    });
    expect(mergeSlots(b, a)).toEqual(merged);
    // 옛 물리 시각이 지금 항목보다 느리면 적지 않는다(화면 비교가 항목 시각 그대로)
    const slow = mergeSlots(one({ cars: { c: car(80000) } }), one({ cars: { c: car(79000, { sim: 2 }) } }));
    expect(slow['coast:dry']?.cars['c']).toEqual(car(79000, { sim: 2 }));
  });

  it('다음 물리의 탭이 낸 항목은 이 탭의 옛 물리 판이 밀어내지 않는다(그 판의 시각은 화면 비교에만)', () => {
    const mem = new MemStorage();
    mem.setItem(GHOSTS_KEY, JSON.stringify({ version: 3, slots: { 'coast:dry': { cars: { 'mazda-rx7': car(72000, { sim: 3, inputs: 'NEXT' }) } } } }));
    const store = testGhosts(mem);
    expect(store.submit(entry(71000, 'mazda-rx7', { sim: 2, inputs: 'MINE' })).carBest).toBe(true);
    expect(store.slot('coast', 'dry')?.cars['mazda-rx7']).toEqual(car(72000, { sim: 3, inputs: 'NEXT', olderMs: 71000 }));
    expect(store.pending(2)).toEqual([]);
  });

  it('세 탭의 물리 버전이 모두 달라도 어느 순서로 합치든 같다 — 가장 높은 물리의 항목, 옛 시각은 그중 가장 빠른 것', () => {
    const one = (c: CarBest): Record<string, ChallengeSlot> => ({ 'coast:dry': { cars: { c } } });
    const tabs = [one(car(70000, { sim: 1, inputs: 'S1' })), one(car(73000, { sim: 2, inputs: 'S2', olderMs: 71000 })), one(car(75000, { sim: 3, inputs: 'S3', upload: 'done' }))];
    const want = car(75000, { sim: 3, inputs: 'S3', upload: 'done', olderMs: 70000 });
    for (const [i, j, k] of [
      [0, 1, 2],
      [0, 2, 1],
      [1, 0, 2],
      [1, 2, 0],
      [2, 0, 1],
      [2, 1, 0],
    ] as const) {
      expect(mergeSlots(mergeSlots(tabs[i]!, tabs[j]!), tabs[k]!)['coast:dry']?.cars['c']).toEqual(want);
      expect(mergeSlots(tabs[i]!, mergeSlots(tabs[j]!, tabs[k]!))['coast:dry']?.cars['c']).toEqual(want);
    }
  });

  it('markUpload 뒤에도 옛 물리 시각(olderMs)은 남는다(저장소에도)', () => {
    const mem = new MemStorage();
    const store = testGhosts(mem);
    store.submit(entry(70000, 'mazda-rx7', { sim: 1, inputs: 'OLD' }));
    const e = entry(71000, 'mazda-rx7', { sim: 2, inputs: 'NEW' });
    store.submit(e);
    store.markUpload(e, 'done');
    const want = car(71000, { sim: 2, inputs: 'NEW', upload: 'done', olderMs: 70000 });
    expect(store.slot('coast', 'dry')?.cars['mazda-rx7']).toEqual(want);
    expect(testGhosts(mem).slot('coast', 'dry')?.cars['mazda-rx7']).toEqual(want);
  });

  it('옛 물리 시각(olderMs)이 틀린 차 항목은 그 차만 버린다', () => {
    const mem = new MemStorage();
    mem.setItem(GHOSTS_KEY, JSON.stringify({ version: 3, slots: { 'coast:dry': { cars: { 'mazda-rx7': car(90000, { olderMs: 'x' as never }), 'audi-r8-v10': car(91000, { sim: 2, olderMs: 89000 }) } } } }));
    const store = testGhosts(mem);
    expect(store.dropped).toBe(true);
    expect(store.slot('coast', 'dry')?.cars).toEqual({ 'audi-r8-v10': car(91000, { sim: 2, olderMs: 89000 }) });
  });
});

describe('GhostStore — 풀 수 없는 최고 기록(I-1)', () => {
  it('읽을 때 움직임·표지가 풀리지 않는 최고 기록만 버리고 차 항목은 남긴다(그 기록만 백업, 알림)', () => {
    const mem = new MemStorage();
    const broken = entry(90000, 'mazda-rx7', { motion: 'AAAA' });
    const badMarks = entry(80000, 'ford-gt', { trackId: 'city', marks: 'AAA' });
    mem.setItem(
      GHOSTS_KEY,
      JSON.stringify({ version: 3, slots: { 'coast:dry': { best: broken, cars: { 'mazda-rx7': car(90000) } }, 'city:dry': { best: badMarks, cars: { 'ford-gt': car(80000) } } } }),
    );
    const store = testGhosts(mem);
    expect(store.slot('coast', 'dry')).toEqual({ cars: { 'mazda-rx7': car(90000) } });
    expect(store.slot('city', 'dry')).toEqual({ cars: { 'ford-gt': car(80000) } });
    expect(store.dropped).toBe(true);
    expect(backupParts(mem)).toEqual({ 'coast:dry/best': broken, 'city:dry/best': badMarks });
    expect(JSON.parse(mem.getItem(GHOSTS_KEY)!).slots['coast:dry']).not.toHaveProperty('best');
  });

  it('submit: 풀 수 없는 기록은 받지 않는다(저장하면 다음에 읽을 때 버려진다)', () => {
    const store = testGhosts(new MemStorage());
    expect(() => store.submit(entry(90000, 'mazda-rx7', { motion: 'AAAA' }))).toThrow();
    expect(() => store.submit(entry(90000, 'mazda-rx7', { motion: '@@ 깨진 글자' }))).toThrow();
    expect(() => store.submit(entry(90000, 'mazda-rx7', { marks: 'AAA' }))).toThrow();
    expect(store.slot('coast', 'dry')).toBeUndefined();
  });

  it('두 탭: 한 탭이 버린 풀 수 없는 기록을 다른 탭이 들고 있다가 써서 되살리지 않는다', () => {
    const mem = new MemStorage();
    const broken = entry(85000, 'mazda-rx7', { motion: 'AAAA' });
    const raw = JSON.stringify({ version: 3, slots: { 'coast:dry': { best: broken, cars: { 'mazda-rx7': car(85000) } } } });
    mem.setItem(GHOSTS_KEY, raw);
    const b = testGhosts(mem); // 같은 원문을 먼저 읽은 탭
    const a = testGhosts(mem);
    expect(a.slot('coast', 'dry')?.best).toBeUndefined();
    b.submit(entry(95000, 'audi-r8-v10'));
    expect(testGhosts(mem).slot('coast', 'dry')?.best?.carId).toBe('audi-r8-v10');
    a.submit(entry(96000, 'bmw-m4')); // a도 저장소의 최신(audi)을 합친다
    // 다른 탭이 나중에 그 옛 원문을 다시 써도 합칠 때 거른다.
    mem.setItem(GHOSTS_KEY, raw);
    a.submit(entry(97000, 'ford-gt'));
    expect(a.slot('coast', 'dry')?.best?.carId).toBe('audi-r8-v10');
    expect(testGhosts(mem).slot('coast', 'dry')?.best?.carId).toBe('audi-r8-v10');
  });

  it('길이는 같고 내용만 깨진 판을 심어도 두 탭이 같은 판정을 하고, 쓰기는 몇 번 안에 멈춘다', () => {
    const mem = new MemStorage();
    const queue: string[] = [];
    mem.onSet = (k) => queue.push(k);
    const wins = [new FakeWindow(), new FakeWindow()];
    const a = testGhosts(mem);
    a.listen(wins[0]!);
    const good = entry(90000);
    a.submit(good); // a는 이 판을 풀어 봤다
    const bytes = fromBase64(good.motion);
    bytes[0] = 0; // 프레임 수 0: 길이·차·시각·날짜는 같고 풀리지 않는다
    const broken = { ...good, motion: toBase64(bytes) };
    mem.setItem(GHOSTS_KEY, JSON.stringify({ version: 3, slots: { 'coast:dry': { best: broken, cars: { 'mazda-rx7': carBestOf(good) } } } }));
    const b = testGhosts(mem); // 깨진 판을 먼저 본 탭
    b.listen(wins[1]!);
    const before = mem.writes;
    for (let n = 0; queue.length > 0; n++) {
      if (n > 20) throw new Error('탭끼리 끝없이 주고받는다');
      const k = queue.shift()!;
      for (const w of wins) w.fire(k);
    }
    expect(mem.writes - before).toBeLessThanOrEqual(2);
    expect(a.slot('coast', 'dry')?.best?.motion).toBe(good.motion);
    expect(b.slot('coast', 'dry')?.best?.motion).toBe(good.motion);
  });
});

describe('GhostStore — 백업 크기(I-3)', () => {
  it('백업은 쌓인다: 앞선 백업(통째로 못 읽은 원문 포함)을 지키고 새로 깨진 부분을 더한다', () => {
    const mem = new MemStorage();
    mem.setItem(GHOSTS_KEY, '{not json');
    testGhosts(mem);
    expect(backupParts(mem)).toEqual({ '': '{not json' });
    mem.setItem(GHOSTS_KEY, JSON.stringify({ version: 3, slots: { 'coast:dry': { cars: { 'mazda-rx7': car(90000), 'audi-r8-v10': { lapMs: -1 } } } } }));
    testGhosts(mem);
    expect(backupParts(mem)).toEqual({ '': '{not json', 'coast:dry/cars/audi-r8-v10': { lapMs: -1 } });
  });

  it('저장이 한도에 걸리면 백업을 지우고 한 번 더 쓴다 — 그래도 안 되면 메모리에만(persistent 거짓)', () => {
    const mem = new MemStorage();
    mem.setItem(`${GHOSTS_KEY}:backup`, JSON.stringify({ parts: { '': 'x'.repeat(5000) } }));
    mem.quota = 5000;
    const store = testGhosts(mem);
    store.submit(entry(90000));
    expect(store.persistent).toBe(true);
    expect(mem.getItem(`${GHOSTS_KEY}:backup`)).toBeNull();
    expect(testGhosts(mem).slot('coast', 'dry')?.best?.lapMs).toBe(90000);
    mem.quota = 10;
    store.submit(entry(89000));
    expect(store.persistent).toBe(false);
    expect(store.slot('coast', 'dry')?.best?.lapMs).toBe(89000);
  });
});

describe('GhostStore — 올릴 것(pending)과 올림 표시(markUpload)', () => {
  it('pending: 자동 주행(조작 없음)·다른 물리 버전·올렸거나 거절된 기록은 빼고, 칸 이름·차 id 순으로', () => {
    const store = testGhosts(new MemStorage());
    store.submit(entry(90000, 'mazda-rx7', { sim: 2, inputs: 'RX7' }));
    store.submit(entry(91000, 'audi-r8-v10', { sim: 2, inputs: '' })); // 자동 주행 판
    store.submit(entry(92000, 'bmw-m4', { sim: 1, inputs: 'M4' })); // 다른 물리 버전
    store.submit(entry(93000, 'alfa-giulia', { sim: 2, inputs: 'ALFA' }));
    store.submit(entry(80000, 'ford-gt', { sim: 2, inputs: 'GT', trackId: 'city', surface: 'wet' }));
    const done = entry(81000, 'ford-gt', { sim: 2, inputs: 'DONE', surface: 'snow' });
    store.submit(done);
    store.markUpload(done, 'done');
    const bad = entry(82000, 'ford-gt', { sim: 2, inputs: 'BAD', surface: 'wet' });
    store.submit(bad);
    store.markUpload(bad, 'rejected');
    expect(store.pending(2)).toEqual([
      { trackId: 'city', surface: 'wet', carId: 'ford-gt', ...car(80000, { sim: 2, inputs: 'GT' }) },
      { trackId: 'coast', surface: 'dry', carId: 'alfa-giulia', ...car(93000, { sim: 2, inputs: 'ALFA' }) },
      { trackId: 'coast', surface: 'dry', carId: 'mazda-rx7', ...car(90000, { sim: 2, inputs: 'RX7' }) },
    ]);
    expect(store.pending(1).map((p) => p.carId)).toEqual(['bmw-m4']);
  });

  it('pending이 돌려준 것을 고쳐도 저장소는 그대로다', () => {
    const store = testGhosts(new MemStorage());
    store.submit(entry(90000));
    store.pending(1)[0]!.upload = 'done';
    expect(store.pending(1)).toHaveLength(1);
  });

  it('markUpload: 그 차의 최고가 그 판(시각·조작 기록) 그대로일 때만 바꾸고 저장소에도 남긴다 — pending 항목을 그대로 넘긴다', () => {
    const mem = new MemStorage();
    const store = testGhosts(mem);
    store.submit(entry(90000));
    store.markUpload(store.pending(1)[0]!, 'done');
    expect(store.slot('coast', 'dry')?.cars['mazda-rx7']?.upload).toBe('done');
    expect(store.pending(1)).toEqual([]);
    expect(testGhosts(mem).slot('coast', 'dry')?.cars['mazda-rx7']?.upload).toBe('done');
  });

  it('markUpload: 시각이 같아도 조작 기록이 다르면(같은 시각의 다른 판) 그대로 둔다', () => {
    const store = testGhosts(new MemStorage());
    store.submit(entry(90000, 'mazda-rx7', { inputs: 'MINE' }));
    store.markUpload(entry(90000, 'mazda-rx7', { inputs: 'OTHER' }), 'rejected');
    expect(store.slot('coast', 'dry')?.cars['mazda-rx7']?.upload).toBe('pending');
  });

  it('markUpload: 올리는 사이 더 빠른 판이 들어왔으면 그대로 둔다(새 판은 올릴 차례로 남는다)', () => {
    const store = testGhosts(new MemStorage());
    store.submit(entry(90000, 'mazda-rx7', { inputs: 'OLD' }));
    const [sending] = store.pending(1);
    store.submit(entry(89000, 'mazda-rx7', { inputs: 'NEW' }));
    store.markUpload(sending!, 'done');
    expect(store.pending(1)).toEqual([{ trackId: 'coast', surface: 'dry', carId: 'mazda-rx7', ...car(89000, { inputs: 'NEW' }) }]);
  });

  it('markUpload: 다른 탭이 그 사이 더 빠른 판을 냈어도 그대로 둔다(저장소 최신과 견준다)', () => {
    const mem = new MemStorage();
    const a = testGhosts(mem);
    const b = testGhosts(mem);
    const old = entry(90000, 'mazda-rx7', { inputs: 'OLD' });
    a.submit(old);
    b.submit(entry(89000, 'mazda-rx7', { inputs: 'NEW' }));
    a.markUpload(old, 'done');
    expect(a.slot('coast', 'dry')?.cars['mazda-rx7']).toEqual(car(89000, { inputs: 'NEW' }));
    expect(testGhosts(mem).pending(1).map((p) => p.inputs)).toEqual(['NEW']);
  });

  it('markUpload: 거절된 기록은 다시 올리지 않고, 앞선 상태로 되돌리지 않는다(올림 > 거절 > 올릴 차례)', () => {
    const store = testGhosts(new MemStorage());
    const e = entry(90000);
    store.submit(e);
    store.markUpload(e, 'rejected');
    expect(store.pending(1)).toEqual([]);
    store.markUpload(e, 'done');
    expect(store.slot('coast', 'dry')?.cars['mazda-rx7']?.upload).toBe('done');
    store.markUpload(e, 'rejected');
    expect(store.slot('coast', 'dry')?.cars['mazda-rx7']?.upload).toBe('done');
  });

  it('markUpload: 없는 칸·차, 조작 기록이 없는 판이면 아무것도 하지 않는다', () => {
    const mem = new MemStorage();
    const store = testGhosts(mem);
    expect(() => store.markUpload(entry(90000), 'done')).not.toThrow();
    store.submit(entry(90000));
    store.submit(entry(91000, 'audi-r8-v10', { inputs: '' }));
    const writes = mem.writes;
    store.markUpload(entry(90000, 'ford-gt'), 'done');
    store.markUpload(entry(91000, 'audi-r8-v10', { inputs: '' }), 'done');
    expect(store.slot('coast', 'dry')?.cars).toEqual({ 'mazda-rx7': car(90000), 'audi-r8-v10': car(91000, { inputs: '' }) });
    expect(mem.writes).toBe(writes);
  });
});

describe('mergeSlots — 두 탭의 기록 합치기(R-8)', () => {
  /** 칸 하나짜리 표. */
  const one = (slot: ChallengeSlot, key = 'coast:dry'): Record<string, ChallengeSlot> => ({ [key]: slot });

  it('칸·차마다 빠른 쪽, 한쪽에만 있는 칸·차는 그대로 — (a, b)와 (b, a)가 같다', () => {
    const a = {
      'coast:dry': { best: entry(90000, 'mazda-rx7'), cars: { 'mazda-rx7': car(90000), 'audi-r8-v10': car(95000, { inputs: 'A' }) } },
      'city:dry': { cars: { 'bmw-m4': car(70000) } },
    };
    const b = {
      'coast:dry': { best: entry(89000, 'audi-r8-v10'), cars: { 'audi-r8-v10': car(89000, { inputs: 'B' }), 'mazda-rx7': car(92000) } },
      'coast:wet': { cars: { 'ford-gt': car(99000) } },
    };
    const merged = mergeSlots(a, b);
    expect(merged).toEqual({
      'coast:dry': { best: entry(89000, 'audi-r8-v10'), cars: { 'mazda-rx7': car(90000), 'audi-r8-v10': car(89000, { inputs: 'B' }) } },
      'city:dry': { cars: { 'bmw-m4': car(70000) } },
      'coast:wet': { cars: { 'ford-gt': car(99000) } },
    });
    expect(mergeSlots(b, a)).toEqual(merged);
  });

  it('같은 시각의 차 항목: 상태는 올림 > 거절 > 올릴 차례, 같으면 조작이 있는 쪽 — 어느 순서로 합쳐도 같다', () => {
    const pairs: [CarBest, CarBest, CarBest][] = [
      [car(90000, { upload: 'pending' }), car(90000, { upload: 'done' }), car(90000, { upload: 'done' })],
      [car(90000, { upload: 'pending' }), car(90000, { upload: 'rejected' }), car(90000, { upload: 'rejected' })],
      [car(90000, { upload: 'rejected' }), car(90000, { upload: 'done' }), car(90000, { upload: 'done' })],
      [car(90000, { inputs: '' }), car(90000, { inputs: 'X' }), car(90000, { inputs: 'X' })],
    ];
    for (const [x, y, want] of pairs) {
      expect(mergeSlots(one({ cars: { c: x } }), one({ cars: { c: y } }))['coast:dry']?.cars['c']).toEqual(want);
      expect(mergeSlots(one({ cars: { c: y } }), one({ cars: { c: x } }))['coast:dry']?.cars['c']).toEqual(want);
    }
    // 조작이 다른 같은 시각 두 판도 순서와 상관없이 하나로 정해진다.
    const p = car(90000, { inputs: 'P' });
    const q = car(90000, { inputs: 'Q' });
    expect(mergeSlots(one({ cars: { c: p } }), one({ cars: { c: q } }))).toEqual(mergeSlots(one({ cars: { c: q } }), one({ cars: { c: p } })));
  });

  it('같은 시각의 칸 최고 기록은 먼저 세운 쪽 — 어느 순서로 합쳐도 같다', () => {
    const early = entry(90000, 'mazda-rx7', { date: '2026-12-01T00:00:00.000Z', inputs: 'E' });
    const late = entry(90000, 'audi-r8-v10', { date: '2026-12-02T00:00:00.000Z', inputs: 'L' });
    const a = one({ best: late, cars: { 'audi-r8-v10': car(90000, { inputs: 'L' }) } });
    const b = one({ best: early, cars: { 'mazda-rx7': car(90000, { inputs: 'E' }) } });
    expect(mergeSlots(a, b)['coast:dry']?.best).toEqual(early);
    expect(mergeSlots(b, a)['coast:dry']?.best).toEqual(early);
    const twin = entry(90000, 'mazda-rx7', { date: early.date, inputs: 'F' });
    expect(mergeSlots(one({ best: early, cars: {} }), one({ best: twin, cars: {} }))).toEqual(mergeSlots(one({ best: twin, cars: {} }), one({ best: early, cars: {} })));
  });

  it('합친 뒤에도 최고 기록을 낸 차의 항목은 그 기록보다 느릴 수 없고, 같은 시각이면 그 기록의 조작을 쓴다', () => {
    const best = entry(90000, 'mazda-rx7', { inputs: 'RUN', sim: 2 });
    const merged = mergeSlots(one({ best, cars: { 'mazda-rx7': car(95000) } }), one({ cars: {} }));
    expect(merged['coast:dry']?.cars['mazda-rx7']).toEqual(car(90000, { inputs: 'RUN', sim: 2 }));
    const filled = mergeSlots(one({ best, cars: {} }), one({ cars: { 'mazda-rx7': car(90000, { inputs: '', sim: 2 }) } }));
    expect(filled['coast:dry']?.cars['mazda-rx7']).toEqual(car(90000, { inputs: 'RUN', sim: 2 }));
  });

  it('같은 시각이면 움직임이 있는 쪽 → 조작 기록만 있는 쪽 → 둘 다 없는 쪽(서버 줄)이 칸 최고 — 먼저 세운 쪽보다 앞서고, 어느 순서로 합쳐도 같다', () => {
    const run = entry(90000, 'mazda-rx7', { sim: SIM_VERSION, inputs: 'RUN', date: '2026-12-09T00:00:00.000Z' });
    const got: GhostEntry = { ...run, paint: STOCK_PAINT, motion: '', marks: '', date: '2026-12-01T00:00:00.000Z' };
    const server: GhostEntry = { ...got, inputs: '', date: '2026-11-01T00:00:00.000Z' };
    for (const [x, y, want] of [
      [run, got, run],
      [run, server, run],
      [got, server, got],
    ] as const) {
      expect(mergeSlots(one({ best: x, cars: {} }), one({ best: y, cars: {} }))['coast:dry']?.best).toEqual(want);
      expect(mergeSlots(one({ best: y, cars: {} }), one({ best: x, cars: {} }))['coast:dry']?.best).toEqual(want);
    }
  });

  it('성질(무작위 3,000쌍): 대칭 · 멱등 · 결합 — 칸 최고(움직임 · 조작 기록 · 서버 줄)와 차 항목(올림 상태 · 조작 기록 유무)이 섞여도', () => {
    let seed = 7;
    const rnd = (n: number): number => {
      seed = (seed * 1103515245 + 12345) % 2 ** 31;
      return seed % n;
    };
    const pick = <T>(xs: readonly T[]): T => xs[rnd(xs.length)]!;
    const laps = [90000, 91000];
    const anEntry = (): GhostEntry => {
      const kind = rnd(3);
      return entry(pick(laps), pick(['mazda-rx7', 'ford-gt']), {
        sim: SIM_VERSION,
        date: pick(['2026-12-01T00:00:00.000Z', '2026-12-02T00:00:00.000Z']),
        ...(kind === 0 ? {} : { paint: STOCK_PAINT, motion: '', marks: '' }),
        inputs: kind === 2 ? '' : pick(['P', 'Q']),
      });
    };
    const aCar = (): CarBest => {
      const inputs = pick(['', 'P', 'Q']);
      return car(pick(laps), { sim: pick([SIM_VERSION - 1, SIM_VERSION]), inputs, upload: pick(['pending', 'done', ...(inputs === '' ? [] : ['rejected' as const])]) });
    };
    // 사본은 읽기·합치기 때 늘 「칸 최고를 낸 차의 항목이 있고 그 기록보다 느리지 않다」로 맞춘다 — 만든 표도 한 번 맞춰(빈 표와 합쳐) 넣는다.
    const aTable = (): Record<string, ChallengeSlot> => {
      const cars: Record<string, CarBest> = {};
      for (const id of ['mazda-rx7', 'ford-gt']) if (rnd(2)) cars[id] = aCar();
      return mergeSlots(one(rnd(3) ? { best: anEntry(), cars } : { cars }), {});
    };
    for (let i = 0; i < 3000; i++) {
      const [a, b, c] = [aTable(), aTable(), aTable()];
      const ab = mergeSlots(a, b);
      expect(mergeSlots(b, a)).toEqual(ab);
      expect(mergeSlots(ab, ab)).toEqual(ab);
      expect(mergeSlots(ab, b)).toEqual(ab);
      expect(mergeSlots(ab, c)).toEqual(mergeSlots(a, mergeSlots(b, c)));
    }
  });

  it('넘긴 표는 바꾸지 않는다(순수 함수)', () => {
    const a = one({ best: entry(90000), cars: { 'mazda-rx7': car(95000) } });
    const b = one({ cars: { 'mazda-rx7': car(91000, { upload: 'done' }) } });
    const before = JSON.stringify([a, b]);
    const merged = mergeSlots(a, b);
    merged['coast:dry']!.cars['mazda-rx7']!.upload = 'rejected';
    expect(JSON.stringify([a, b])).toBe(before);
  });
});

/** 두 탭: 저장소에 쓸 때마다 이벤트를 모아 두었다가 모든 탭에 보낸다(쓴 탭 자신에게도 — 받아도 해가 없어야 한다). */
function twoTabs(mem: MemStorage): { a: GhostStore; b: GhostStore; drain: () => number } {
  const queue: string[] = [];
  mem.onSet = (k) => queue.push(k);
  const wins = [new FakeWindow(), new FakeWindow()];
  const a = testGhosts(mem);
  const b = testGhosts(mem);
  a.listen(wins[0]!);
  b.listen(wins[1]!);
  /** 이벤트가 그칠 때까지 보낸다. 그동안 쓴 횟수를 돌려준다(끝없이 주고받으면 실패). */
  const drain = (): number => {
    const before = mem.writes;
    for (let n = 0; queue.length > 0; n++) {
      if (n > 20) throw new Error('탭끼리 끝없이 주고받는다');
      const k = queue.shift()!;
      for (const w of wins) w.fire(k);
    }
    return mem.writes - before;
  };
  return { a, b, drain };
}

describe('GhostStore — 여러 탭(R-8)', () => {
  it('두 탭이 같은 저장소를 번갈아 쓰면 둘 다 남는다', () => {
    const mem = new MemStorage();
    const a = testGhosts(mem);
    const b = testGhosts(mem);
    a.submit(entry(90000, 'mazda-rx7'));
    expect(b.submit(entry(95000, 'audi-r8-v10'))).toEqual({ newBest: false, carBest: true, prevBestMs: 90000, prevCarBestMs: undefined });
    a.submit(entry(80000, 'ford-gt', { trackId: 'city' }));
    const fresh = testGhosts(mem);
    expect(laps(fresh.slot('coast', 'dry'))).toEqual({ 'mazda-rx7': 90000, 'audi-r8-v10': 95000 });
    expect(fresh.slot('coast', 'dry')?.best?.carId).toBe('mazda-rx7');
    expect(fresh.slot('city', 'dry')?.best?.lapMs).toBe(80000);
  });

  it('다른 탭이 더 빠른 기록을 이미 냈으면 이 탭의 판은 신기록이 아니다', () => {
    const mem = new MemStorage();
    const a = testGhosts(mem);
    const b = testGhosts(mem);
    b.submit(entry(89000, 'mazda-rx7', { inputs: 'B' }));
    expect(a.submit(entry(90000, 'mazda-rx7', { inputs: 'A' }))).toEqual({ newBest: false, carBest: false, prevBestMs: 89000, prevCarBestMs: 89000 });
    expect(a.slot('coast', 'dry')?.best?.inputs).toBe('B');
    expect(testGhosts(mem).slot('coast', 'dry')?.cars['mazda-rx7']?.inputs).toBe('B');
  });

  it('storage 이벤트(이 키·통째로 비움)를 받으면 다시 읽어 합친다 — 다른 키·해지 뒤는 무시하고, 저장소와 뜻이 같으면 다시 쓰지 않는다', () => {
    const mem = new MemStorage();
    const win = new FakeWindow();
    const a = testGhosts(mem);
    const b = testGhosts(mem);
    const stop = a.listen(win);
    b.submit(entry(90000));
    win.fire('apex-overdrive:save');
    expect(a.slot('coast', 'dry')).toBeUndefined();
    const writes = mem.writes;
    win.fire(GHOSTS_KEY);
    expect(a.slot('coast', 'dry')?.best?.lapMs).toBe(90000);
    expect(mem.writes).toBe(writes);
    b.submit(entry(85000));
    win.fire(null);
    expect(a.slot('coast', 'dry')?.best?.lapMs).toBe(85000);
    stop();
    b.submit(entry(80000));
    win.fire(GHOSTS_KEY);
    expect(a.slot('coast', 'dry')?.best?.lapMs).toBe(85000);
  });

  it('옛 코드 탭이 version 1로 덮어쓰면 이벤트를 받은 탭이 제 기록을 한 번 다시 쓴다 — 옛 꼴 기록은 들이지 않는다(주고받다 곧 멈춘다)', () => {
    const mem = new MemStorage();
    const { a, drain } = twoTabs(mem);
    a.submit(entry(90000, 'mazda-rx7', { inputs: 'RX7' }));
    a.submit(entry(95000, 'audi-r8-v10', { inputs: 'R8' }));
    drain();
    // 옛 코드는 칸 최고와 차별 시각만 안다(그 탭이 들고 있던 다른 칸의 옛 기록도 함께 쓴다).
    mem.setItem(
      GHOSTS_KEY,
      JSON.stringify({
        version: 1,
        slots: {
          'coast:dry': { best: entry(90000, 'mazda-rx7', { inputs: 'RX7' }), carBest: { 'mazda-rx7': 90000, 'audi-r8-v10': 95000 } },
          'city:dry': { best: entry(80000, 'ford-gt', { trackId: 'city' }), carBest: { 'ford-gt': 80000 } },
        },
      }),
    );
    expect(drain()).toBe(1);
    const fresh = testGhosts(mem);
    expect(fresh.pending(1).map((p) => p.inputs)).toEqual(['R8', 'RX7']);
    expect(fresh.slot('city', 'dry')).toBeUndefined();
    expect(JSON.parse(mem.getItem(GHOSTS_KEY)!).version).toBe(3);
    expect(mem.getItem(`${GHOSTS_KEY}:backup`)).toBeNull();
  });

  it('두 탭의 메모리에만 남은 기록도 이벤트 몇 번 안에 모두 저장소로 돌아가고 멈춘다', () => {
    const mem = new MemStorage();
    const { a, b, drain } = twoTabs(mem);
    a.submit(entry(90000, 'mazda-rx7'));
    b.submit(entry(80000, 'ford-gt', { trackId: 'city' }));
    drain();
    // 저장소가 다른 판 하나만 남긴 채 덮였다(동시에 쓴 탭 등).
    mem.setItem(GHOSTS_KEY, JSON.stringify({ version: 3, slots: { 'coast:wet': { cars: { 'bmw-m4': car(99000) } } } }));
    expect(drain()).toBeLessThanOrEqual(2);
    const fresh = testGhosts(mem);
    expect(Object.keys(fresh.pending(1).reduce<Record<string, true>>((o, p) => ({ ...o, [`${p.trackId}:${p.surface}:${p.carId}`]: true }), {})).sort()).toEqual([
      'city:dry:ford-gt',
      'coast:dry:mazda-rx7',
      'coast:wet:bmw-m4',
    ]);
  });

  it('마지막으로 읽거나 쓴 원문과 같으면 다시 풀지 않는다', () => {
    const mem = new MemStorage();
    const win = new FakeWindow();
    const a = testGhosts(mem);
    const b = testGhosts(mem);
    a.listen(win);
    b.submit(entry(90000));
    const parse = vi.spyOn(JSON, 'parse');
    try {
      win.fire(GHOSTS_KEY);
      expect(parse).toHaveBeenCalledTimes(1);
      win.fire(GHOSTS_KEY);
      a.submit(entry(95000, 'audi-r8-v10'));
      a.markUpload(entry(95000, 'audi-r8-v10'), 'done');
      expect(parse).toHaveBeenCalledTimes(1);
    } finally {
      parse.mockRestore();
    }
  });

  it('discardBest: 버린 기록이 저장소의 옛 원문과 합쳐져 되살아나지 않는다', () => {
    const mem = new MemStorage();
    const store = testGhosts(mem);
    store.submit(entry(90000, 'mazda-rx7'));
    store.discardBest('coast', 'dry');
    store.submit(entry(95000, 'audi-r8-v10'));
    expect(store.slot('coast', 'dry')?.best?.carId).toBe('audi-r8-v10');
    expect(testGhosts(mem).slot('coast', 'dry')?.best?.carId).toBe('audi-r8-v10');
    expect(laps(store.slot('coast', 'dry'))).toEqual({ 'mazda-rx7': 90000, 'audi-r8-v10': 95000 });
  });

  it('discardBest: 그 사이 다른 탭이 낸 더 빠른 기록은 버리지 않는다', () => {
    const mem = new MemStorage();
    testGhosts(mem).submit(entry(90000, 'mazda-rx7'));
    const a = testGhosts(mem);
    const b = testGhosts(mem);
    b.submit(entry(85000, 'audi-r8-v10'));
    a.discardBest('coast', 'dry'); // a가 들고 있는 90000(풀 수 없다고 본 기록)을 버리려 한다
    expect(a.slot('coast', 'dry')?.best?.lapMs).toBe(85000);
    expect(testGhosts(mem).slot('coast', 'dry')?.best?.lapMs).toBe(85000);
  });

  it('합치려고 읽은 원문이 JSON이 아니면 합치지 않고 내 것을 쓴다(백업은 그대로), 깨진 칸은 그 칸만 백업에 더하고 알린다', () => {
    const mem = new MemStorage();
    mem.setItem(GHOSTS_KEY, '{first broken');
    const store = testGhosts(mem);
    expect(store.takeDropped()).toBe(true);
    // 다른 탭이 이상한 값을 썼다.
    mem.setItem(GHOSTS_KEY, '{second broken');
    store.submit(entry(90000));
    expect(testGhosts(mem).slot('coast', 'dry')?.best?.lapMs).toBe(90000);
    expect(backupParts(mem)).toEqual({ '': '{first broken' });
    expect(store.dropped).toBe(false);
    mem.setItem(GHOSTS_KEY, JSON.stringify({ version: 3, slots: { 'city:dry': { best: { lapMs: 'x' }, cars: {} }, 'city:wet': { cars: { 'ford-gt': car(80000) } } } }));
    store.submit(entry(95000, 'audi-r8-v10'));
    const fresh = testGhosts(mem);
    expect(fresh.slot('city', 'wet')?.cars['ford-gt']?.lapMs).toBe(80000);
    expect(laps(fresh.slot('coast', 'dry'))).toEqual({ 'mazda-rx7': 90000, 'audi-r8-v10': 95000 });
    expect(backupParts(mem)).toEqual({ '': '{first broken', 'city:dry': { best: { lapMs: 'x' }, cars: {} } });
    expect(store.dropped).toBe(true);
  });

  it('쓰기에 실패한 뒤(persistent 거짓)에는 합치지도 않는다', () => {
    const mem = new MemStorage();
    const win = new FakeWindow();
    const store = testGhosts(mem);
    store.listen(win);
    mem.failWrites = true;
    store.submit(entry(90000));
    expect(store.persistent).toBe(false);
    mem.map.set(GHOSTS_KEY, JSON.stringify({ version: 3, slots: { 'city:wet': { cars: { 'ford-gt': car(80000) } } } }));
    store.submit(entry(95000, 'audi-r8-v10'));
    win.fire(GHOSTS_KEY);
    expect(store.slot('city', 'wet')).toBeUndefined();
  });

  it('다음 버전(version 4 이상)의 저장을 읽으면 읽을 수 있는 것만 읽고 쓰지 않는다(그 탭의 데이터를 지우지 않게)', () => {
    const mem = new MemStorage();
    const raw = JSON.stringify({ version: 4, slots: { 'coast:dry': { best: entry(90000), cars: { 'mazda-rx7': car(90000), 'audi-r8-v10': { lapMs: 93000, fancy: true } } } } });
    mem.setItem(GHOSTS_KEY, raw);
    const store = testGhosts(mem);
    expect(store.persistent).toBe(false);
    expect(store.slot('coast', 'dry')?.best?.lapMs).toBe(90000);
    store.submit(entry(85000));
    expect(mem.getItem(GHOSTS_KEY)).toBe(raw);
    expect(mem.getItem(`${GHOSTS_KEY}:backup`)).toBeNull();
  });

  it('다음 버전이 구조를 바꿔 칸 표(slots)가 없어도 다음 버전으로 보고 쓰지 않는다(백업도 하지 않는다)', () => {
    const mem = new MemStorage();
    const raw = JSON.stringify({ version: 4, records: { 'coast:dry': [] } });
    mem.setItem(GHOSTS_KEY, raw);
    const store = testGhosts(mem);
    expect(store.persistent).toBe(false);
    expect(store.dropped).toBe(false);
    store.submit(entry(90000));
    expect(mem.getItem(GHOSTS_KEY)).toBe(raw);
    expect(mem.getItem(`${GHOSTS_KEY}:backup`)).toBeNull();
    // 쓰던 탭이 합치다가 만나도 같다.
    const other = new MemStorage();
    const live = testGhosts(other);
    live.submit(entry(90000));
    other.setItem(GHOSTS_KEY, raw);
    live.submit(entry(85000));
    expect(live.persistent).toBe(false);
    expect(other.getItem(GHOSTS_KEY)).toBe(raw);
    expect(other.getItem(`${GHOSTS_KEY}:backup`)).toBeNull();
  });

  it('쓰던 중 다른 탭이 다음 버전으로 저장하면 그때부터 쓰지 않는다', () => {
    const mem = new MemStorage();
    const store = testGhosts(mem);
    store.submit(entry(90000));
    const raw = JSON.stringify({ version: 4, slots: { 'city:dry': { cars: { 'ford-gt': car(80000) } } } });
    mem.setItem(GHOSTS_KEY, raw);
    store.submit(entry(85000));
    expect(store.persistent).toBe(false);
    expect(mem.getItem(GHOSTS_KEY)).toBe(raw);
    expect(store.slot('city', 'dry')?.cars['ford-gt']?.lapMs).toBe(80000);
  });
});

describe('GhostStore — 쓰기 미루기(DeferredWriter)', () => {
  it('주행 중에는 저장소에 쓰지 않고, 미뤄 둔 쓰기는 그사이 다른 탭이 쓴 것과 합쳐 쓴다', () => {
    const mem = new MemStorage();
    let racing = true;
    const writer = new DeferredWriter(() => racing);
    const store = testGhosts(mem, writer);
    store.submit(entry(90000, 'mazda-rx7'));
    expect(mem.writes).toBe(0);
    testGhosts(mem).submit(entry(95000, 'audi-r8-v10')); // 다른 탭(바로 쓴다)
    racing = false;
    writer.flush();
    expect(mem.writes).toBe(2);
    const fresh = testGhosts(mem);
    expect(laps(fresh.slot('coast', 'dry'))).toEqual({ 'mazda-rx7': 90000, 'audi-r8-v10': 95000 });
    expect(fresh.slot('coast', 'dry')?.best?.carId).toBe('mazda-rx7');
  });

  it('주행 중에는 다른 탭의 쓰기를 그 자리에서 풀지 않고(저장소를 읽지 않는다) 주행이 끝나면 합친다', () => {
    const mem = new MemStorage();
    const win = new FakeWindow();
    let racing = true;
    const writer = new DeferredWriter(() => racing);
    const store = testGhosts(mem, writer);
    store.listen(win);
    testGhosts(mem).submit(entry(90000)); // 다른 탭
    const reads = vi.spyOn(mem, 'getItem');
    win.fire(GHOSTS_KEY);
    expect(reads).not.toHaveBeenCalled();
    expect(store.slot('coast', 'dry')).toBeUndefined();
    racing = false;
    writer.flush();
    expect(store.slot('coast', 'dry')?.best?.lapMs).toBe(90000);
  });

  it('미룬 합치기가 미룬 이 탭의 쓰기를 지우지 않는다 — 다른 탭 원문을 이벤트보다 먼저 읽은 올림 표시도 남는다', () => {
    const mem = new MemStorage();
    const win = new FakeWindow();
    let racing = false;
    const writer = new DeferredWriter(() => racing);
    const store = testGhosts(mem, writer);
    store.listen(win);
    const e = entry(90000);
    store.submit(e);
    racing = true;
    testGhosts(mem).submit(entry(95000, 'audi-r8-v10')); // 다른 탭 — 이벤트는 아직 오지 않았다
    store.markUpload(e, 'done'); // 그 원문을 먼저 읽고 쓰기는 미룬다
    win.fire(GHOSTS_KEY);
    racing = false;
    writer.flush();
    const fresh = testGhosts(mem).slot('coast', 'dry');
    expect(fresh?.cars['mazda-rx7']?.upload).toBe('done');
    expect(laps(fresh)).toEqual({ 'mazda-rx7': 90000, 'audi-r8-v10': 95000 });
  });

  it('깨진 원문의 백업도 주행 중에는 미룬다', () => {
    const mem = new MemStorage();
    mem.setItem(GHOSTS_KEY, '{not json');
    const writer = new DeferredWriter(() => true);
    const store = testGhosts(mem, writer);
    expect(store.dropped).toBe(true);
    expect(mem.writes).toBe(1);
    writer.flush();
    expect(backupParts(mem)['']).toBe('{not json');
    expect(JSON.parse(mem.getItem(GHOSTS_KEY)!).slots).toEqual({});
  });
});

describe('GhostStore — 닫기(계정 지우기)', () => {
  it('닫으면 미룬 쓰기·백업을 버리고, 그 뒤의 올림 표시·판·버리기도 저장소에 쓰지 않는다(지운 키를 다시 만들지 않는다) — 메모리에는 남는다', () => {
    const mem = new MemStorage();
    mem.setItem(GHOSTS_KEY, '{not json');
    const writer = new DeferredWriter(() => true);
    const store = testGhosts(mem, writer);
    const e = entry(90000);
    store.submit(e);
    store.close();
    mem.removeItem(GHOSTS_KEY);
    writer.flush();
    store.markUpload(e, 'done');
    store.submit(entry(89000));
    store.discardBest('coast', 'dry');
    writer.flush();
    expect([...mem.map.keys()]).toEqual([]);
    expect(store.persistent).toBe(false);
    expect(store.slot('coast', 'dry')?.cars['mazda-rx7']?.lapMs).toBe(89000);
  });

  it('닫으면 미뤄 둔 다른 탭 합치기(`:pull` 자리)도 버린다 — 닫은 뒤에는 이 사본의 미룬 일이 하나도 돌지 않는다', () => {
    const writer = new DeferredWriter(() => true);
    const ran: string[] = [];
    const write = writer.write.bind(writer);
    vi.spyOn(writer, 'write').mockImplementation((key, job) =>
      write(key, () => {
        ran.push(key);
        job();
      }),
    );
    const store = testGhosts(new MemStorage(), writer);
    const win = new FakeWindow();
    store.listen(win);
    store.submit(entry(90000));
    win.fire(GHOSTS_KEY);
    store.close();
    writer.flush();
    expect(ran).toEqual([]);
  });
});

describe('GhostStore — 저장 공간 비우기(freeSpace)', () => {
  /** 한도 6,000자인 저장소에 다른 계정 사본 흉내(키마다 2,500자)를 채워 둔다. */
  function full(others: string[]) {
    const mem = new MemStorage();
    for (const k of others) mem.setItem(k, 'x'.repeat(2500));
    mem.quota = 6000;
    return mem;
  }
  /** 남은 다른 사본을 하나씩 지운다(지웠는지). */
  const freeing = (mem: MemStorage, others: string[]) => vi.fn(() => others.some((k) => mem.map.delete(k)));
  const big = (lapMs: number): GhostEntry => entry(lapMs, 'mazda-rx7', { inputs: 'A'.repeat(1500) });

  it('한도에 걸리면 자기 백업을 먼저 지우고, 그래도 안 되면 freeSpace가 비울 때마다 다시 쓴다', () => {
    const others = ['o1', 'o2'];
    const mem = full(others);
    mem.setItem(`${GHOSTS_KEY}:backup`, 'b'.repeat(100));
    const free = freeing(mem, others);
    const store = new GhostStore(mem, GHOSTS_KEY, new DeferredWriter(() => false), free);
    store.submit(big(90000));
    expect(store.persistent).toBe(true);
    expect(mem.getItem(`${GHOSTS_KEY}:backup`)).toBeNull();
    expect(free).toHaveBeenCalledTimes(1);
    expect([...mem.map.keys()].sort()).toEqual([GHOSTS_KEY, 'o2']);
    expect(new GhostStore(mem, GHOSTS_KEY, new DeferredWriter(() => false)).slot('coast', 'dry')?.best?.lapMs).toBe(90000);
  });

  it('백업만 지워 자리가 나면 freeSpace는 부르지 않는다', () => {
    const mem = full(['o1', 'o2']);
    mem.setItem(`${GHOSTS_KEY}:backup`, 'b'.repeat(900));
    const free = vi.fn(() => true);
    new GhostStore(mem, GHOSTS_KEY, new DeferredWriter(() => false), free).submit(entry(90000));
    expect(free).not.toHaveBeenCalled();
    expect(mem.getItem(GHOSTS_KEY)).not.toBeNull();
  });

  it('freeSpace가 비운 것이 없다고 하면 메모리에만 둔다', () => {
    const mem = full(['o1', 'o2']);
    const free = vi.fn(() => false);
    const store = new GhostStore(mem, GHOSTS_KEY, new DeferredWriter(() => false), free);
    store.submit(big(90000));
    expect(free).toHaveBeenCalledTimes(1);
    expect(store.persistent).toBe(false);
    expect(mem.getItem(GHOSTS_KEY)).toBeNull();
  });
});

/** 서버 「내 기록」의 기록 도전 줄(랩만 — 조작 기록은 코스마다 따로): 지금 물리 줄. */
const row = (lapMs: number, over: Partial<MyChallengeRow> = {}): MyChallengeRow => ({
  sim: SIM_VERSION,
  trackId: 'coast',
  surface: 'dry',
  carId: 'mazda-rx7',
  assists: 0,
  lapMs,
  date: '2026-12-10T00:00:00.000Z',
  ...over,
});
/** 옛 물리 줄(「업데이트 전 기록」). */
const oldRow = (lapMs: number, over: Partial<MyChallengeRow> = {}): MyChallengeRow => row(lapMs, { sim: SIM_VERSION - 1, ...over });
/** 코스 최고(GET /api/records?track=&surface=의 best): 그 줄 + 조작 기록. */
const course = (lapMs: number, over: Partial<CourseBest> = {}): CourseBest => ({ ...row(lapMs), inputs: 'SRV', ...over });
/** 서버 줄의 움직임 없는 칸 최고(되살릴 기록): 기본 색 · 낮 · 노면의 날씨. 조작 기록은 코스 최고에서만(줄에는 없다). */
const bare = (r: MyChallengeRow | CourseBest, weather: Weather = 'clear'): GhostEntry => ({
  format: 1,
  sim: r.sim,
  trackId: r.trackId,
  surface: r.surface,
  carId: r.carId,
  paint: STOCK_PAINT,
  timeOfDay: 'day',
  weather,
  assists: r.assists,
  lapMs: r.lapMs,
  date: r.date,
  motion: '',
  inputs: 'inputs' in r ? r.inputs : '',
  marks: '',
});
/** 서버 줄의 차 항목: 서버가 가진 그 차 최고(올림 — 조작 기록은 싣지 않는다). */
const served = (lapMs: number, over: Partial<CarBest> = {}): CarBest => ({ lapMs, sim: SIM_VERSION, assists: 0, inputs: '', upload: 'done', ...over });

describe('GhostStore — 서버 줄 합치기(applyServer)', () => {
  it('서버 줄 → 칸: 차마다 서버가 가진 최고(올림 · 조작 기록 없음), 지금 물리 줄 중 가장 빠른 줄이 조작 기록을 받아야 되살릴 칸 최고 — 옛 물리 줄은 칸 최고가 되지 않는다', () => {
    const store = testGhosts(new MemStorage());
    const r8 = row(90000, { carId: 'audi-r8-v10', assists: 1 });
    store.applyServer([
      row(91000),
      r8,
      oldRow(88000), // RX-7의 옛 물리 시각이 더 빠르다 → 화면 비교용(olderMs)
      oldRow(87000, { carId: 'ford-gt' }), // 옛 물리 줄뿐인 차 → 그 물리의 항목
      oldRow(60000, { trackId: 'city' }), // 옛 물리 줄뿐인 칸 → 칸 최고 없음
      row(99000, { surface: 'wet' }),
      row(70000, { trackId: 'city', surface: 'snow' }),
    ]);
    expect(store.slot('coast', 'dry')).toEqual({
      best: bare(r8),
      cars: {
        'mazda-rx7': served(91000, { olderMs: 88000 }),
        'audi-r8-v10': served(90000, { assists: 1 }),
        'ford-gt': served(87000, { sim: SIM_VERSION - 1 }),
      },
    });
    expect(needsInputs(store.slot('coast', 'dry')!.best!)).toBe(true);
    expect(store.slot('city', 'dry')).toEqual({ cars: { 'mazda-rx7': served(60000, { sim: SIM_VERSION - 1 }) } });
    expect(store.slot('coast', 'wet')?.best).toEqual(bare(row(99000, { surface: 'wet' }), 'rain'));
    expect(store.slot('city', 'snow')?.best?.weather).toBe('snow');
    expect(store.pending(SIM_VERSION)).toEqual([]);
  });

  it('줄에 조작 기록이 실려 와도 쓰지 않는다(칸 최고는 늘 코스 최고로 받는다)', () => {
    const store = testGhosts(new MemStorage());
    expect(store.applyServer([{ ...row(90000), inputs: 'OLD' }])).toBe(true);
    expect(store.slot('coast', 'dry')).toEqual({ best: bare(row(90000)), cars: { 'mazda-rx7': served(90000) } });
  });

  it('사본과 합친다: 서버 랩보다 엄격히 빠른 이 PC의 판만 올릴 차례 — 같은 랩(서버는 먼저 올린 것을 지킨다)·느린 판은 서버 줄(올림)로, 저장소에도', () => {
    const mem = new MemStorage();
    const store = testGhosts(mem);
    const now = (lapMs: number, carId: string, inputs: string) => entry(lapMs, carId, { sim: SIM_VERSION, inputs });
    store.submit(now(90000, 'mazda-rx7', 'SENT')); // 올렸지만 올림 표시 전(답을 잃음 · 다른 탭이 올림)
    store.submit(now(95000, 'audi-r8-v10', 'LOCAL')); // 이 PC에만
    store.submit(now(92000, 'bmw-m4', 'SLOW')); // 서버가 더 빠르다
    const fast = now(79000, 'ford-gt', 'FAST'); // 서버보다 빠르다
    store.submit(fast);
    store.applyServer([row(90000), row(91000, { carId: 'bmw-m4' }), row(80000, { carId: 'ford-gt' })]);
    const slot = store.slot('coast', 'dry');
    expect(slot?.cars['mazda-rx7']).toEqual(served(90000));
    expect(slot?.cars['bmw-m4']).toEqual(served(91000));
    expect(store.pending(SIM_VERSION).map((p) => [p.carId, p.inputs])).toEqual([
      ['audi-r8-v10', 'LOCAL'],
      ['ford-gt', 'FAST'],
    ]);
    expect(slot?.best).toEqual(fast);
    expect(testGhosts(mem).slot('coast', 'dry')).toEqual(slot);
  });

  it('칸 최고를 낸 이 PC의 판이 서버에 이미 있으면(같은 랩) 올릴 차례가 아니다 — 칸 최고의 조작 기록으로 차 항목을 다시 올릴 차례로 채우지 않는다', () => {
    const mem = new MemStorage();
    const store = testGhosts(mem);
    const run = entry(90000, 'mazda-rx7', { sim: SIM_VERSION, inputs: 'SENT' });
    store.submit(run);
    store.applyServer([row(90000)]);
    expect(store.slot('coast', 'dry')).toEqual({ best: run, cars: { 'mazda-rx7': served(90000) } });
    expect(store.pending(SIM_VERSION)).toEqual([]);
    expect(testGhosts(mem).pending(SIM_VERSION)).toEqual([]);
  });

  it('올린 판(올림 표시 — 조작 기록 있음)과 서버 줄이 같은 랩이면 그대로 올림이다', () => {
    const store = testGhosts(new MemStorage());
    const run = entry(90000, 'mazda-rx7', { sim: SIM_VERSION, inputs: 'SENT' });
    store.submit(run);
    store.markUpload(run, 'done');
    store.applyServer([row(90000)]);
    expect(store.slot('coast', 'dry')?.cars['mazda-rx7']?.upload).toBe('done');
    expect(store.pending(SIM_VERSION)).toEqual([]);
  });

  it('합쳐도 바뀐 것이 없으면 저장소에 쓰지 않는다', () => {
    const mem = new MemStorage();
    const store = testGhosts(mem);
    store.applyServer([row(90000), oldRow(88000)]);
    const writes = mem.writes;
    store.applyServer([row(90000), oldRow(88000)]);
    expect(mem.writes).toBe(writes);
  });

  it('옛 물리 줄뿐인 차도 다시 읽고 다시 합쳐도 쓰지 않는다', () => {
    const mem = new MemStorage();
    const rows = [oldRow(87000, { carId: 'ford-gt' })];
    testGhosts(mem).applyServer(rows);
    const writes = mem.writes;
    const again = testGhosts(mem);
    expect(again.applyServer(rows)).toBe(true);
    expect(mem.writes).toBe(writes);
    expect(again.slot('coast', 'dry')).toEqual({ cars: { 'ford-gt': served(87000, { sim: SIM_VERSION - 1 }) } });
  });

  it('꼴이 틀린 답(줄 하나라도 · 배열이 아님)은 받지 않는다 — false, 사본 그대로, 경고 한 줄', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const mem = new MemStorage();
    const store = testGhosts(mem);
    const bad: unknown[] = [
      { ...row(80000), surface: 'mud' },
      { ...row(80000), lapMs: -1 },
      { ...row(80000), assists: 9 },
      { ...row(80000), date: 'yesterday' },
      { ...row(80000), date: '2026-12-10' },
      null,
    ];
    for (const b of bad) expect(store.applyServer([row(90000), b])).toBe(false);
    expect(store.applyServer({ challenge: [row(90000)] })).toBe(false);
    expect(store.slot('coast', 'dry')).toBeUndefined();
    expect(mem.writes).toBe(0);
    expect(warn).toHaveBeenCalledTimes(bad.length + 1);
    expect(store.applyServer([row(90000)])).toBe(true);
    warn.mockRestore();
  });
});

describe('GhostStore — 코스 최고의 조작 기록 합치기(applyCourseBest)', () => {
  it('칸 최고가 그 판(움직임·조작 기록 없음)이면 조작 기록이 채워진다 — 저장소에 남아 다시 받지 않는다(「내 기록」을 다시 합쳐도 그대로)', () => {
    const mem = new MemStorage();
    const store = testGhosts(mem);
    store.applyServer([row(90000)]);
    expect(store.applyCourseBest(course(90000))).toBe(true);
    const want = bare(course(90000));
    expect(store.slot('coast', 'dry')).toEqual({ best: want, cars: { 'mazda-rx7': served(90000) } });
    expect([needsRebuild(want), needsInputs(want)]).toEqual([true, false]);
    store.applyServer([row(90000)]);
    expect(store.slot('coast', 'dry')?.best).toEqual(want);
    const again = testGhosts(mem);
    again.applyServer([row(90000)]);
    expect(again.slot('coast', 'dry')?.best).toEqual(want);
  });

  it('그사이 서버에 더 빠른 판이 올라왔으면(다른 PC) 그 판이 칸 최고가 된다 — 조작 기록이 있어 바로 되살릴 수 있고, 차 항목은 서버 줄처럼', () => {
    const store = testGhosts(new MemStorage());
    store.applyServer([row(90000)]);
    expect(store.applyCourseBest(course(85000, { carId: 'ford-gt', assists: 2, inputs: 'FORD' }))).toBe(true);
    expect(store.slot('coast', 'dry')).toEqual({
      best: bare(course(85000, { carId: 'ford-gt', assists: 2, inputs: 'FORD' })),
      cars: { 'mazda-rx7': served(90000), 'ford-gt': served(85000, { assists: 2 }) },
    });
  });

  it('이 PC의 더 빠른 판(움직임 있음)은 밀어내지 않는다', () => {
    const store = testGhosts(new MemStorage());
    const fast = entry(80000, 'mazda-rx7', { sim: SIM_VERSION, inputs: 'FAST' });
    store.submit(fast);
    expect(store.applyCourseBest(course(90000))).toBe(true);
    expect(store.slot('coast', 'dry')?.best).toEqual(fast);
    expect(store.pending(SIM_VERSION).map((p) => p.inputs)).toEqual(['FAST']);
  });

  it('꼴이 틀리면(없음 · 조작 기록 없음 · 빈 조작 기록 · 옛 물리 · 꼴 틀린 줄) 받지 않는다 — false, 사본 그대로, 경고', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const mem = new MemStorage();
    const store = testGhosts(mem);
    store.applyServer([row(90000)]);
    const writes = mem.writes;
    const bad: unknown[] = [undefined, null, row(90000), course(90000, { inputs: '' }), course(90000, { sim: SIM_VERSION - 1 }), { ...course(90000), lapMs: -1 }, { ...course(90000), inputs: 7 }];
    for (const b of bad) expect(store.applyCourseBest(b), JSON.stringify(b)).toBe(false);
    expect(store.slot('coast', 'dry')?.best).toEqual(bare(row(90000)));
    expect(mem.writes).toBe(writes);
    expect(warn).toHaveBeenCalledTimes(bad.length);
    warn.mockRestore();
  });

  it('두 탭: 한 탭이 받은 조작 기록이 다른 탭에도 모이고, 조작 기록 없는 서버 줄을 다시 받아도 덮지 않는다', () => {
    const mem = new MemStorage();
    const { a, b, drain } = twoTabs(mem);
    a.applyServer([row(90000)]);
    drain();
    b.applyCourseBest(course(90000));
    a.applyServer([row(90000)]); // a는 이벤트를 받기 전 — 조작 기록 없는 것을 들고 서버 답을 다시 받는다
    drain();
    for (const tab of [a, b, testGhosts(mem)]) expect(tab.slot('coast', 'dry')?.best).toEqual(bare(course(90000)));
  });
});

describe('GhostStore — 되살릴 기록(움직임 없는 칸 최고)', () => {
  it('needsRebuild: 움직임·표지가 빈 지금 물리의 기록(서버 줄로 지은 칸 최고) · needsInputs: 그중 조작 기록을 아직 받지 않은 것 — 재생(playbackOf)은 되살린 뒤에만', () => {
    const b = bare(row(90000));
    expect([needsRebuild(b), needsInputs(b)]).toEqual([true, true]);
    const got = bare(course(90000));
    expect([needsRebuild(got), needsInputs(got)]).toEqual([true, false]);
    const run = entry(90000, 'mazda-rx7', { sim: SIM_VERSION });
    expect([needsRebuild(run), needsInputs(run)]).toEqual([false, false]);
    expect([needsRebuild({ ...b, sim: SIM_VERSION - 1 }), needsInputs({ ...b, sim: SIM_VERSION - 1 })]).toEqual([false, false]);
    expect(() => playbackOf(b)).toThrow();
    expect(() => playbackOf(got)).toThrow();
  });

  it('submit: 다 달린 판은 풀려야 한다 — 움직임 없는 기록(되살리기 전)은 받지 않는다(읽기·서버 줄에만 있다)', () => {
    const mem = new MemStorage();
    const store = testGhosts(mem);
    expect(() => store.submit(bare(course(90000)))).toThrow();
    expect(store.slot('coast', 'dry')).toBeUndefined();
    expect(mem.writes).toBe(0);
  });

  it('저장소를 거쳐도 그대로 읽힌다(조작 기록을 받기 전 · 받은 뒤 모두 — 깨진 기록으로 버리지 않는다)', () => {
    const mem = new MemStorage();
    const store = testGhosts(mem);
    store.applyServer([row(90000), row(95000, { surface: 'wet' })]);
    store.applyCourseBest(course(95000, { surface: 'wet' }));
    const again = testGhosts(mem);
    expect(again.slot('coast', 'dry')?.best).toEqual(bare(row(90000)));
    expect(again.slot('coast', 'wet')?.best).toEqual(bare(course(95000, { surface: 'wet' }), 'rain'));
    expect(again.dropped).toBe(false);
  });

  it('물리가 바뀌어 되살릴 수 없게 된 기록은 알리지 않고 버린다(깨진 것이 아니다) — 차별 최고는 남는다', () => {
    const mem = new MemStorage();
    const cars = { 'mazda-rx7': car(90000, { sim: SIM_VERSION - 1, inputs: 'SRV', upload: 'done' }) };
    for (const stale of [bare(course(90000, { sim: SIM_VERSION - 1 })), bare(row(90000, { sim: SIM_VERSION - 1 }))]) {
      mem.setItem(GHOSTS_KEY, JSON.stringify({ version: 3, slots: { 'coast:dry': { best: stale, cars } } }));
      const store = testGhosts(mem);
      expect(store.slot('coast', 'dry')).toEqual({ cars });
      expect(store.dropped).toBe(false);
      expect(mem.getItem(`${GHOSTS_KEY}:backup`)).toBeNull();
    }
  });
});

describe('GhostStore — 되살린 움직임 채우기(restoreBest)', () => {
  const MARKS = toBase64(encodeMarks([1000, 2000]));

  it('움직임 없는 칸 최고에 되살린 움직임·표지를 채운다 — 저장소에도, 그 뒤로는 재생할 수 있다', () => {
    const mem = new MemStorage();
    const store = testGhosts(mem);
    store.applyCourseBest(course(90000));
    const b = store.slot('coast', 'dry')!.best!;
    expect(store.restoreBest(b, STILL_MOTION, MARKS)).toBe(true);
    const want = { ...b, motion: STILL_MOTION, marks: MARKS };
    expect(store.slot('coast', 'dry')?.best).toEqual(want);
    expect(testGhosts(mem).slot('coast', 'dry')?.best).toEqual(want);
    expect(playbackOf(want).markAt(1)).toBe(2000);
  });

  it('그사이 더 빠른 판이 들어왔으면(이 탭·다른 탭) 채우지 않는다 — 새 판 그대로', () => {
    const mem = new MemStorage();
    const store = testGhosts(mem);
    store.applyCourseBest(course(90000));
    store.applyCourseBest(course(95000, { surface: 'wet' }));
    const dry = store.slot('coast', 'dry')!.best!;
    const wet = store.slot('coast', 'wet')!.best!;
    const faster = entry(85000, 'mazda-rx7', { sim: SIM_VERSION, inputs: 'NEW' });
    store.submit(faster);
    expect(store.restoreBest(dry, STILL_MOTION, MARKS)).toBe(false);
    expect(store.slot('coast', 'dry')?.best).toEqual(faster);
    const otherTab = entry(94000, 'mazda-rx7', { sim: SIM_VERSION, surface: 'wet', weather: 'rain', inputs: 'TAB' });
    testGhosts(mem).submit(otherTab);
    expect(store.restoreBest(wet, STILL_MOTION, MARKS)).toBe(false);
    expect(store.slot('coast', 'wet')?.best).toEqual(otherTab);
  });

  it('이미 채워졌거나(다른 탭이 먼저 되살림) 같은 시각의 다른 판(조작 기록·차·보조 단계)이면 채우지 않는다', () => {
    const mem = new MemStorage();
    const store = testGhosts(mem);
    store.applyCourseBest(course(90000));
    const b = store.slot('coast', 'dry')!.best!;
    expect(store.restoreBest({ ...b, inputs: 'OTHER' }, STILL_MOTION, MARKS)).toBe(false);
    expect(store.restoreBest({ ...b, carId: 'ford-gt' }, STILL_MOTION, MARKS)).toBe(false);
    expect(store.restoreBest({ ...b, assists: 2 }, STILL_MOTION, MARKS)).toBe(false);
    expect(store.slot('coast', 'dry')?.best).toEqual(b);
    testGhosts(mem).restoreBest(b, STILL_MOTION, MARKS);
    expect(store.restoreBest(b, STILL_MOTION, '')).toBe(false);
    expect(store.slot('coast', 'dry')?.best?.marks).toBe(MARKS);
  });

  it('풀리지 않는 움직임이면 채우지 않는다(되살릴 기록으로 남는다)', () => {
    const store = testGhosts(new MemStorage());
    store.applyCourseBest(course(90000));
    const b = store.slot('coast', 'dry')!.best!;
    expect(store.restoreBest(b, 'AAAA', MARKS)).toBe(false);
    expect(store.slot('coast', 'dry')?.best).toEqual(b);
  });

  it('조작 기록을 받기 전(needsInputs)이면 채우지 않는다', () => {
    const store = testGhosts(new MemStorage());
    store.applyServer([row(90000)]);
    const b = store.slot('coast', 'dry')!.best!;
    expect(store.restoreBest(b, STILL_MOTION, MARKS)).toBe(false);
    expect(store.slot('coast', 'dry')?.best).toEqual(b);
  });

  it('두 탭: 한 탭은 움직임 없는 칸 최고, 다른 탭은 되살린 것을 들고 있어도 움직임이 있는 쪽으로 모인다', () => {
    const mem = new MemStorage();
    const { a, b, drain } = twoTabs(mem);
    a.applyCourseBest(course(90000));
    drain();
    const plain = b.slot('coast', 'dry')!.best!;
    expect(needsRebuild(plain)).toBe(true);
    expect(b.restoreBest(plain, STILL_MOTION, MARKS)).toBe(true);
    a.applyServer([row(90000)]); // a는 이벤트를 받기 전 — 움직임 없는 것을 들고 서버 답을 다시 받는다
    drain();
    const want = { ...plain, motion: STILL_MOTION, marks: MARKS };
    for (const tab of [a, b, testGhosts(mem)]) expect(tab.slot('coast', 'dry')?.best).toEqual(want);
  });
});
