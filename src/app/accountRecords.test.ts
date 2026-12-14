import { afterEach, describe, expect, expectTypeOf, it, vi } from 'vitest';
import { ACCOUNT_KEY, AccountState } from '../online/account';
import { RecordSync } from '../online/recordSync';
import type { RaceResult } from '../online/types';
import { accountKey, type StorageKeys } from '../save/accountKeys';
import { DeferredWriter } from '../save/deferredWriter';
import { GhostStore, type GhostEntry } from '../save/ghostStore';
import { STILL_MOTION } from '../save/ghostTestKit';
import { RaceStore } from '../save/raceStore';
import type { StorageChange, StorageEventSource, StorageLike } from '../save/store';
import { SIM_VERSION } from '../sim/version';
import { AccountRecords } from './accountRecords';

/** 계정 기록 묶음(계획 Task 2.6): 지금 계정의 이 PC 사본을 계정 상태에 맞춰 바꿔 끼운다. */

/** localStorage 흉내: 키 목록을 읽을 수 있고, 모든 값의 글자 수 합이 quota를 넘기면 쓰기가 던진다. */
class MemStorage implements StorageLike, StorageKeys {
  map = new Map<string, string>();
  quota = Infinity;
  get length(): number {
    return this.map.size;
  }
  key(i: number): string | null {
    return [...this.map.keys()][i] ?? null;
  }
  getItem(k: string): string | null {
    return this.map.get(k) ?? null;
  }
  setItem(k: string, v: string): void {
    let size = v.length;
    for (const [key, val] of this.map) if (key !== k) size += val.length;
    if (size > this.quota) throw new DOMException('가득', 'QuotaExceededError');
    this.map.set(k, v);
  }
  removeItem(k: string): void {
    this.map.delete(k);
  }
  /** 쓰인 글자 수 합. */
  used(): number {
    return [...this.map.values()].reduce((n, v) => n + v.length, 0);
  }
  /** 그 계정의 키(백업 포함). */
  keysOf(id: number): string[] {
    return [...this.map.keys()].filter((k) => k.startsWith(`apex-overdrive:acct:${id}:`)).sort();
  }
}

/** 다른 탭의 storage 이벤트(브라우저에서는 window). */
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
  get count(): number {
    return this.fns.size;
  }
}

const entry = (lapMs: number, over: Partial<GhostEntry> = {}): GhostEntry => ({
  format: 1,
  sim: SIM_VERSION,
  trackId: 'coast',
  surface: 'dry',
  carId: 'mazda-rx7',
  paint: 0xff0000,
  timeOfDay: 'day',
  weather: 'clear',
  assists: 0,
  lapMs,
  date: '2026-12-14T00:00:00.000Z',
  motion: STILL_MOTION,
  inputs: 'AAAA',
  marks: '',
  ...over,
});

const race = (n: number): RaceResult => ({
  id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
  trackId: 'coast',
  carId: 'mazda-rx7',
  timeOfDay: 'day',
  weather: 'clear',
  bestLapMs: 90_000,
  won: false,
  distanceKm: 10,
});

/** 저장소·창·계정(같은 저장소에 기억)·묶음 한 벌. 쓰개는 주행 중이 아니다(바로 쓴다) — state.holding으로 주행 중. */
function setup(mem = new MemStorage()) {
  const win = new FakeWindow();
  const account = new AccountState(mem);
  account.listen(win);
  const state = { holding: false };
  const writer = new DeferredWriter(() => state.holding);
  const records = new AccountRecords(mem, account, writer, win);
  const seen: (number | undefined)[] = [];
  records.onChange((copy) => seen.push(copy?.id));
  return { mem, win, account, state, writer, records, seen };
}

/** 다른 탭이 그 계정으로 로그인(undefined면 로그아웃)한 것처럼 기억을 바꾸고 알린다. */
function otherTab(mem: MemStorage, win: FakeWindow, who: { id: number; nickname: string } | undefined): void {
  if (who) mem.map.set(ACCOUNT_KEY, JSON.stringify(who));
  else mem.map.delete(ACCOUNT_KEY);
  win.fire(ACCOUNT_KEY);
}

