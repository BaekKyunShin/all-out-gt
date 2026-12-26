import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MAX_RACE_LAP_MS } from '../online/raceResult';
import type { RaceResult, RaceTrackRow } from '../online/types';
import { accountKey } from './accountKeys';
import { DeferredWriter } from './deferredWriter';
import { RaceStore } from './raceStore';
import { FakeWindow, MemStorage } from './storageTestKit';
import type { StorageLike } from './store';

/** 계정별 레이스 사본(계획 Task 2.3): 보이는 값 = 서버 줄 ⊕ 이 PC의 판. */

const KEY = accountKey(7, 'race');

/** 이 키에 저장된 사본(JSON). */
const stored = (mem: MemStorage): Record<string, unknown> => JSON.parse(mem.map.get(KEY)!) as Record<string, unknown>;

/** 판 번호 n(소문자 UUID). */
const uuid = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const race = (n: number, over: Partial<RaceResult> = {}): RaceResult => ({
  id: uuid(n),
  trackId: 'coast',
  carId: 'mazda-rx7',
  timeOfDay: 'day',
  weather: 'clear',
  bestLapMs: 90_000,
  won: false,
  distanceKm: 10,
  ...over,
});

/** 시험 날의 10시 mm분. */
const at = (minute: number): Date => new Date(Date.UTC(2026, 11, 14, 10, minute));
const iso = (minute: number): string => at(minute).toISOString();
/** 시계를 그 분으로. */
const clock = (minute: number): void => {
  vi.setSystemTime(at(minute));
};

/** 저장소·쓰개·사본 한 벌. state.holding이 참이면(주행 중) 쓰기를 미룬다. */
function setup(mem = new MemStorage()) {
  const state = { holding: false };
  const writer = new DeferredWriter(() => state.holding);
  return { mem, state, writer, store: new RaceStore(mem, KEY, writer) };
}

