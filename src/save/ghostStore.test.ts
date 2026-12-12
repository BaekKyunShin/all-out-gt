import { describe, expect, it } from 'vitest';
import { GHOST_KEY, GhostStore, mergeSlots, type CarBest, type ChallengeSlot, type GhostEntry } from './ghostStore';
import type { StorageChange, StorageEventSource, StorageLike } from './store';

class MemStorage implements StorageLike {
  map = new Map<string, string>();
  failWrites = false;
  writes = 0;
  getItem(k: string): string | null {
    return this.map.get(k) ?? null;
  }
  setItem(k: string, v: string): void {
    if (this.failWrites) throw new Error('QuotaExceededError');
    this.writes++;
    this.map.set(k, v);
  }
  removeItem(k: string): void {
    this.map.delete(k);
  }
}

/** 다른 탭의 storage 이벤트를 흉내 낸다(브라우저에서는 window). */
class FakeWindow implements StorageEventSource {
  private readonly fns = new Set<(e: StorageChange) => void>();
  addEventListener(_type: 'storage', fn: (e: StorageChange) => void): void {
    this.fns.add(fn);
  }
  removeEventListener(_type: 'storage', fn: (e: StorageChange) => void): void {
    this.fns.delete(fn);
  }
  fire(key: string | null): void {
    for (const fn of this.fns) fn({ key });
  }
}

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
  motion: 'AAAA',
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
    new GhostStore(mem).submit(entry(90000));
    expect(JSON.parse(mem.getItem(GHOST_KEY)!).slots['coast:dry'].best).not.toHaveProperty('startS');
    const legacy = new MemStorage();
    legacy.setItem(GHOST_KEY, JSON.stringify({ version: 1, slots: { 'coast:dry': { best: { ...entry(91000), startS: 374, lateral: -3 }, carBest: {} } } }));
    const store = new GhostStore(legacy);
    expect(store.dropped).toBe(false);
    expect(store.slot('coast', 'dry')?.best?.lapMs).toBe(91000);
  });

  it('첫 기록은 새 최고이자 그 차의 최고, 저장소에 남는다', () => {
    const mem = new MemStorage();
    const store = new GhostStore(mem);
    expect(store.submit(entry(90000))).toEqual({ newBest: true, carBest: true, prevBestMs: undefined, prevCarBestMs: undefined });
    expect(new GhostStore(mem).slot('coast', 'dry')?.best?.lapMs).toBe(90000);
  });

  it('느리면 최고는 그대로, 다른 차라면 그 차의 최고만 남긴다', () => {
    const store = new GhostStore(new MemStorage());
    store.submit(entry(90000, 'mazda-rx7'));
    expect(store.submit(entry(91000, 'mazda-rx7'))).toEqual({ newBest: false, carBest: false, prevBestMs: 90000, prevCarBestMs: 90000 });
    expect(store.submit(entry(95000, 'audi-r8-v10'))).toEqual({ newBest: false, carBest: true, prevBestMs: 90000, prevCarBestMs: undefined });
    const slot = store.slot('coast', 'dry')!;
    expect(slot.best?.lapMs).toBe(90000);
    expect(laps(slot)).toEqual({ 'mazda-rx7': 90000, 'audi-r8-v10': 95000 });
  });

  it('빠르면 최고 기록(반투명한 차)을 바꾼다', () => {
    const store = new GhostStore(new MemStorage());
    store.submit(entry(90000));
    expect(store.submit(entry(89000, 'audi-r8-v10')).newBest).toBe(true);
    expect(store.slot('coast', 'dry')?.best?.carId).toBe('audi-r8-v10');
  });

  it('JSON이 깨지면 백업 키로 옮기고 빈 상태로 시작, 비운 것을 알린다', () => {
    const mem = new MemStorage();
    mem.setItem(GHOST_KEY, '{not json');
    const store = new GhostStore(mem);
    expect(store.slot('coast', 'dry')).toBeUndefined();
    expect(store.dropped).toBe(true);
    expect(mem.map.has(`${GHOST_KEY}:backup`)).toBe(true);
    // 정리된 상태를 바로 저장해 다시 열어도 또 백업하지 않는다.
    expect(new GhostStore(mem).dropped).toBe(false);
  });

  it('takeDropped: 비운 일이 있었는지 한 번만 알려 주고 내린다(읽기와 내리기를 한 번에 — 화면이 그리며 값을 바꾸지 않게)', () => {
    const mem = new MemStorage();
    mem.setItem(GHOST_KEY, '{not json');
    const store = new GhostStore(mem);
    expect(store.takeDropped()).toBe(true);
    expect(store.dropped).toBe(false);
    expect(store.takeDropped()).toBe(false);
    expect(new GhostStore(new MemStorage()).takeDropped()).toBe(false);
  });

  it('칸 하나가 깨지면 그 칸만 버린다', () => {
    const mem = new MemStorage();
    mem.setItem(GHOST_KEY, JSON.stringify({ version: 1, slots: { 'coast:dry': { best: entry(90000), carBest: { 'mazda-rx7': 90000 } }, 'city:wet': { best: { lapMs: 'x' }, carBest: {} } } }));
    const store = new GhostStore(mem);
    expect(store.slot('coast', 'dry')?.best?.lapMs).toBe(90000);
    expect(store.slot('city', 'wet')).toBeUndefined();
    expect(store.dropped).toBe(true);
  });

  it('칸 이름과 기록의 트랙·노면이 다르면 그 칸을 버린다', () => {
    const mem = new MemStorage();
    mem.setItem(GHOST_KEY, JSON.stringify({ version: 1, slots: { 'city:dry': { best: entry(90000), carBest: { 'mazda-rx7': 90000 } }, 'coast:wet': { best: entry(91000), carBest: {} } } }));
    const store = new GhostStore(mem);
    expect(store.slot('city', 'dry')).toBeUndefined();
    expect(store.slot('coast', 'wet')).toBeUndefined();
    expect(store.dropped).toBe(true);
  });

  it('차별 최고 시각이 최고 기록보다 느리거나 없으면 최고 기록에 맞춘다', () => {
    const mem = new MemStorage();
    mem.setItem(GHOST_KEY, JSON.stringify({ version: 1, slots: { 'coast:dry': { best: entry(90000, 'mazda-rx7'), carBest: { 'mazda-rx7': 95000, 'audi-r8-v10': 93000 } }, 'city:dry': { best: { ...entry(80000, 'audi-r8-v10'), trackId: 'city' }, carBest: {} } } }));
    const store = new GhostStore(mem);
    expect(laps(store.slot('coast', 'dry'))).toEqual({ 'mazda-rx7': 90000, 'audi-r8-v10': 93000 });
    expect(laps(store.slot('city', 'dry'))).toEqual({ 'audi-r8-v10': 80000 });
    expect(store.dropped).toBe(false);
  });

  it('잘못된 기록(시각 NaN 등)은 받지 않고 칸도 그대로 둔다', () => {
    const mem = new MemStorage();
    const store = new GhostStore(mem);
    store.submit(entry(90000));
    expect(() => store.submit(entry(Number.NaN))).toThrow();
    expect(() => store.submit({ ...entry(85000), surface: 'mud' as never })).toThrow();
    expect(store.slot('coast', 'dry')?.best?.lapMs).toBe(90000);
    expect(new GhostStore(mem).slot('coast', 'dry')?.best?.lapMs).toBe(90000);
  });

  it('쓰기에 실패하면 메모리에 두고 persistent = false', () => {
    const mem = new MemStorage();
    mem.failWrites = true;
    const store = new GhostStore(mem);
    store.submit(entry(90000));
    expect(store.persistent).toBe(false);
    expect(store.slot('coast', 'dry')?.best?.lapMs).toBe(90000);
  });

  it('discardBest: 풀 수 없는 최고 기록만 버리고(원문은 백업) 차별 최고 시각은 남긴다', () => {
    const mem = new MemStorage();
    const store = new GhostStore(mem);
    store.submit(entry(90000, 'mazda-rx7'));
    store.submit(entry(93000, 'audi-r8-v10'));
    store.discardBest('coast', 'dry');
    expect(store.slot('coast', 'dry')).toEqual({ cars: { 'mazda-rx7': car(90000), 'audi-r8-v10': car(93000) } });
    expect(store.dropped).toBe(true);
    expect(JSON.parse(mem.getItem(`${GHOST_KEY}:backup`)!).slots['coast:dry'].best.lapMs).toBe(90000);
    const again = new GhostStore(mem);
    expect(again.slot('coast', 'dry')).toEqual({ cars: { 'mazda-rx7': car(90000), 'audi-r8-v10': car(93000) } });
    expect(again.dropped).toBe(false);
  });

  it('discardBest: 버릴 기록이 없으면 아무것도 하지 않는다', () => {
    const mem = new MemStorage();
    const store = new GhostStore(mem);
    store.discardBest('coast', 'dry');
    expect(store.dropped).toBe(false);
    expect(mem.getItem(`${GHOST_KEY}:backup`)).toBeNull();
  });

  it('저장소가 없으면 처음부터 persistent = false', () => {
    expect(new GhostStore(null).persistent).toBe(false);
  });
});