/** 그 계정 사본을 이 PC에 미리 만들어 둔다(다른 탭이 남긴 것처럼). */
function seed(mem: MemStorage, id: number, fill: (ghosts: GhostStore, race: RaceStore) => void): void {
  const writer = new DeferredWriter(() => false);
  fill(new GhostStore(mem, accountKey(id, 'ghosts'), writer), new RaceStore(mem, accountKey(id, 'race'), writer));
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('AccountRecords — 계정을 따라 사본 바꿔 끼우기', () => {
  it('로그인 전이면 사본이 없고, 로그인하면 그 계정 번호의 사본 · 로그아웃하면 다시 없음 — 바뀔 때마다 알린다', () => {
    const { mem, account, records, seen } = setup();
    expect(records.current).toBeUndefined();
    account.set({ id: 7, nickname: '김GT' });
    expect(records.current?.id).toBe(7);
    records.current!.race.add(race(1));
    expect(mem.keysOf(7)).toEqual([accountKey(7, 'race')]);
    account.clear();
    expect(records.current).toBeUndefined();
    expect(seen).toEqual([7, undefined]);
  });

  it('시작할 때 이미 로그인을 기억하고 있으면 그 계정 사본으로 시작한다(알림 없음)', () => {
    const mem = new MemStorage();
    seed(mem, 7, (_, r) => r.add(race(1)));
    mem.map.set(ACCOUNT_KEY, JSON.stringify({ id: 7, nickname: '김GT' }));
    const { records, seen } = setup(mem);
    expect(records.current?.id).toBe(7);
    expect(records.current?.race.stats().races).toBe(1);
    expect(seen).toEqual([]);
  });

  it('다른 탭의 로그인·다른 계정으로 바꿈·로그아웃도 따라간다', () => {
    const { mem, win, records, seen } = setup();
    otherTab(mem, win, { id: 7, nickname: '김GT' });
    expect(records.current?.id).toBe(7);
    otherTab(mem, win, { id: 8, nickname: '박GT' });
    expect(records.current?.id).toBe(8);
    otherTab(mem, win, undefined);
    expect(records.current).toBeUndefined();
    expect(seen).toEqual([7, 8, undefined]);
  });

  it('같은 계정은 이 탭에서 늘 같은 사본(다시 로그인해도) — 닉네임만 바뀌면 알리지 않는다', () => {
    const { account, records, seen } = setup();
    account.set({ id: 7, nickname: '김GT' });
    const first = records.current;
    account.set({ id: 7, nickname: '김GT2' });
    account.clear();
    account.set({ id: 8, nickname: '박GT' });
    account.set({ id: 7, nickname: '김GT' });
    expect(records.current).toBe(first);
    expect(records.current?.ghosts).toBe(first?.ghosts);
    expect(seen).toEqual([7, undefined, 8, 7]);
  });

  it('로그아웃해도 사본은 저장소에 남는다', () => {
    const { mem, account, records } = setup();
    account.set({ id: 7, nickname: '김GT' });
    records.current!.ghosts.submit(entry(90_000));
    records.current!.race.add(race(1));
    account.clear();
    expect(mem.keysOf(7)).toEqual([accountKey(7, 'ghosts'), accountKey(7, 'race')]);
  });

  it('연 사본은 다른 탭이 그 키에 쓴 것을 따라간다(로그아웃한 사이에도)', () => {
    const { mem, win, account, records } = setup();
    account.set({ id: 7, nickname: '김GT' });
    const copy = records.current!;
    account.clear();
    seed(mem, 7, (_, r) => r.add(race(2)));
    win.fire(accountKey(7, 'race'));
    expect(copy.race.stats().races).toBe(1);
  });
});

describe('AccountRecords — 계정 지우기', () => {
  it('그 계정의 사본 키(백업 포함)를 지우고, 미룬 쓰기·늦은 올림 표시·다른 탭 알림이 다시 만들지 않는다 — 다른 계정은 그대로', () => {
    const mem = new MemStorage();
    seed(mem, 8, (_, r) => r.add(race(1)));
    mem.map.set(`${accountKey(7, 'ghosts')}:backup`, '{"parts":{}}');
    const { win, account, state, writer, records } = setup(mem);
    account.set({ id: 7, nickname: '김GT' });
    const copy = records.current!;
    const run = entry(90_000);
    copy.ghosts.submit(run);
    copy.race.add(race(2));
    state.holding = true;
    copy.race.add(race(3));
    copy.ghosts.submit(entry(89_000));
    account.clear({ forget: true });
    records.deleteAccountData(7);
    expect(mem.keysOf(7)).toEqual([]);
    writer.flush();
    copy.ghosts.markUpload(run, 'done');
    copy.race.markSent(race(2).id);
    win.fire(accountKey(7, 'race'));
    win.fire(null);
    writer.flush();
    expect(mem.keysOf(7)).toEqual([]);
    expect(mem.keysOf(8)).toEqual([accountKey(8, 'race')]);
    expect(win.count).toBe(2); // 계정 상태 · 다른 탭이 지운 사본(묶음)만 듣는다
  });

  it('지운 뒤 같은 번호로 다시 열면 빈 새 사본', () => {
    const { account, records } = setup();
    account.set({ id: 7, nickname: '김GT' });
    const old = records.current;
    old!.race.add(race(1));
    records.deleteAccountData(7);
    account.clear();
    account.set({ id: 7, nickname: '김GT' });
    expect(records.current).not.toBe(old);
    expect(records.current?.race.stats().races).toBe(0);
  });
});

describe('AccountRecords — 다른 탭이 지운 사본', () => {
  it('지금이 아닌 연 사본의 키를 다른 탭이 지우면(계정 지우기 · 자리 내기) 닫는다 — 미룬 쓰기·늦은 올림 표시가 키를 다시 만들지 않고, 다시 열면 새 사본', () => {
    const { mem, win, account, state, writer, records } = setup();
    account.set({ id: 5, nickname: '갑' });
    const old = records.current!;
    const e = entry(90_000);
    old.ghosts.submit(e);
    old.race.add(race(1));
    account.set({ id: 6, nickname: '을' });
    state.holding = true;
    old.race.add(race(2));
    for (const k of mem.keysOf(5)) {
      mem.removeItem(k);
      win.fire(k);
    }
    state.holding = false;
    writer.flush();
    old.ghosts.markUpload(e, 'done');
    expect(mem.keysOf(5)).toEqual([]);
    account.set({ id: 5, nickname: '갑' });
    expect(records.current).not.toBe(old);
    expect(records.current?.race.stats().races).toBe(0);
  });

  it('지금 계정 사본 · 키가 남은 사본 · 다른 키의 바뀜에는 닫지 않는다', () => {
    const { mem, win, account, records } = setup();
    account.set({ id: 5, nickname: '갑' });
    const five = records.current!;
    five.race.add(race(1));
    account.set({ id: 6, nickname: '을' });
    const six = records.current!;
    six.race.add(race(2));
    win.fire(accountKey(5, 'race'));
    win.fire('apex-overdrive:save');
    mem.removeItem(accountKey(6, 'race'));
    win.fire(accountKey(6, 'race'));
    expect(records.current).toBe(six);
    account.set({ id: 5, nickname: '갑' });
    expect(records.current).toBe(five);
  });
});

describe('AccountRecords — 저장 공간(다른 계정 사본 비우기)', () => {
  /** 칸 하나를 크게 채우는 판(조작 기록 2,000자 — 칸 최고·차별 최고에 두 벌). */
  const big = (lapMs: number, trackId = 'coast'): GhostEntry => entry(lapMs, { trackId, inputs: 'A'.repeat(2000) });

  it('한도에 걸리면 못 보낸 것이 없는 다른 계정 사본만(번호와 상관없이) 지운다 — 못 보낸 것이 있는 사본은 지우지 않고 지금 계정 사본을 메모리에만', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const mem = new MemStorage();
    seed(mem, 2, (g) => g.submit(big(91_000))); // 못 올린 기록 도전 판
    seed(mem, 3, (g) => {
      const e = big(92_000);
      g.submit(e);
      g.markUpload(e, 'done');
    });
    seed(mem, 4, (_, r) => r.add(race(9))); // 못 보낸 레이스 판
    const { account, records } = setup(mem);
    account.set({ id: 5, nickname: '김GT' });
    mem.quota = mem.used() + 1000;
    const copy = records.current!;

    copy.ghosts.submit(big(90_000));
    expect(mem.keysOf(3)).toEqual([]);
    expect(copy.ghosts.persistent).toBe(true);
    expect(warn).not.toHaveBeenCalled();

    copy.ghosts.submit(big(80_000, 'city'));
    expect(mem.keysOf(2)).not.toEqual([]);
    expect(mem.keysOf(4)).not.toEqual([]);
    expect(copy.ghosts.persistent).toBe(false);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(mem.keysOf(5)).toEqual([accountKey(5, 'ghosts')]);
    expect(JSON.parse(mem.getItem(accountKey(5, 'ghosts'))!).slots['coast:dry'].best.lapMs).toBe(90_000);
  });

  it('읽을 수 없는 다른 계정 사본(다음 판의 꼴 · 깨진 기록)은 못 보낸 것이 있을지 몰라 지우지 않는다', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const mem = new MemStorage();
    mem.map.set(accountKey(2, 'ghosts'), JSON.stringify({ version: 99, slots: {} }));
    mem.map.set(accountKey(3, 'race'), JSON.stringify({ version: 99 }));
    mem.map.set(accountKey(4, 'ghosts'), '{깨짐');
    seed(mem, 6, (g) => {
      const e = big(92_000);
      g.submit(e);
      g.markUpload(e, 'done');
    });
    const { account, records } = setup(mem);
    account.set({ id: 5, nickname: '김GT' });
    mem.quota = mem.used() + 1000;
    const copy = records.current!;

    copy.ghosts.submit(big(90_000));
    expect(mem.keysOf(6)).toEqual([]);
    copy.ghosts.submit(big(80_000, 'city'));
    expect(copy.ghosts.persistent).toBe(false);
    expect(mem.keysOf(2)).toEqual([accountKey(2, 'ghosts')]);
    expect(mem.keysOf(3)).toEqual([accountKey(3, 'race')]);
    expect(mem.keysOf(4)).toEqual([accountKey(4, 'ghosts')]);
  });

  it('지금 계정이 아닌 사본(로그아웃한 이 탭의 계정)이 한도에 걸려도 지금 계정 사본은 지우지 않는다', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { mem, account, records } = setup();
    account.set({ id: 5, nickname: '갑' });
    const old = records.current!;
    account.set({ id: 6, nickname: '을' });
    records.current!.ghosts.submit(big(90_000));
    mem.quota = mem.used() + 10;
    old.race.add(race(1));
    expect(old.race.persistent).toBe(false);
    expect(mem.keysOf(6)).toEqual([accountKey(6, 'ghosts')]);
  });

  it('이 탭에서 연 다른 계정 사본은 저장소가 아니라 그 사본으로 본다 — 못 보낸 판이 메모리에만 있으면 지우지도 닫지도 않는다', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { mem, account, records } = setup();
    account.set({ id: 2, nickname: '갑' });
    const two = records.current!;
    const e = big(91_000);
    two.ghosts.submit(e);
    two.ghosts.markUpload(e, 'done'); // 저장소의 2번 사본엔 못 보낸 것이 없다
    account.set({ id: 5, nickname: '을' });
    mem.quota = mem.used() + 10;
    two.race.add(race(1)); // 한도 — 못 보낸 판은 2번 사본의 메모리에만
    expect(two.race.persistent).toBe(false);
    records.current!.ghosts.submit(big(90_000));
    expect(mem.keysOf(2)).toEqual([accountKey(2, 'ghosts')]);
    expect(two.ghosts.persistent).toBe(true);
    expect(two.race.unsent()).toHaveLength(1);
  });

  it('이 탭에서 연 다른 계정 사본을 지우면 닫는다 — 그 사본의 늦은 쓰기가 키를 다시 만들지 않는다', () => {
    const { mem, account, records } = setup();
    account.set({ id: 5, nickname: '갑' });
    const old = records.current!;
    const e = big(91_000);
    old.ghosts.submit(e);
    old.ghosts.markUpload(e, 'done');
    account.set({ id: 6, nickname: '을' });
    mem.quota = mem.used() + 1000;
    records.current!.ghosts.submit(big(90_000));
    expect(mem.keysOf(5)).toEqual([]);
    mem.quota = Infinity;
    old.race.add(race(1));
    expect(mem.keysOf(5)).toEqual([]);
  });
});

