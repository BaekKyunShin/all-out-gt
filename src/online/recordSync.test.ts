import { afterEach, describe, expect, expectTypeOf, it, vi } from 'vitest';
import type { RaceSummary } from '../app/Game';
import { DeferredWriter } from '../save/deferredWriter';
import { GhostStore, carBestOf, type GhostEntry } from '../save/ghostStore';
import { STILL_MOTION } from '../save/ghostTestKit';
import { RaceStore } from '../save/raceStore';
import { MemStorage } from '../save/storageTestKit';
import { SIM_VERSION } from '../sim/version';
import { AccountState } from './account';
import type { ApiResult } from './api';
import { RecordSync } from './recordSync';
import type { MyChallengeRow, MyRecordsAnswer, RaceResult, RaceTrackRow } from './types';

/** 계정 기록 동기화(계획 Task 2.6): ① 「내 기록」 받아 합치기(답의 계정 확인) → ② 못 보낸 레이스 판 보내기 → ③ 기록 도전 올리기. */

const uuid = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const race = (n: number): RaceResult => ({
  id: uuid(n),
  trackId: 'coast',
  carId: 'mazda-rx7',
  timeOfDay: 'day',
  weather: 'clear',
  bestLapMs: 90_000,
  won: false,
  distanceKm: 10,
});
const row = (races: number): RaceTrackRow => ({ trackId: 'coast', races, wins: 0, distanceKm: races * 10 });
const challengeRow: MyChallengeRow = {
  sim: SIM_VERSION,
  trackId: 'coast',
  surface: 'dry',
  carId: 'mazda-rx7',
  assists: 0,
  lapMs: 88_000,
  date: '2026-12-10T00:00:00.000Z',
};
const answer = (over: Partial<MyRecordsAnswer> = {}): ApiResult<MyRecordsAnswer> => ({
  ok: true,
  value: { id: 7, nickname: '김GT', challenge: [challengeRow], race: [row(3)], ...over },
});
const OK: ApiResult<null> = { ok: true, value: null };
/** 기록 도전 한 판(사본에 직접 낸다). */
const ghostRun = (lapMs: number): GhostEntry => ({
  format: 1,
  sim: SIM_VERSION,
  trackId: 'coast',
  surface: 'dry',
  carId: 'mazda-rx7',
  paint: 0,
  timeOfDay: 'day',
  weather: 'clear',
  assists: 0,
  lapMs,
  date: '2026-12-14T00:00:00.000Z',
  motion: STILL_MOTION,
  inputs: 'AAAA',
  marks: '',
});

/** 손으로 풀 수 있는 약속. */
function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

/**
 * 가짜 서버: 부른 차례를 log에, 답은 바꿔 끼우는 함수로(약속도 된다). 동시에 날아가는 요청 수의 최대를 잰다.
 * 기본 「내 기록」 답은 서버 상태대로: 처음부터 있던 base판 + 받은 판(accepted — 같은 판을 다시 받아도 하나).
 */
function fakeApi() {
  const api = {
    log: [] as string[],
    flying: 0,
    maxFlying: 0,
    base: 3,
    accepted: new Set<string>(),
    raceReply: (_r: RaceResult): ApiResult<null> | Promise<ApiResult<null>> => OK,
    recordsReply: (): ApiResult<MyRecordsAnswer> | Promise<ApiResult<MyRecordsAnswer>> => answer({ race: [row(api.base + api.accepted.size)] }),
    sent: [] as RaceResult[],
    /** 판마다 실은 계정 번호(x-aog-account). */
    accounts: [] as number[],
    async race(r: RaceResult, account: number): Promise<ApiResult<null>> {
      api.log.push(r.id.startsWith('00000000-') ? `race ${Number(r.id.slice(-12))}` : 'race new');
      api.sent.push(r);
      api.accounts.push(account);
      const res = await api.track(api.raceReply(r));
      if (res.ok) api.accepted.add(r.id);
      return res;
    },
    /** 다음 「내 기록」 답 하나만 손으로 푼다(그 뒤는 하던 대로). */
    holdRecords() {
      const reply = deferred<ApiResult<MyRecordsAnswer>>();
      const next = api.recordsReply;
      api.recordsReply = () => {
        api.recordsReply = next;
        return reply.promise;
      };
      return reply;
    },
    async myRecords(): Promise<ApiResult<MyRecordsAnswer>> {
      api.log.push('records');
      return api.track(api.recordsReply());
    },
    async track<T>(p: T | Promise<T>): Promise<T> {
      api.maxFlying = Math.max(api.maxFlying, ++api.flying);
      try {
        return await p;
      } finally {
        api.flying--;
      }
    },
  };
  return api;
}