const ids = (list: RaceResult[]): string[] => list.map((r) => r.id);
const row = (trackId: string, over: Partial<RaceTrackRow> = {}): RaceTrackRow => ({ trackId, races: 0, wins: 0, distanceKm: 0, ...over });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  clock(0);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('RaceStore — 이 PC의 판', () => {
  it('빈 사본: 최고 없음 · 트랙 줄 없음 · 통산 0', () => {
    const { store } = setup();
    expect(store.best('coast')).toBeUndefined();
    expect(store.tracks()).toEqual([]);
    expect(store.stats()).toEqual({ races: 0, wins: 0, distanceKm: 0 });
    expect(store.unsent()).toEqual([]);
  });

  it('판을 더하면 그 트랙 최고·트랙 줄·통산에 바로 보인다(최고의 날짜 = 결승 시각)', () => {
    const { store } = setup();
    store.add(race(1, { bestLapMs: 91_000, won: true, distanceKm: 12.5 }));
    clock(5);
    store.add(race(2, { bestLapMs: 89_500, carId: 'porsche-911-gt3-rs', timeOfDay: 'night', weather: 'rain' }));
    clock(9);
    store.add(race(3, { trackId: 'city', bestLapMs: null, distanceKm: 3 }));
    const coastBest = { lapMs: 89_500, carId: 'porsche-911-gt3-rs', timeOfDay: 'night', weather: 'rain', date: iso(5) };
    expect(store.best('coast')).toEqual(coastBest);
    expect(store.best('city')).toBeUndefined();
    expect(store.tracks()).toEqual([
      { trackId: 'coast', best: coastBest, races: 2, wins: 1, distanceKm: 22.5 },
      { trackId: 'city', races: 1, wins: 0, distanceKm: 3 },
    ]);
    expect(store.stats()).toEqual({ races: 3, wins: 1, distanceKm: 25.5 });
  });

  it('같은 랩이면 먼저 낸 판이 최고로 남는다', () => {
    const { store } = setup();
    store.add(race(1, { bestLapMs: 90_000 }));
    clock(5);
    store.add(race(2, { bestLapMs: 90_000, carId: 'audi-r8-v10' }));
    expect(store.best('coast')).toMatchObject({ carId: 'mazda-rx7', date: iso(0) });
  });

  it('10분 넘는 랩은 랩만 비우고 판은 센다(서버 검사를 통과하게) — 딱 10분은 그대로', () => {
    const { store } = setup();
    store.add(race(1, { bestLapMs: MAX_RACE_LAP_MS + 1, won: true, distanceKm: 5 }));
    expect(store.best('coast')).toBeUndefined();
    expect(store.stats()).toEqual({ races: 1, wins: 1, distanceKm: 5 });
    expect(store.unsent()[0]!.bestLapMs).toBeNull();
    store.add(race(2, { bestLapMs: MAX_RACE_LAP_MS }));
    expect(store.best('coast')?.lapMs).toBe(MAX_RACE_LAP_MS);
  });

  it('검사를 통과하지 못한 판은 남기지 않고 console.warn — 무한대 랩도(완주 못 함으로 세지 않는다)', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { mem, store } = setup();
    store.add(race(1, { trackId: 'nowhere' }));
    store.add(race(2, { distanceKm: Number.NaN }));
    store.add({ ...race(3), id: 'NOT-A-UUID' });
    store.add(race(4, { bestLapMs: Number.NaN }));
    store.add(race(5, { bestLapMs: Number.POSITIVE_INFINITY }));
    expect(store.stats().races).toBe(0);
    expect(store.unsent()).toEqual([]);
    expect(warn).toHaveBeenCalledTimes(5);
    expect(mem.writes).toBe(0);
  });

  it('unsent는 보내지 않은 판만 옛것부터 — markSent하면 빠지지만 통산에는 남는다', () => {
    const { store } = setup();
    for (let n = 1; n <= 3; n++) {
      clock(n);
      store.add(race(n));
    }
    expect(ids(store.unsent())).toEqual([uuid(1), uuid(2), uuid(3)]);
    store.markSent(uuid(2));
    expect(ids(store.unsent())).toEqual([uuid(1), uuid(3)]);
    expect(store.stats().races).toBe(3);
  });

  it('discard: 서버가 끝내 받지 않는 판은 지운다 — 보낼 차례·통산에서 빠진다', () => {
    const { store } = setup();
    store.add(race(1, { won: true }));
    store.add(race(2));
    store.discard(uuid(1));
    expect(ids(store.unsent())).toEqual([uuid(2)]);
    expect(store.stats()).toEqual({ races: 1, wins: 0, distanceKm: 10 });
  });

  it('이 PC의 판은 50개까지 — 넘으면 보낸 판부터 옛것 순으로, 보낸 판이 없으면 가장 옛 판부터 버린다', () => {
    const { store } = setup();
    for (let n = 1; n <= 50; n++) {
      clock(n);
      store.add(race(n));
    }
    store.markSent(uuid(20));
    store.markSent(uuid(10));
    clock(51);
    store.add(race(51));
    expect(store.stats().races).toBe(50);
    expect(ids(store.unsent())).not.toContain(uuid(10));
    expect(ids(store.unsent())).toContain(uuid(1));
    clock(52);
    store.add(race(52));
    clock(53);
    store.add(race(53));
    expect(store.stats().races).toBe(50);
    const left = ids(store.unsent());
    expect(left).toHaveLength(50);
    expect(left[0]).toBe(uuid(2));
    expect(left.at(-1)).toBe(uuid(53));
  });
});