describe('AccountRecords.memory — 로그인 전 자동 주행 기록 도전', () => {
  it('저장소에 쓰지 않는 기록 도전 사본 — 같은 페이지에서는 같은 사본(다음 판의 반투명한 차)', () => {
    const { mem, records } = setup();
    const ghosts = records.memory();
    ghosts.submit(entry(90_000));
    expect(records.memory()).toBe(ghosts);
    expect(records.memory().slot('coast', 'dry')?.best?.lapMs).toBe(90_000);
    expect(mem.map.size).toBe(0);
    expect(records.current).toBeUndefined();
  });

  it('올릴 것이 없다(손님은 기록을 올리지 않는다 — 결과 판에 순위 줄이 없다)', () => {
    const ghosts = setup().records.memory();
    ghosts.submit(entry(90_000));
    expect(ghosts.pending(SIM_VERSION)).toEqual([]);
  });
});

describe('AccountRecords — 꼴', () => {
  it('브라우저 localStorage·window를 넘길 수 있고, 동기화(RecordSync)에 그대로 넘길 수 있다', () => {
    expectTypeOf<Storage>().toExtend<ConstructorParameters<typeof AccountRecords>[0]>();
    expectTypeOf<Window>().toExtend<ConstructorParameters<typeof AccountRecords>[3]>();
    expectTypeOf<AccountRecords>().toExtend<ConstructorParameters<typeof RecordSync>[2]>();
  });
});