/** 계정 7의 사본(메모리 저장소 — 다른 계정이면 사본 없음)·가짜 서버·가짜 올리기·동기화 한 벌. login이 거짓이면 로그인 전, storage가 있으면 그 저장소의 'ghosts'·'race'에서 읽는다. */
function setup(login = true, storage: MemStorage | null = null) {
  const writer = new DeferredWriter(() => false);
  const copy = { id: 7, ghosts: new GhostStore(storage, 'ghosts', writer), race: new RaceStore(storage, 'race', writer) };
  const account = new AccountState(null);
  if (login) account.set({ id: 7, nickname: '김GT' });
  const records = {
    get current() {
      return account.id === copy.id ? copy : undefined;
    },
  };
  const api = fakeApi();
  const uploader = {
    flush: vi.fn(() => {
      api.log.push('upload');
      return Promise.resolve();
    }),
  };
  const sync = new RecordSync(api, account, records, uploader);
  const statuses: string[] = [];
  sync.subscribe((s) => statuses.push(s));
  return { copy, account, api, uploader, sync, statuses };
}

const finished = { position: 1, totalCars: 8, bestLapMs: 91_234.5, distanceM: 12_345, carId: 'bmw-m4-csl', timeOfDay: 'night', weather: 'rain', trackId: 'city' } as const;

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('RecordSync.sync — 차례', () => {
  it('로그인 전이면 아무것도 하지 않는다(요청 없음 · 상태 idle)', async () => {
    const { api, uploader, sync } = setup(false);
    await sync.sync();
    expect(api.log).toEqual([]);
    expect(uploader.flush).not.toHaveBeenCalled();
    expect(sync.status).toBe('idle');
  });

  it('① 「내 기록」을 받아 두 사본에 합치고(답의 계정을 먼저 본다) → ② 못 보낸 레이스 판을 옛것부터 하나씩 보내고 → (보냈으면 한 번 더 받아) ③ 기록 도전을 올린다', async () => {
    const { copy, api, sync, statuses } = setup();
    copy.race.add(race(1));
    copy.race.add(race(2));
    const first = deferred<ApiResult<null>>();
    api.raceReply = (r) => (r.id === uuid(1) ? first.promise : OK);
    const done = sync.sync();
    await vi.waitFor(() => expect(api.log).toEqual(['records', 'race 1']));
    expect(sync.status).toBe('loading');
    first.resolve(OK);
    await done;
    expect(api.log).toEqual(['records', 'race 1', 'race 2', 'records', 'upload']);
    expect(copy.race.unsent()).toEqual([]);
    expect(copy.race.stats().races).toBe(5); // 서버 5판(보낸 두 판은 두 번째 답에 들어 이 PC의 판에서 빠졌다)
    expect(copy.ghosts.slot('coast', 'dry')?.cars['mazda-rx7']?.upload).toBe('done');
    expect(sync.status).toBe('ready');
    expect(statuses).toEqual(['loading', 'ready']); // 두 번째 받기도 「받는 중」 그대로
  });

  it('드리프트를 바꾸기 전 사본에 못 보낸 판이 있어도 서버로 보내지 않는다 — 비운 서버에 옛 기록이 되살아나지 않게', async () => {
    const mem = new MemStorage();
    const old = { ...ghostRun(80_000), sim: 2 };
    mem.setItem('race', JSON.stringify({ version: 1, server: null, settled: [], local: [{ result: race(1), date: '2026-12-20T00:00:00.000Z', sent: false }] }));
    mem.setItem('ghosts', JSON.stringify({ version: 2, slots: { 'coast:dry': { best: old, cars: { 'mazda-rx7': carBestOf(old) } } } }));
    const { api, copy, sync } = setup(true, mem);
    api.recordsReply = () => answer({ challenge: [], race: [] });
    await sync.sync();
    expect(api.log).toEqual(['records', 'upload']);
    expect(api.sent).toEqual([]);
    expect(copy.ghosts.pending(SIM_VERSION)).toEqual([]);
    expect(copy.ghosts.slot('coast', 'dry')).toBeUndefined();
  });

  it('서버가 이미 가진 판을 이 PC가 못 보낸 판으로 가지고 있어도(보낸 답을 잃음 · 다른 탭이 보냄) 한 번만 센다 — 그 뒤 결승에도', async () => {
    const { copy, api, sync } = setup();
    copy.race.add(race(1));
    api.accepted.add(uuid(1)); // 서버는 받았는데 그 답이 시간 초과로 사라졌다
    await sync.sync();
    expect(api.log).toEqual(['records', 'race 1', 'records', 'upload']);
    expect(copy.race.unsent()).toEqual([]);
    expect(copy.race.stats().races).toBe(4);
    await sync.raceFinished(finished); // 보내기만 하는 차례 — 다시 받지 않는다
    expect(copy.race.stats().races).toBe(5);
  });

  it('보낼 판이 없거나 하나도 보내지 못한 받기 차례는 다시 받지 않는다', async () => {
    const { copy, api, sync } = setup();
    await sync.sync();
    expect(api.log).toEqual(['records', 'upload']);
    copy.race.add(race(1));
    api.raceReply = () => ({ ok: false, error: 'limited', retryAfterSec: 60 });
    api.log.length = 0;
    await sync.sync();
    expect(api.log).toEqual(['records', 'race 1', 'upload']);
  });

  it('서버가 결코 받지 않는 판(400 body 등)은 버리고 경고한 뒤 다음 판을 보낸다', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { copy, api, sync } = setup();
    copy.race.add(race(1));
    copy.race.add(race(2));
    api.raceReply = (r) => (r.id === uuid(1) ? { ok: false, error: 'server', detail: 'body' } : OK);
    api.base = 1;
    await sync.sync();
    expect(api.log).toEqual(['records', 'race 1', 'race 2', 'records', 'upload']);
    expect(copy.race.unsent()).toEqual([]);
    expect(copy.race.stats().races).toBe(2); // 서버 1판 + 보낸 판 2(버린 판 1은 세지 않는다)
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['한도', { ok: false, error: 'limited', retryAfterSec: 60 }],
    ['서버 오류', { ok: false, error: 'server', detail: 'server' }],
  ] as const)('%s면 보내기를 멈추지만 올리기는 한다 — 남은 판은 다음에(사본엔 그대로 센다)', async (_, fail) => {
    const { copy, api, sync } = setup();
    copy.race.add(race(1));
    copy.race.add(race(2));
    api.raceReply = () => fail;
    await sync.sync();
    expect(api.log).toEqual(['records', 'race 1', 'upload']);
    expect(copy.race.unsent().map((r) => r.id)).toEqual([uuid(1), uuid(2)]);
    expect(copy.race.stats().races).toBe(5);
    expect(sync.status).toBe('ready');
  });

  it('보내는 사이 계정이 바뀌면 남은 판을 보내지 않고 멈춘다(그 판을 다른 계정의 로그인으로 보내지 않게)', async () => {
    const { copy, account, api, sync } = setup();
    copy.race.add(race(1));
    copy.race.add(race(2));
    const first = deferred<ApiResult<null>>();
    api.raceReply = () => first.promise;
    const done = sync.sync();
    await vi.waitFor(() => expect(api.log).toEqual(['records', 'race 1']));
    account.clear();
    account.set({ id: 8, nickname: '박GT' });
    first.resolve(OK);
    await done;
    expect(api.log).toEqual(['records', 'race 1']);
    expect(copy.race.unsent().map((r) => r.id)).toEqual([uuid(2)]);
  });

  it('판마다 그 사본의 계정 번호를 싣는다 — 서버가 쿠키의 계정과 다르다고 하면(409 account — 다른 탭이 방금 다른 계정으로 로그인) 멈춘다: 남은 판도 올리기도 없이 failed', async () => {
    const { copy, api, uploader, sync } = setup();
    copy.race.add(race(1));
    copy.race.add(race(2));
    api.raceReply = () => ({ ok: false, error: 'account' });
    await sync.sync();
    expect(api.log).toEqual(['records', 'race 1']);
    expect(api.accounts).toEqual([7]);
    expect(uploader.flush).not.toHaveBeenCalled();
    expect(copy.race.unsent().map((r) => r.id)).toEqual([uuid(1), uuid(2)]);
    expect(sync.status).toBe('failed');
    // 다음 차례(결승 · 계정이 바뀔 때)는 받기부터 다시 — 받은 계정을 보고 바로잡는다
    api.raceReply = () => OK;
    await sync.sync();
    expect(api.log).toEqual(['records', 'race 1', 'records', 'race 1', 'race 2', 'records', 'upload']);
    expect(api.accounts).toEqual([7, 7, 7]);
  });

  it('보내다 닿지 못하면(offline) 이번 동기화를 멈춘다 — 올리기 없이 failed, 판은 남는다', async () => {
    const { copy, api, uploader, sync } = setup();
    copy.race.add(race(1));
    api.raceReply = () => ({ ok: false, error: 'offline' });
    await sync.sync();
    expect(api.log).toEqual(['records', 'race 1']);
    expect(uploader.flush).not.toHaveBeenCalled();
    expect(copy.race.unsent().map((r) => r.id)).toEqual([uuid(1)]);
    expect(sync.status).toBe('failed');
  });

  it('받다 닿지 못하거나 서버 오류면 failed — 사본은 그대로, 올리기는 서버 오류일 때만', async () => {
    const { copy, api, uploader, sync } = setup();
    copy.ghosts.submit(ghostRun(95_000));
    api.recordsReply = () => ({ ok: false, error: 'offline' });
    await sync.sync();
    expect(sync.status).toBe('failed');
    expect(uploader.flush).not.toHaveBeenCalled();
    expect(copy.ghosts.slot('coast', 'dry')?.best?.lapMs).toBe(95_000);
    api.recordsReply = () => ({ ok: false, error: 'server', detail: 'http 502' });
    await sync.sync();
    expect(sync.status).toBe('failed');
    expect(uploader.flush).toHaveBeenCalledTimes(1);
    expect(copy.race.stats().races).toBe(0);
  });

  it('받기가 한도에 걸리면(429 limited — 서버의 「내 기록」 한도) failed — 사본은 그대로 보이고, 못 보낸 판 보내기·올리기는 이어 간다', async () => {
    const { copy, api, uploader, sync } = setup();
    copy.ghosts.submit(ghostRun(95_000));
    copy.race.add(race(1));
    api.recordsReply = () => ({ ok: false, error: 'limited', retryAfterSec: 3600 });
    await sync.sync();
    expect(api.log).toEqual(['records', 'race 1', 'records', 'upload']);
    expect(sync.status).toBe('failed');
    expect(uploader.flush).toHaveBeenCalledTimes(1);
    expect(copy.ghosts.slot('coast', 'dry')?.best?.lapMs).toBe(95_000);
    expect(copy.race.unsent()).toEqual([]);
  });

  it('로그인이 풀렸으면(auth) 계정을 지우고 멈춘다 — 보내기에서든 받기에서든', async () => {
    const a = setup();
    a.copy.race.add(race(1));
    a.api.raceReply = () => ({ ok: false, error: 'auth' });
    await a.sync.sync();
    expect(a.api.log).toEqual(['records', 'race 1']);
    expect(a.account.id).toBeUndefined();

    const b = setup();
    b.api.recordsReply = () => ({ ok: false, error: 'auth' });
    await b.sync.sync();
    expect(b.api.log).toEqual(['records']);
    expect(b.account.id).toBeUndefined();
    expect(b.sync.status).toBe('idle');
  });

  it('답의 계정이 기억과 다르면(쿠키가 다른 계정 — 다른 탭의 로그인 기억 쓰기가 삼켜졌다) 답의 계정으로 바로잡고 멈춘다 — 이 사본에 합치지도, 판을 보내지도, 올리지도 않는다', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { copy, account, api, uploader, sync } = setup();
    copy.race.add(race(1));
    api.recordsReply = () => answer({ id: 8, nickname: '박GT' });
    await sync.sync();
    expect([account.id, account.nickname]).toEqual([8, '박GT']);
    expect(api.log).toEqual(['records']);
    expect(uploader.flush).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(copy.race.unsent().map((r) => r.id)).toEqual([uuid(1)]);
    expect(copy.race.stats().races).toBe(1);
    expect(copy.ghosts.slot('coast', 'dry')).toBeUndefined();
  });

  it('답을 기다리는 사이 로그인 상태가 바뀌었으면 답의 계정으로 덮지 않는다(더 새로 안 것을 지킨다)', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { account, api, uploader, sync } = setup();
    const reply = deferred<ApiResult<MyRecordsAnswer>>();
    api.recordsReply = () => reply.promise;
    const done = sync.sync();
    await vi.waitFor(() => expect(api.log).toEqual(['records']));
    account.clear();
    reply.resolve(answer({ id: 8, nickname: '박GT' }));
    await done;
    expect(account.id).toBeUndefined();
    expect(uploader.flush).not.toHaveBeenCalled();
  });

  it.each<[string, unknown]>([
    ['번호가 글자', { ...(answer() as { value: MyRecordsAnswer }).value, id: '7' }],
    ['빈 닉네임', { ...(answer() as { value: MyRecordsAnswer }).value, nickname: '' }],
    ['객체 아님', null],
  ])('답의 계정 꼴이 틀리면(%s) 경고하고 멈춘다 — failed, 계정은 그대로, 합치지도 보내지도 올리지도 않는다', async (_why, value) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { copy, account, api, uploader, sync } = setup();
    copy.race.add(race(1));
    api.recordsReply = () => ({ ok: true, value: value as MyRecordsAnswer });
    await sync.sync();
    expect(sync.status).toBe('failed');
    expect([account.id, account.nickname]).toEqual([7, '김GT']);
    expect(api.log).toEqual(['records']);
    expect(uploader.flush).not.toHaveBeenCalled();
    expect(copy.race.stats().races).toBe(1);
    expect(copy.ghosts.slot('coast', 'dry')).toBeUndefined();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(error).not.toHaveBeenCalled();
  });

  it('번호는 같고 닉네임만 다르면 닉네임을 바로잡고 이어 간다(같은 사본)', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { account, api, sync } = setup();
    api.recordsReply = () => answer({ nickname: '김GT2' });
    await sync.sync();
    expect([account.id, account.nickname]).toEqual([7, '김GT2']);
    expect(api.log).toEqual(['records', 'upload']);
    expect(sync.status).toBe('ready');
  });

  it('받은 뒤 보내기 전에 계정이 바뀌었으면 보내지도 올리지도 않는다(바뀐 계정의 로그인으로 보내지 않게)', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { copy, account, api, uploader, sync } = setup();
    copy.race.add(race(1));
    const reply = deferred<ApiResult<MyRecordsAnswer>>();
    api.recordsReply = () => reply.promise;
    const done = sync.sync();
    await vi.waitFor(() => expect(api.log).toEqual(['records']));
    account.clear();
    account.set({ id: 8, nickname: '박GT' });
    reply.resolve(answer());
    await done;
    expect(api.log).toEqual(['records']);
    expect(uploader.flush).not.toHaveBeenCalled();
    expect(copy.race.unsent().map((r) => r.id)).toEqual([uuid(1)]);
  });

  it('받는 사이 계정이 바뀌면 그 사본의 상태를 알리지 않는다 — 지금 상태는 idle', async () => {
    const { account, api, sync, statuses } = setup();
    const reply = deferred<ApiResult<MyRecordsAnswer>>();
    api.recordsReply = () => reply.promise;
    const done = sync.sync();
    await vi.waitFor(() => expect(api.log).toEqual(['records']));
    account.clear();
    account.set({ id: 8, nickname: '박GT' });
    reply.resolve(answer());
    await done;
    expect(statuses).toEqual(['loading']);
    expect(sync.status).toBe('idle');
  });

  it('답의 꼴이 틀려 사본이 받지 않으면 failed(받은 쪽 사본은 합친다)', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { copy, api, sync } = setup();
    api.recordsReply = () => answer({ challenge: 'x' as unknown as MyChallengeRow[] });
    await sync.sync();
    expect(sync.status).toBe('failed');
    expect(copy.ghosts.slot('coast', 'dry')).toBeUndefined();
    expect(copy.race.stats().races).toBe(3);
  });

  it('답을 기다리는 사이 보낸 판은 답에 들었는지 모르니 남긴다 — 요청 표는 요청 전에 받는다', async () => {
    const { copy, api, sync } = setup();
    const reply = deferred<ApiResult<MyRecordsAnswer>>();
    api.recordsReply = () => reply.promise;
    const done = sync.sync();
    await vi.waitFor(() => expect(api.log).toEqual(['records']));
    copy.race.add(race(5));
    copy.race.markSent(uuid(5)); // 다른 길(다른 탭)이 그사이 보냈다
    reply.resolve(answer({ race: [row(3)] }));
    await done;
    expect(copy.race.stats().races).toBe(4);
  });
});