describe('RaceStore — 저장', () => {
  it('다시 열면(같은 저장소로 새로 만들면) 같은 값', () => {
    const { mem, store } = setup();
    store.add(race(1, { won: true }));
    clock(1);
    store.add(race(2, { trackId: 'city' }));
    store.markSent(uuid(1));
    const again = setup(mem).store;
    expect(again.tracks()).toEqual(store.tracks());
    expect(ids(again.unsent())).toEqual([uuid(2)]);
  });

  it('쓰기는 쓰개로: 주행 중에는 저장소에 한 번도 쓰지 않고, 풀리면 한 번에', () => {
    const { mem, state, writer, store } = setup();
    state.holding = true;
    store.add(race(1));
    store.add(race(2));
    store.markSent(uuid(1));
    store.discard(uuid(2));
    expect(mem.writes).toBe(0);
    expect(mem.map.has(KEY)).toBe(false);
    state.holding = false;
    writer.flush();
    expect(mem.writes).toBe(1);
    expect(setup(mem).store.stats().races).toBe(1);
  });

  it('바뀌지 않으면 쓰지 않는다(이미 보낸 판 markSent · 없는 판 discard · 이미 정리된 판 add)', () => {
    const { mem, store } = setup();
    store.add(race(1));
    store.markSent(uuid(1));
    store.applyServer([row('coast', { races: 1, distanceKm: 10 })], store.beginFetch());
    store.add(race(2));
    store.markSent(uuid(2));
    const writes = mem.writes;
    store.markSent(uuid(2));
    store.markSent(uuid(9));
    store.discard(uuid(9));
    store.add(race(1));
    expect(mem.writes).toBe(writes);
    expect(store.stats().races).toBe(2);
  });

  it.each([
    ['JSON이 아님', '{not json'],
    ['배열', '[]'],
    ['null', 'null'],
    ['모르는 옛 버전', JSON.stringify({ version: 0, server: null, settled: [], local: [] })],
    ['칸 꼴이 틀림', JSON.stringify({ version: 3, server: 'x', settled: 'y', local: 'z' })],
  ])('깨진 원문(%s)은 빈 사본으로 읽고, 다음 쓰기에 덮는다', (_name, raw) => {
    const mem = new MemStorage();
    mem.map.set(KEY, raw);
    const { store } = setup(mem);
    expect(store.persistent).toBe(true);
    expect(store.tracks()).toEqual([]);
    store.add(race(1));
    expect(stored(mem)).toMatchObject({ version: 3 });
    expect(setup(mem).store.stats().races).toBe(1);
  });

  it('드리프트를 바꾸기 전 꼴(version 1)은 못 보낸 판까지 버리고 빈 사본으로 시작한다(기록을 새로 시작 — 사용자 결정 2026-12-24)', () => {
    const mem = new MemStorage();
    const old = { version: 1, server: { rows: [row('coast', { races: 5 })], at: iso(10) }, settled: [], local: [{ result: race(1), date: iso(1), sent: false }] };
    mem.map.set(KEY, JSON.stringify(old));
    const { store } = setup(mem);
    expect(store.persistent).toBe(true);
    expect([store.fetched, store.tracks(), store.unsent()]).toEqual([false, [], []]);
    store.add(race(2));
    expect(stored(mem)).toMatchObject({ version: 3 });
    expect(ids(setup(mem).store.unsent())).toEqual([uuid(2)]);
  });

  it('협곡이 없던 빌드의 사본(version 2)은 서버 답도 못 보낸 판도 그대로 이어받는다', () => {
    const mem = new MemStorage();
    const old = { version: 2, server: { rows: [row('coast', { races: 5 })], at: iso(10) }, settled: [], local: [{ result: race(1), date: iso(1), sent: false }] };
    mem.map.set(KEY, JSON.stringify(old));
    const { store } = setup(mem);
    expect([store.persistent, store.fetched, ids(store.unsent())]).toEqual([true, true, [uuid(1)]]);
    store.add(race(2));
    expect(stored(mem)).toMatchObject({ version: 3 });
    expect(ids(setup(mem).store.unsent()).sort()).toEqual([uuid(1), uuid(2)]);
  });

  it('깨진 판만 버리고 나머지는 읽는다', () => {
    const mem = new MemStorage();
    setup(mem).store.add(race(1));
    const raw = stored(mem) as { local: unknown[] };
    raw.local.push({ result: { ...race(2), weather: 'hail' }, date: iso(1), sent: false }, { result: race(3), date: 5, sent: false }, 'junk');
    mem.map.set(KEY, JSON.stringify(raw));
    expect(ids(setup(mem).store.unsent())).toEqual([uuid(1)]);
  });

  it('날짜가 toISOString 꼴이 아닌 판·정리된 판 번호는 버린다(차례를 ISO 글자 순으로 세운다)', () => {
    const mem = new MemStorage();
    setup(mem).store.add(race(1));
    const raw = stored(mem) as { local: unknown[]; settled: unknown[] };
    raw.local.push({ result: race(2), date: '2026-12-14', sent: false });
    raw.settled.push({ id: uuid(8), date: 'yesterday' }, { id: uuid(9), date: iso(9) });
    mem.map.set(KEY, JSON.stringify(raw));
    const { store } = setup(mem);
    expect(ids(store.unsent())).toEqual([uuid(1)]);
    store.add(race(3));
    expect((stored(mem).settled as { id: string }[]).map((s) => s.id)).toEqual([uuid(9)]);
  });

  it('다음 판의 꼴(version 4)은 덮어쓰지 않는다 — 그 탭의 데이터를 지우지 않게 메모리에만', () => {
    const mem = new MemStorage();
    const future = JSON.stringify({ version: 4, whatever: true });
    mem.map.set(KEY, future);
    const { store } = setup(mem);
    expect(store.persistent).toBe(false);
    store.add(race(1));
    expect(store.stats().races).toBe(1);
    expect(mem.map.get(KEY)).toBe(future);
  });

  it('저장소가 없거나 읽을 수 없으면 메모리에만', () => {
    const none = new RaceStore(null, KEY, new DeferredWriter(() => false));
    expect(none.persistent).toBe(false);
    none.add(race(1));
    expect(none.stats().races).toBe(1);
    const mem = new MemStorage();
    mem.failReads = true;
    const blocked = setup(mem).store;
    expect(blocked.persistent).toBe(false);
    blocked.add(race(1));
    expect(blocked.stats().races).toBe(1);
    expect(mem.writes).toBe(0);
  });

  it('쓰다가 한도에 걸리면 던지지 않고 메모리에만 둔다', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { mem, state, writer, store } = setup();
    mem.failWrites = true;
    state.holding = true;
    store.add(race(1));
    expect(() => writer.flush()).not.toThrow();
    expect(store.persistent).toBe(false);
    expect(store.stats().races).toBe(1);
    expect(error).not.toHaveBeenCalled();
    mem.failWrites = false;
    store.add(race(2));
    expect(mem.writes).toBe(0);
  });

  it('한도에 걸리면 freeSpace가 비울 때마다 다시 쓴다 — 비운 것이 없다고 하면 메모리에만', () => {
    const mem = new MemStorage();
    mem.failWrites = true;
    const free = vi.fn(() => {
      if (free.mock.calls.length === 2) mem.failWrites = false;
      return true;
    });
    const store = new RaceStore(mem, KEY, new DeferredWriter(() => false), free);
    store.add(race(1));
    expect(free).toHaveBeenCalledTimes(2);
    expect(store.persistent).toBe(true);
    expect(ids(new RaceStore(mem, KEY, new DeferredWriter(() => false)).unsent())).toEqual([uuid(1)]);

    mem.failWrites = true;
    free.mockReturnValue(false);
    store.add(race(2));
    expect(free).toHaveBeenCalledTimes(3);
    expect(store.persistent).toBe(false);
  });

  it('닫으면 미룬 쓰기를 버리고, 그 뒤의 보냄 표시·서버 답·판도 저장소에 쓰지 않는다(지운 키를 다시 만들지 않는다) — 메모리에는 남는다', () => {
    const { mem, state, writer, store } = setup();
    state.holding = true;
    store.add(race(1));
    store.close();
    writer.flush();
    store.markSent(uuid(1));
    store.applyServer([row('coast', { races: 3 })], store.beginFetch());
    store.add(race(2));
    writer.flush();
    expect(mem.writes).toBe(0);
    expect(mem.map.has(KEY)).toBe(false);
    expect(store.persistent).toBe(false);
    expect(store.stats().races).toBe(4);
  });

  it('닫으면 미뤄 둔 다른 탭 합치기(`:pull` 자리)도 버린다 — 닫은 뒤에는 이 사본의 미룬 일이 하나도 돌지 않는다', () => {
    const { state, writer, store } = setup();
    const ran: string[] = [];
    const write = writer.write.bind(writer);
    vi.spyOn(writer, 'write').mockImplementation((key, job) =>
      write(key, () => {
        ran.push(key);
        job();
      }),
    );
    const win = new FakeWindow();
    store.listen(win);
    state.holding = true;
    store.add(race(1));
    win.fire(KEY);
    store.close();
    writer.flush();
    expect(ran).toEqual([]);
  });
});