describe('GhostStore — 차별 최고의 조작 기록(R-5)', () => {
  it('옛 꼴(version 1): 숫자뿐인 차별 최고는 올릴 수 없는 항목으로, 최고 기록을 낸 차는 그 기록의 조작으로 채운다', () => {
    const mem = new MemStorage();
    const best = entry(90000, 'mazda-rx7', { inputs: 'RX7', sim: 2, assists: 1 });
    mem.setItem(GHOST_KEY, JSON.stringify({ version: 1, slots: { 'coast:dry': { best, carBest: { 'mazda-rx7': 90000, 'audi-r8-v10': 93000 } } } }));
    const store = new GhostStore(mem);
    expect(store.dropped).toBe(false);
    expect(store.slot('coast', 'dry')?.cars).toEqual({
      'mazda-rx7': { lapMs: 90000, sim: 2, assists: 1, inputs: 'RX7', upload: 'pending' },
      'audi-r8-v10': expect.objectContaining({ lapMs: 93000, inputs: '', upload: 'pending' }),
    });
    expect(store.pending(2).map((p) => p.carId)).toEqual(['mazda-rx7']);
    // 다음에 쓸 때는 새 꼴(version 2) 하나로 — 옛 표(carBest)는 남기지 않는다.
    store.submit(entry(95000, 'bmw-m4', { sim: 2 }));
    const written = JSON.parse(mem.getItem(GHOST_KEY)!);
    expect(written.version).toBe(2);
    expect(written.slots['coast:dry']).not.toHaveProperty('carBest');
    expect(new GhostStore(mem).slot('coast', 'dry')?.cars['audi-r8-v10']).toEqual(store.slot('coast', 'dry')?.cars['audi-r8-v10']);
  });

  it('옛 꼴: 최고 기록을 낸 차의 숫자가 그 기록보다 빠르면(버린 기록 뒤의 판) 그 숫자가 차의 최고로 남고 올릴 수 없다', () => {
    const mem = new MemStorage();
    mem.setItem(GHOST_KEY, JSON.stringify({ version: 1, slots: { 'coast:dry': { best: entry(95000), carBest: { 'mazda-rx7': 90000 } } } }));
    const store = new GhostStore(mem);
    expect(store.slot('coast', 'dry')?.cars['mazda-rx7']).toEqual(expect.objectContaining({ lapMs: 90000, inputs: '' }));
    expect(store.pending(1)).toEqual([]);
  });

  it('새 꼴 왕복: 조작 기록·물리 버전·보조·올림 상태를 그대로 읽는다', () => {
    const mem = new MemStorage();
    const store = new GhostStore(mem);
    store.submit(entry(90000, 'mazda-rx7', { inputs: 'RX7' }));
    store.submit(entry(93000, 'audi-r8-v10', { inputs: 'R8', sim: 2, assists: 2 }));
    store.markUpload('coast', 'dry', 'mazda-rx7', 90000, 'done');
    const again = new GhostStore(mem);
    expect(again.dropped).toBe(false);
    expect(again.slot('coast', 'dry')).toEqual(store.slot('coast', 'dry'));
    expect(again.slot('coast', 'dry')?.cars).toEqual({
      'mazda-rx7': { lapMs: 90000, sim: 1, assists: 0, inputs: 'RX7', upload: 'done' },
      'audi-r8-v10': { lapMs: 93000, sim: 2, assists: 2, inputs: 'R8', upload: 'pending' },
    });
  });

  it('깨진 차 항목은 그 차만 버리고(원문은 백업, 한 번 알린다) 칸의 최고 기록과 다른 차는 남긴다', () => {
    const mem = new MemStorage();
    const raw = JSON.stringify({
      version: 2,
      slots: {
        'coast:dry': {
          best: entry(90000),
          cars: { 'mazda-rx7': car(90000), 'audi-r8-v10': { lapMs: 'x' }, 'bmw-m4': car(95000, { upload: 'maybe' as never }), 'ford-gt': car(97000, { assists: 7 as never }) },
        },
      },
    });
    mem.setItem(GHOST_KEY, raw);
    const store = new GhostStore(mem);
    expect(store.slot('coast', 'dry')?.best?.lapMs).toBe(90000);
    expect(Object.keys(store.slot('coast', 'dry')!.cars)).toEqual(['mazda-rx7']);
    expect(store.dropped).toBe(true);
    expect(mem.getItem(`${GHOST_KEY}:backup`)).toBe(raw);
    expect(new GhostStore(mem).dropped).toBe(false);
  });

  it('칸 이름이 「트랙:노면」 꼴이 아니면 그 칸을 버린다(올릴 때 노면을 알 수 없다)', () => {
    const mem = new MemStorage();
    mem.setItem(GHOST_KEY, JSON.stringify({ version: 2, slots: { 'coast:mud': { cars: { 'mazda-rx7': car(90000) } }, coast: { cars: {} }, 'coast:dry': { cars: { 'mazda-rx7': car(91000) } } } }));
    const store = new GhostStore(mem);
    expect(store.dropped).toBe(true);
    expect(store.pending(1).map((p) => `${p.trackId}:${p.surface}`)).toEqual(['coast:dry']);
  });

  it('submit: 차별 최고를 바꾸면 그 판의 조작·물리 버전·보조를 담고 올릴 차례로 둔다(신기록이 아닌 차별 최고도)', () => {
    const store = new GhostStore(new MemStorage());
    store.submit(entry(90000, 'mazda-rx7', { inputs: 'RX7', sim: 2 }));
    store.submit(entry(95000, 'audi-r8-v10', { inputs: 'R8', sim: 2, assists: 1 }));
    expect(store.slot('coast', 'dry')?.cars).toEqual({
      'mazda-rx7': { lapMs: 90000, sim: 2, assists: 0, inputs: 'RX7', upload: 'pending' },
      'audi-r8-v10': { lapMs: 95000, sim: 2, assists: 1, inputs: 'R8', upload: 'pending' },
    });
  });

  it('submit: 느린 판은 그 차의 항목을 바꾸지 않고(올림 상태도), 빠른 판은 새 조작으로 다시 올릴 차례가 된다', () => {
    const store = new GhostStore(new MemStorage());
    store.submit(entry(90000, 'mazda-rx7', { inputs: 'FIRST' }));
    store.markUpload('coast', 'dry', 'mazda-rx7', 90000, 'done');
    store.submit(entry(91000, 'mazda-rx7', { inputs: 'SLOW' }));
    expect(store.slot('coast', 'dry')?.cars['mazda-rx7']).toEqual(car(90000, { inputs: 'FIRST', upload: 'done' }));
    store.submit(entry(89000, 'mazda-rx7', { inputs: 'FAST' }));
    expect(store.slot('coast', 'dry')?.cars['mazda-rx7']).toEqual(car(89000, { inputs: 'FAST', upload: 'pending' }));
  });
});