describe('RecordSync.sync — 한 번에 하나', () => {
  it('도는 동안 여러 번 불러도 겹치지 않고 끝난 뒤 한 번만 더 돈다 — 그 약속들은 다시 돈 것까지 끝나야 풀린다', async () => {
    const { api, sync } = setup();
    const replies = [deferred<ApiResult<MyRecordsAnswer>>(), deferred<ApiResult<MyRecordsAnswer>>()];
    let n = 0;
    api.recordsReply = () => replies[n++]!.promise;
    const first = sync.sync();
    await vi.waitFor(() => expect(api.log).toEqual(['records']));
    let laterDone = false;
    const later = Promise.all([sync.sync(), sync.sync()]).then(() => (laterDone = true));
    replies[0]!.resolve(answer());
    await vi.waitFor(() => expect(api.log).toEqual(['records', 'upload', 'records']));
    expect(laterDone).toBe(false);
    replies[1]!.resolve(answer());
    await Promise.all([first, later]);
    expect(api.log).toEqual(['records', 'upload', 'records', 'upload']);
    expect(api.maxFlying).toBe(1);
  });

  it('상태를 받는 쪽이 던져도 이어 간다 — ready · 올리기 · sync는 풀린다', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { uploader, sync, statuses } = setup();
    sync.subscribe(() => {
      throw new Error('화면 버그');
    });
    await expect(sync.sync()).resolves.toBeUndefined();
    expect(statuses).toEqual(['loading', 'ready']);
    expect(sync.status).toBe('ready');
    expect(uploader.flush).toHaveBeenCalledTimes(1);
    expect(error).toHaveBeenCalledTimes(2);
  });

  it('「받는 중」을 받는 쪽이 그 안에서 sync를 불러도 겹쳐 돌지 않고 끝난 뒤 한 번 더 돈다', async () => {
    const { api, sync } = setup();
    let inner: Promise<void> | undefined;
    sync.subscribe((s) => {
      if (s === 'loading' && !inner) inner = sync.sync();
    });
    await sync.sync();
    await inner;
    expect(api.log).toEqual(['records', 'upload', 'records', 'upload']);
    expect(api.maxFlying).toBe(1);
  });

  it('예상 못 한 오류가 나도 던지지 않고 failed — 다음 동기화는 다시 돈다', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { api, sync } = setup();
    api.recordsReply = () => {
      throw new Error('버그');
    };
    await expect(sync.sync()).resolves.toBeUndefined();
    expect(sync.status).toBe('failed');
    expect(error).toHaveBeenCalledTimes(1);
    api.recordsReply = () => answer();
    await sync.sync();
    expect(sync.status).toBe('ready');
  });
});