/**
 * 같은 저장소를 쓰는 두 탭. 한 탭이 쓰면 다른 탭에만 storage 이벤트가 간다 — 브라우저처럼 나중에(settle에서) 차례로.
 */
function twoTabs() {
  const mem = new MemStorage();
  const queue: (() => void)[] = [];
  const tab = (own: FakeWindow, other: FakeWindow) => {
    const view: StorageLike = {
      getItem: (k) => mem.getItem(k),
      setItem: (k, v) => {
        mem.setItem(k, v);
        queue.push(() => other.fire(k));
      },
      removeItem: (k) => mem.removeItem(k),
    };
    const store = new RaceStore(view, KEY, new DeferredWriter(() => false));
    store.listen(own);
    return store;
  };
  const winA = new FakeWindow();
  const winB = new FakeWindow();
  return {
    mem,
    a: tab(winA, winB),
    b: tab(winB, winA),
    /** 오가는 이벤트가 멎을 때까지 보낸다. */
    settle: () => {
      for (let i = 0; queue.length > 0; i++) {
        if (i > 20) throw new Error('두 탭이 끝없이 서로 쓴다');
        queue.shift()!();
      }
    },
  };
}

describe('RaceStore — 서버 답', () => {
  const serverBest = { lapMs: 87_000, carId: 'bmw-m4-csl', timeOfDay: 'sunset', weather: 'fog', date: '2026-12-01T00:00:00.000Z' } as const;

  it('보이는 값 = 서버 줄 + 서버 답에 아직 없는 이 PC의 판(최고는 둘 중 빠른 쪽)', () => {
    const { mem, store } = setup();
    store.add(race(1, { bestLapMs: 86_000, won: true }));
    store.markSent(uuid(1));
    clock(2);
    store.add(race(2, { bestLapMs: 87_500 }));
    clock(3);
    store.add(race(3, { trackId: 'proving', bestLapMs: 110_000, won: true, distanceKm: 4 }));
    clock(4);
    const accepted = store.applyServer(
      [
        row('coast', { best: serverBest, races: 10, wins: 3, distanceKm: 100 }),
        row('proving', { best: { ...serverBest, lapMs: 120_000 }, races: 1, distanceKm: 2 }),
        row('city', { races: 2, wins: 1, distanceKm: 7 }),
      ],
      store.beginFetch(),
    );
    expect(accepted).toBe(true);
    expect(store.tracks()).toEqual([
      { trackId: 'coast', best: serverBest, races: 11, wins: 3, distanceKm: 110 },
      { trackId: 'proving', best: { lapMs: 110_000, carId: 'mazda-rx7', timeOfDay: 'day', weather: 'clear', date: iso(3) }, races: 2, wins: 1, distanceKm: 6 },
      { trackId: 'city', races: 2, wins: 1, distanceKm: 7 },
    ]);
    expect(store.best('coast')).toEqual(serverBest);
    expect(store.stats()).toEqual({ races: 15, wins: 5, distanceKm: 123 });
    expect(ids(store.unsent())).toEqual([uuid(2), uuid(3)]);
    expect(setup(mem).store.tracks()).toEqual(store.tracks());
  });

  it('fetched: 서버 답을 한 번이라도 받았나 — 이 PC의 판만 있거나 꼴이 틀린 답이면 아니다. 다시 열어도·다른 탭이 받은 답도(기록 화면의 「사본 없음」)', () => {
    const { mem, store } = setup();
    expect(store.fetched).toBe(false);
    store.add(race(1));
    expect(store.fetched).toBe(false);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    store.applyServer('꼴이 틀린 답', store.beginFetch());
    expect(store.fetched).toBe(false);
    store.applyServer([], store.beginFetch());
    expect(store.fetched).toBe(true);
    expect(setup(mem).store.fetched).toBe(true);
    const t = twoTabs();
    t.a.applyServer([], t.a.beginFetch());
    expect(t.b.fetched).toBe(false);
    t.settle();
    expect(t.b.fetched).toBe(true);
  });

  it('받는 사이 보낸 판은 남긴다 — 받기 시작할 때 이미 보낸 판만 지운다(서버 답에 이미 들었으면 다음 답까지 잠깐 두 번 센다)', () => {
    const { store } = setup();
    store.add(race(1));
    clock(1);
    store.add(race(2));
    store.markSent(uuid(1));
    const ticket = store.beginFetch();
    store.markSent(uuid(2));
    store.applyServer([row('coast', { races: 2, distanceKm: 20 })], ticket);
    expect(store.stats().races).toBe(3);
    expect(store.unsent()).toEqual([]);
    store.applyServer([row('coast', { races: 2, distanceKm: 20 })], store.beginFetch());
    expect(store.stats()).toEqual({ races: 2, wins: 0, distanceKm: 20 });
  });

  it('새 답이 옛 답을 바꾼다(더하지 않는다) — 같은 ms에 받거나 시계가 뒤로 가도', () => {
    const { mem, store } = setup();
    store.applyServer([row('coast', { races: 1 }), row('city', { races: 1 })], store.beginFetch());
    store.applyServer([row('coast', { races: 2 })], store.beginFetch());
    expect(store.tracks()).toEqual([row('coast', { races: 2 })]);
    clock(-5);
    store.applyServer([row('coast', { races: 3 })], store.beginFetch());
    expect(store.tracks()).toEqual([row('coast', { races: 3 })]);
    expect(setup(mem).store.tracks()).toEqual([row('coast', { races: 3 })]);
  });

  it('같은 탭에서 같은 ms에 시작한 두 요청도 늦게 시작한 쪽이 이긴다(표 시각은 늘 늘어난다) — 먼저 시작한 답이 늦게 와도 판이 숨지 않는다', () => {
    const { store } = setup();
    const first = store.beginFetch();
    store.add(race(1));
    store.markSent(uuid(1));
    const second = store.beginFetch();
    expect(second.at > first.at).toBe(true);
    store.applyServer([row('coast', { races: 1, distanceKm: 10 })], second);
    store.applyServer([], first);
    expect(store.stats()).toEqual({ races: 1, wins: 0, distanceKm: 10 });
  });

  it('낡은 표의 답이 바꾼 것이 없으면(보낸 판도 이미 정리됨) 쓰지 않는다', () => {
    const { mem, store } = setup();
    store.add(race(1));
    store.markSent(uuid(1));
    const stale = store.beginFetch();
    clock(1);
    store.applyServer([row('coast', { races: 1, distanceKm: 10 })], store.beginFetch());
    const writes = mem.writes;
    expect(store.applyServer([], stale)).toBe(true);
    expect(mem.writes).toBe(writes);
    expect(store.stats()).toEqual({ races: 1, wins: 0, distanceKm: 10 });
  });

  it.each<[string, unknown]>([
    ['판 수 음수', { ...row('coast'), races: -1 }],
    ['거리 NaN', { ...row('coast'), distanceKm: Number.NaN }],
    ['최고의 날씨', { ...row('coast'), best: { ...serverBest, weather: 'hail' } }],
    ['트랙 없음', { races: 1, wins: 0, distanceKm: 1 }],
  ])('꼴이 틀린 서버 답(%s)은 받지 않는다 — false, 사본 그대로(보낸 판도 정리하지 않는다), console.warn', (_name, bad) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { mem, store } = setup();
    store.add(race(1));
    store.markSent(uuid(1));
    const before = mem.map.get(KEY);
    expect(store.applyServer([row('city', { races: 5 }), bad], store.beginFetch())).toBe(false);
    expect(store.applyServer({ race: [] }, store.beginFetch())).toBe(false);
    expect(store.tracks()).toEqual([{ trackId: 'coast', best: expect.anything(), races: 1, wins: 0, distanceKm: 10 }]);
    expect(mem.map.get(KEY)).toBe(before);
    expect(warn).toHaveBeenCalledTimes(2);
  });

  it('내준 줄을 고쳐도 사본은 그대로', () => {
    const { store } = setup();
    store.applyServer([row('coast', { best: serverBest, races: 1 })], store.beginFetch());
    const [r] = store.tracks();
    r!.best!.lapMs = 1;
    r!.races = 99;
    expect(store.best('coast')).toEqual(serverBest);
    expect(store.tracks()[0]!.races).toBe(1);
  });

  it('거리는 천분의 일 km로 반올림한다(서버의 정확한 합처럼 0.1 + 0.2 = 0.3)', () => {
    const { store } = setup();
    store.applyServer([row('coast', { distanceKm: 0.1 }), row('city', { distanceKm: 0.2 })], store.beginFetch());
    expect(store.stats().distanceKm).toBe(0.3);
    store.add(race(1, { distanceKm: 0.2 }));
    expect(store.tracks()[0]!.distanceKm).toBe(0.3);
    expect(store.stats().distanceKm).toBe(0.5);
  });

  it('정리된 판 번호는 최근 200개까지 남긴다', () => {
    const { mem, store } = setup();
    let n = 0;
    for (let round = 0; round < 5; round++) {
      for (let i = 0; i < 42; i++) {
        clock(++n);
        store.add(race(n));
        store.markSent(uuid(n));
      }
      store.applyServer([], store.beginFetch());
    }
    const settled = (stored(mem).settled as { id: string }[]).map((s) => s.id);
    expect(settled).toHaveLength(200);
    expect(settled[0]).toBe(uuid(11));
    expect(settled.at(-1)).toBe(uuid(210));
  });
});