describe('GhostStore — 올릴 것(pending)과 올림 표시(markUpload)', () => {
  it('pending: 자동 주행(조작 없음)·다른 물리 버전·올렸거나 거절된 기록은 빼고, 칸 이름·차 id 순으로', () => {
    const store = new GhostStore(new MemStorage());
    store.submit(entry(90000, 'mazda-rx7', { sim: 2, inputs: 'RX7' }));
    store.submit(entry(91000, 'audi-r8-v10', { sim: 2, inputs: '' })); // 자동 주행 판
    store.submit(entry(92000, 'bmw-m4', { sim: 1, inputs: 'M4' })); // 다른 물리 버전
    store.submit(entry(93000, 'alfa-giulia', { sim: 2, inputs: 'ALFA' }));
    store.submit(entry(80000, 'ford-gt', { sim: 2, inputs: 'GT', trackId: 'city', surface: 'wet' }));
    store.submit(entry(81000, 'ford-gt', { sim: 2, inputs: 'DONE', surface: 'snow' }));
    store.markUpload('coast', 'snow', 'ford-gt', 81000, 'done');
    store.submit(entry(82000, 'ford-gt', { sim: 2, inputs: 'BAD', surface: 'wet' }));
    store.markUpload('coast', 'wet', 'ford-gt', 82000, 'rejected');
    expect(store.pending(2)).toEqual([
      { trackId: 'city', surface: 'wet', carId: 'ford-gt', best: car(80000, { sim: 2, inputs: 'GT' }) },
      { trackId: 'coast', surface: 'dry', carId: 'alfa-giulia', best: car(93000, { sim: 2, inputs: 'ALFA' }) },
      { trackId: 'coast', surface: 'dry', carId: 'mazda-rx7', best: car(90000, { sim: 2, inputs: 'RX7' }) },
    ]);
    expect(store.pending(1).map((p) => p.carId)).toEqual(['bmw-m4']);
  });

  it('pending이 돌려준 것을 고쳐도 저장소는 그대로다', () => {
    const store = new GhostStore(new MemStorage());
    store.submit(entry(90000));
    store.pending(1)[0]!.best.upload = 'done';
    expect(store.pending(1)).toHaveLength(1);
  });

  it('markUpload: 그 차의 최고 시각이 그대로일 때만 바꾸고 저장소에도 남긴다', () => {
    const mem = new MemStorage();
    const store = new GhostStore(mem);
    store.submit(entry(90000));
    store.markUpload('coast', 'dry', 'mazda-rx7', 90000, 'done');
    expect(store.slot('coast', 'dry')?.cars['mazda-rx7']?.upload).toBe('done');
    expect(store.pending(1)).toEqual([]);
    expect(new GhostStore(mem).slot('coast', 'dry')?.cars['mazda-rx7']?.upload).toBe('done');
  });

  it('markUpload: 올리는 사이 더 빠른 판이 들어왔으면 그대로 둔다(새 판은 올릴 차례로 남는다)', () => {
    const store = new GhostStore(new MemStorage());
    store.submit(entry(90000, 'mazda-rx7', { inputs: 'OLD' }));
    const [sending] = store.pending(1);
    store.submit(entry(89000, 'mazda-rx7', { inputs: 'NEW' }));
    store.markUpload('coast', 'dry', 'mazda-rx7', sending!.best.lapMs, 'done');
    expect(store.pending(1)).toEqual([{ trackId: 'coast', surface: 'dry', carId: 'mazda-rx7', best: car(89000, { inputs: 'NEW' }) }]);
  });

  it('markUpload: 다른 탭이 그 사이 더 빠른 판을 냈어도 그대로 둔다(저장소 최신과 견준다)', () => {
    const mem = new MemStorage();
    const a = new GhostStore(mem);
    const b = new GhostStore(mem);
    a.submit(entry(90000, 'mazda-rx7', { inputs: 'OLD' }));
    b.submit(entry(89000, 'mazda-rx7', { inputs: 'NEW' }));
    a.markUpload('coast', 'dry', 'mazda-rx7', 90000, 'done');
    expect(a.slot('coast', 'dry')?.cars['mazda-rx7']).toEqual(car(89000, { inputs: 'NEW' }));
    expect(new GhostStore(mem).pending(1).map((p) => p.best.inputs)).toEqual(['NEW']);
  });

  it('markUpload: 거절된 기록은 다시 올리지 않고, 앞선 상태로 되돌리지 않는다(올림 > 거절 > 올릴 차례)', () => {
    const store = new GhostStore(new MemStorage());
    store.submit(entry(90000));
    store.markUpload('coast', 'dry', 'mazda-rx7', 90000, 'rejected');
    expect(store.pending(1)).toEqual([]);
    store.markUpload('coast', 'dry', 'mazda-rx7', 90000, 'done');
    expect(store.slot('coast', 'dry')?.cars['mazda-rx7']?.upload).toBe('done');
    store.markUpload('coast', 'dry', 'mazda-rx7', 90000, 'rejected');
    expect(store.slot('coast', 'dry')?.cars['mazda-rx7']?.upload).toBe('done');
  });

  it('markUpload: 없는 칸·차면 아무것도 하지 않는다', () => {
    const mem = new MemStorage();
    const store = new GhostStore(mem);
    expect(() => store.markUpload('coast', 'dry', 'mazda-rx7', 90000, 'done')).not.toThrow();
    store.submit(entry(90000));
    const writes = mem.writes;
    store.markUpload('coast', 'dry', 'audi-r8-v10', 90000, 'done');
    expect(store.slot('coast', 'dry')?.cars).toEqual({ 'mazda-rx7': car(90000) });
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
      [car(90000, { inputs: '', sim: 0 }), car(90000, { inputs: 'X' }), car(90000, { inputs: 'X' })],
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
    const filled = mergeSlots(one({ best, cars: {} }), one({ cars: { 'mazda-rx7': car(90000, { inputs: '', sim: 0 }) } }));
    expect(filled['coast:dry']?.cars['mazda-rx7']).toEqual(car(90000, { inputs: 'RUN', sim: 2 }));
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

describe('GhostStore — 여러 탭(R-8)', () => {
  it('두 탭이 같은 저장소를 번갈아 쓰면 둘 다 남는다', () => {
    const mem = new MemStorage();
    const a = new GhostStore(mem);
    const b = new GhostStore(mem);
    a.submit(entry(90000, 'mazda-rx7'));
    expect(b.submit(entry(95000, 'audi-r8-v10'))).toEqual({ newBest: false, carBest: true, prevBestMs: 90000, prevCarBestMs: undefined });
    a.submit(entry(80000, 'ford-gt', { trackId: 'city' }));
    const fresh = new GhostStore(mem);
    expect(laps(fresh.slot('coast', 'dry'))).toEqual({ 'mazda-rx7': 90000, 'audi-r8-v10': 95000 });
    expect(fresh.slot('coast', 'dry')?.best?.carId).toBe('mazda-rx7');
    expect(fresh.slot('city', 'dry')?.best?.lapMs).toBe(80000);
  });

  it('다른 탭이 더 빠른 기록을 이미 냈으면 이 탭의 판은 신기록이 아니다', () => {
    const mem = new MemStorage();
    const a = new GhostStore(mem);
    const b = new GhostStore(mem);
    b.submit(entry(89000, 'mazda-rx7', { inputs: 'B' }));
    expect(a.submit(entry(90000, 'mazda-rx7', { inputs: 'A' }))).toEqual({ newBest: false, carBest: false, prevBestMs: 89000, prevCarBestMs: 89000 });
    expect(a.slot('coast', 'dry')?.best?.inputs).toBe('B');
    expect(new GhostStore(mem).slot('coast', 'dry')?.cars['mazda-rx7']?.inputs).toBe('B');
  });

  it('storage 이벤트(이 키·통째로 비움)를 받으면 다시 읽어 합친다 — 다른 키·해지 뒤는 무시하고, 받아서 쓰지는 않는다', () => {
    const mem = new MemStorage();
    const win = new FakeWindow();
    const a = new GhostStore(mem);
    const b = new GhostStore(mem);
    const stop = a.listen(win);
    b.submit(entry(90000));
    win.fire('apex-overdrive:save');
    expect(a.slot('coast', 'dry')).toBeUndefined();
    const writes = mem.writes;
    win.fire(GHOST_KEY);
    expect(a.slot('coast', 'dry')?.best?.lapMs).toBe(90000);
    expect(mem.writes).toBe(writes); // 받은 탭이 다시 쓰면 탭끼리 이벤트가 끝없이 오간다.
    b.submit(entry(85000));
    win.fire(null);
    expect(a.slot('coast', 'dry')?.best?.lapMs).toBe(85000);
    stop();
    b.submit(entry(80000));
    win.fire(GHOST_KEY);
    expect(a.slot('coast', 'dry')?.best?.lapMs).toBe(85000);
  });

  it('discardBest: 버린 기록이 저장소의 옛 원문과 합쳐져 되살아나지 않는다', () => {
    const mem = new MemStorage();
    const store = new GhostStore(mem);
    store.submit(entry(90000, 'mazda-rx7'));
    store.discardBest('coast', 'dry');
    store.submit(entry(95000, 'audi-r8-v10'));
    expect(store.slot('coast', 'dry')?.best?.carId).toBe('audi-r8-v10');
    expect(new GhostStore(mem).slot('coast', 'dry')?.best?.carId).toBe('audi-r8-v10');
    expect(laps(store.slot('coast', 'dry'))).toEqual({ 'mazda-rx7': 90000, 'audi-r8-v10': 95000 });
  });

  it('discardBest: 그 사이 다른 탭이 낸 더 빠른 기록은 버리지 않는다', () => {
    const mem = new MemStorage();
    new GhostStore(mem).submit(entry(90000, 'mazda-rx7'));
    const a = new GhostStore(mem);
    const b = new GhostStore(mem);
    b.submit(entry(85000, 'audi-r8-v10'));
    a.discardBest('coast', 'dry'); // a가 들고 있는 90000(풀 수 없다고 본 기록)을 버리려 한다
    expect(a.slot('coast', 'dry')?.best?.lapMs).toBe(85000);
    expect(new GhostStore(mem).slot('coast', 'dry')?.best?.lapMs).toBe(85000);
  });

  it('합치려고 읽은 원문이 깨졌으면 읽히는 칸만 합치고, 처음 읽을 때의 백업은 덮어쓰지 않는다', () => {
    const mem = new MemStorage();
    mem.setItem(GHOST_KEY, '{first broken');
    const store = new GhostStore(mem);
    expect(store.takeDropped()).toBe(true);
    // 다른 탭이 이상한 값을 썼다.
    mem.setItem(GHOST_KEY, '{second broken');
    store.submit(entry(90000));
    expect(new GhostStore(mem).slot('coast', 'dry')?.best?.lapMs).toBe(90000);
    mem.setItem(GHOST_KEY, JSON.stringify({ version: 2, slots: { 'city:dry': { best: { lapMs: 'x' }, cars: {} }, 'city:wet': { cars: { 'ford-gt': car(80000) } } } }));
    store.submit(entry(95000, 'audi-r8-v10'));
    const fresh = new GhostStore(mem);
    expect(fresh.slot('city', 'wet')?.cars['ford-gt']?.lapMs).toBe(80000);
    expect(laps(fresh.slot('coast', 'dry'))).toEqual({ 'mazda-rx7': 90000, 'audi-r8-v10': 95000 });
    expect(mem.getItem(`${GHOST_KEY}:backup`)).toBe('{first broken');
    expect(store.dropped).toBe(false);
  });

  it('쓰기에 실패한 뒤(persistent 거짓)에는 합치지도 않는다', () => {
    const mem = new MemStorage();
    const win = new FakeWindow();
    const store = new GhostStore(mem);
    store.listen(win);
    mem.failWrites = true;
    store.submit(entry(90000));
    expect(store.persistent).toBe(false);
    mem.map.set(GHOST_KEY, JSON.stringify({ version: 2, slots: { 'city:wet': { cars: { 'ford-gt': car(80000) } } } }));
    store.submit(entry(95000, 'audi-r8-v10'));
    win.fire(GHOST_KEY);
    expect(store.slot('city', 'wet')).toBeUndefined();
  });
});