describe('RecordSync.raceFinished — 레이스 결승', () => {
  it('로그인 전이면 아무것도 하지 않는다', async () => {
    const { copy, api, sync } = setup(false);
    await sync.raceFinished(finished);
    expect(api.log).toEqual([]);
    expect(copy.race.stats().races).toBe(0);
  });

  it('로그인했으면 판 결과(번호 UUID · 1위면 우승 · km)를 사본에 남기고 보낸다 — 이미 받은 사본이면 다시 받지 않는다', async () => {
    const { copy, api, sync } = setup();
    await sync.sync();
    api.log.length = 0;
    await sync.raceFinished(finished);
    expect(api.log).toEqual(['race new']);
    const sent = api.sent[0]!;
    expect(sent.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(sent).toEqual({ id: sent.id, trackId: 'city', carId: 'bmw-m4-csl', timeOfDay: 'night', weather: 'rain', bestLapMs: 91_234.5, won: true, distanceKm: 12.345 });
    expect(copy.race.unsent()).toEqual([]);
    expect(copy.race.stats().races).toBe(4);
  });

  it('crypto.randomUUID가 없는 출처(LAN http 개발 서버)에서도 판 번호(UUID v4 소문자)를 지어 보낸다', async () => {
    const real = globalThis.crypto;
    vi.stubGlobal('crypto', { getRandomValues: <T extends ArrayBufferView>(a: T): T => real.getRandomValues(a as never) });
    const { api, sync } = setup();
    await sync.sync();
    await sync.raceFinished(finished);
    await sync.raceFinished(finished);
    const [a, b] = api.sent.map((r) => r.id);
    expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(b).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(a).not.toBe(b);
  });

  it('Game의 결승 요약(RaceSummary)을 그대로 넘길 수 있다', () => {
    expectTypeOf<RaceSummary>().toExtend<Parameters<RecordSync['raceFinished']>[0]>();
  });

  it('완주 랩이 없으면 bestLapMs null · 1위가 아니면 우승 아님', async () => {
    const { api, sync } = setup();
    await sync.sync();
    const { bestLapMs: _, ...noLap } = finished;
    await sync.raceFinished({ ...noLap, position: 3 });
    expect(api.sent[0]).toMatchObject({ bestLapMs: null, won: false });
  });

  it('아직 받지 못했거나 지난 받기가 실패했으면 결승 때 다시 받는다(다음 계기)', async () => {
    const { copy, api, sync } = setup();
    const server = api.recordsReply;
    api.recordsReply = () => ({ ok: false, error: 'server', detail: 'server' });
    await sync.sync();
    api.recordsReply = server;
    api.log.length = 0;
    await sync.raceFinished(finished);
    expect(api.log).toEqual(['records', 'race new', 'records', 'upload']);
    expect(sync.status).toBe('ready');
    expect(copy.race.stats().races).toBe(4);
  });

  it('받는 중에 결승하면 겹쳐 보내지 않고 받기가 끝난 뒤 보낸다(같은 차례 안 — 올리기 전) — 다음 답에 든 그 판은 두 번 세지 않는다', async () => {
    const { copy, api, sync } = setup();
    const reply = api.holdRecords();
    const loading = sync.sync();
    await vi.waitFor(() => expect(api.log).toEqual(['records']));
    const racing = sync.raceFinished(finished);
    expect(copy.race.stats().races).toBe(1);
    reply.resolve(answer({ race: [row(3)] }));
    await Promise.all([loading, racing]);
    expect(api.log).toEqual(['records', 'race new', 'records', 'upload']);
    expect(api.maxFlying).toBe(1);
    expect(copy.race.stats().races).toBe(4);
  });
});