describe('RaceStore — 여러 탭', () => {
  it('다른 탭이 쓰면 합친다: 판은 번호로, 보냄은 둘 중 참, 서버 답은 늦게 시작한 쪽', () => {
    const t = twoTabs();
    t.a.add(race(1));
    t.settle();
    expect(ids(t.b.unsent())).toEqual([uuid(1)]);
    clock(1);
    t.b.add(race(2));
    t.settle();
    expect(ids(t.a.unsent())).toEqual([uuid(1), uuid(2)]);
    t.b.markSent(uuid(1));
    t.settle();
    expect(ids(t.a.unsent())).toEqual([uuid(2)]);
    clock(5);
    t.a.applyServer([row('coast', { races: 1, distanceKm: 10 })], t.a.beginFetch());
    t.settle();
    expect(t.b.tracks()).toEqual(t.a.tracks());
    expect(t.b.stats().races).toBe(2);
  });

  it('먼저 시작한 요청의 답이 늦게 와도 늦게 시작한 답을 덮지 않는다 — 그사이 보낸 판이 사라지지 않는다', () => {
    const t = twoTabs();
    const early = t.a.beginFetch();
    clock(1);
    t.b.add(race(1));
    t.b.markSent(uuid(1));
    t.settle();
    clock(2);
    t.b.applyServer([row('coast', { races: 1, distanceKm: 10 })], t.b.beginFetch());
    t.settle();
    clock(4);
    expect(t.a.applyServer([], early)).toBe(true);
    t.settle();
    for (const tab of [t.a, t.b]) expect(tab.stats()).toEqual({ races: 1, wins: 0, distanceKm: 10 });
  });

  it('옛 표의 답은 줄을 바꾸지 않지만 그 표의 보낸 판은 정리한다 — 그 판을 모르던 탭이 잠깐 두 번 센 것이 풀린다', () => {
    const mem = new MemStorage();
    const a = setup(mem).store;
    const b = setup(mem).store;
    a.add(race(1));
    a.markSent(uuid(1));
    const stale = a.beginFetch();
    clock(1);
    b.applyServer([row('coast', { races: 1, distanceKm: 10 })], b.beginFetch());
    expect(b.stats().races).toBe(2);
    a.applyServer([], stale);
    expect(a.tracks()).toEqual([row('coast', { races: 1, distanceKm: 10 })]);
    expect(setup(mem).store.stats().races).toBe(1);
  });

  it('이벤트를 놓친 탭도 쓸 때 저장소의 최신과 합친다 — 늦게 시작한 서버 답이 이기고, 서버 답에 든 판은 다시 넣지 않는다', () => {
    const mem = new MemStorage();
    const a = setup(mem).store;
    a.add(race(1));
    const b = setup(mem).store;
    a.markSent(uuid(1));
    clock(3);
    b.applyServer([row('city', { races: 9 })], b.beginFetch());
    clock(5);
    a.applyServer([row('coast', { races: 1, distanceKm: 10 })], a.beginFetch());
    clock(6);
    b.add(race(2));
    expect(b.tracks()).toEqual([row('coast', { races: 2, distanceKm: 20, best: expect.anything() })]);
    expect(ids(setup(mem).store.unsent())).toEqual([uuid(2)]);
  });

  it('discard한 판도 다른 탭이 다시 넣지 못한다', () => {
    const mem = new MemStorage();
    const a = setup(mem).store;
    a.add(race(1));
    const b = setup(mem).store;
    a.discard(uuid(1));
    clock(1);
    b.add(race(2));
    expect(ids(b.unsent())).toEqual([uuid(2)]);
    expect(ids(setup(mem).store.unsent())).toEqual([uuid(2)]);
  });

  /** 사본 x를 읽은 탭이 저장소에서 y를 받아 합친 뒤의 저장소 원문. */
  function mergedVia(x: object, y: object): string {
    const mem = new MemStorage();
    mem.map.set(KEY, JSON.stringify(x));
    const win = new FakeWindow();
    setup(mem).store.listen(win);
    mem.map.set(KEY, JSON.stringify(y));
    win.fire(KEY);
    return mem.map.get(KEY)!;
  }

  const local = (n: number, sent: boolean, minute = n) => ({ result: race(n), date: iso(minute), sent });
  const A = {
    version: 3,
    server: { rows: [row('coast', { races: 5, distanceKm: 50 })], at: iso(10) },
    settled: [{ id: uuid(1), date: iso(1) }],
    local: [local(1, false), local(2, false), local(3, true), local(6, false, 6)],
  };
  const B = {
    version: 3,
    server: { rows: [row('coast', { races: 4 }), row('city', { races: 1 })], at: iso(8) },
    settled: [{ id: uuid(4), date: iso(4) }],
    local: [local(5, false), local(3, false), local(4, true), local(6, true, 7)],
  };

  it('합치기 규칙: 서버 답은 늦게 시작한 쪽 · 정리된 판은 합집합 · 판은 번호로 합쳐 정리된 판을 빼고 옛것부터(보냄은 둘 중 참)', () => {
    const merged = JSON.parse(mergedVia(A, B)) as typeof A;
    expect(merged.server).toEqual(A.server);
    expect(merged.settled.map((s) => s.id)).toEqual([uuid(1), uuid(4)]);
    expect(merged.local.map((e) => [e.result.id, e.sent])).toEqual([
      [uuid(2), false],
      [uuid(3), true],
      [uuid(5), false],
      [uuid(6), true],
    ]);
  });

  it.each([
    ['서로 다른 사본', A, B],
    ['같은 시각에 시작한 다른 서버 답', A, { ...B, server: { ...B.server, at: A.server.at } }],
  ])('두 탭 합치기는 대칭 — 어느 쪽에서 합쳐도 같은 사본(%s)', (_name, x, y) => {
    expect(mergedVia(x, y)).toBe(mergedVia(y, x));
  });

  it('다른 탭이 쓴 원문에 깨진 판이 있으면 바로 지워 다시 쓴다', () => {
    const { mem, store } = setup();
    const win = new FakeWindow();
    store.listen(win);
    store.add(race(1));
    const raw = stored(mem) as { local: unknown[] };
    raw.local.push('junk');
    mem.map.set(KEY, JSON.stringify(raw));
    win.fire(KEY);
    expect(stored(mem).local).toHaveLength(1);
  });

  it('저장소에서 이 키가 지워지면(계정 지우기·비우기) 되살리지 않는다', () => {
    const { mem, store } = setup();
    const win = new FakeWindow();
    store.listen(win);
    store.add(race(1));
    mem.removeItem(KEY);
    win.fire(KEY);
    win.fire(null);
    expect(mem.map.has(KEY)).toBe(false);
  });

  it('주행 중에는 다른 탭의 쓰기를 그 자리에서 읽지 않고 주행이 끝나면 합친다 — 미뤄 둔 이 탭의 판도 남는다', () => {
    const { mem, state, writer, store } = setup();
    const win = new FakeWindow();
    store.listen(win);
    state.holding = true;
    store.add(race(1));
    setup(mem).store.add(race(2)); // 다른 탭
    const reads = vi.spyOn(mem, 'getItem');
    win.fire(KEY);
    expect(reads).not.toHaveBeenCalled();
    expect(ids(store.unsent())).toEqual([uuid(1)]);
    state.holding = false;
    writer.flush();
    expect(ids(store.unsent())).toEqual([uuid(1), uuid(2)]);
    expect(ids(setup(mem).store.unsent())).toEqual([uuid(1), uuid(2)]);
  });

  it('다른 키의 바뀜은 듣지 않고, 끊으면 그만 듣는다', () => {
    const { mem, store } = setup();
    const win = new FakeWindow();
    const stop = store.listen(win);
    mem.map.set(KEY, JSON.stringify({ ...A, local: [local(2, false)] }));
    win.fire('apex-overdrive:save');
    expect(store.unsent()).toEqual([]);
    win.fire(null);
    expect(ids(store.unsent())).toEqual([uuid(2)]);
    stop();
    mem.map.set(KEY, JSON.stringify({ ...A, local: [local(2, false), local(3, false)] }));
    win.fire(KEY);
    expect(ids(store.unsent())).toEqual([uuid(2)]);
  });
});
