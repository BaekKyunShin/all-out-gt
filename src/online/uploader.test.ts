import { afterEach, describe, expect, it, vi } from 'vitest';
import { toBase64 } from '../core/base64';
import type { GhostEntry, GhostStore, PendingUpload } from '../save/ghostStore';
import { STILL_MOTION, testGhosts } from '../save/ghostTestKit';
import { MemStorage } from '../save/storageTestKit';
import { encodeInputs } from '../sim/race/ghostCodec';
import type { InputLog } from '../sim/race/ghostTypes';
import { SIM_VERSION } from '../sim/version';
import { AccountState } from './account';
import type { Api, ApiFailure, ApiResult } from './api';
import type { Submission } from './submission';
import type { SubmitAnswer } from './types';
import type { RankState } from './types';
import { Uploader, submissionOf, uploadKey } from './uploader';

/** 사람이 키보드로 낸 것 같은 작은 조작 기록(첫 변화 0틱, 값 0/1·−1/0/1). ticks로 서로 다른 판을 만든다. */
const keyboardLog = (over: Partial<InputLog> = {}): InputLog => ({
  ticks: 1200,
  changes: [
    { tick: 0, throttle: 1, brake: 0, steer: 0, handbrake: false, nitro: false, steerMode: 'keyboard' },
    { tick: 600, throttle: 0, brake: 1, steer: -1, handbrake: true, nitro: true, steerMode: 'keyboard' },
  ],
  recovers: [300],
  ...over,
});
const inputsOf = (log: InputLog): string => toBase64(encodeInputs(log));
const INPUTS = inputsOf(keyboardLog());

const run = (lapMs: number, over: Partial<GhostEntry> = {}): GhostEntry => ({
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
  date: '2026-12-12T00:00:00.000Z',
  motion: STILL_MOTION,
  inputs: INPUTS,
  marks: '',
  ...over,
});

/** 성공 답에서 「서버 랩 = 보낸 브라우저 랩」(가짜 서버가 채운다 — 결정론이 맞을 때). */
const SAME_LAP = -1;
const ranked = (rank: number, total = 100, prevRank?: number, lapMs = SAME_LAP): ApiResult<SubmitAnswer> => ({
  ok: true,
  value: { lapMs, improved: true, rank, total, ...(prevRank === undefined ? {} : { prevRank }) },
});
const fail = (error: ApiFailure, more: { retryAfterSec?: number; detail?: string } = {}): ApiResult<SubmitAnswer> => ({ ok: false, error, ...more });

interface Call {
  body: Submission;
  /** 실은 계정 번호(x-aog-account). */
  account: number;
  answer: (r: ApiResult<SubmitAnswer>) => void;
}

/**
 * submit만 있는 가짜 서버: 부른 차례대로 calls에 쌓이고, answer로 손수 답한다(auto를 두면 바로 그 답).
 * 성공 답의 랩이 SAME_LAP이면 보낸 브라우저 랩(clientLapMs)으로 채운다.
 */
function fakeServer(): { api: Pick<Api, 'submit'>; calls: Call[]; auto: ((s: Submission) => ApiResult<SubmitAnswer>) | undefined } {
  const server = {
    calls: [] as Call[],
    auto: undefined as ((s: Submission) => ApiResult<SubmitAnswer>) | undefined,
    api: {
      submit: (body: Submission, account: number) =>
        new Promise<ApiResult<SubmitAnswer>>((resolve) => {
          const answer = (r: ApiResult<SubmitAnswer>): void =>
            resolve(r.ok && r.value.lapMs === SAME_LAP ? { ok: true, value: { ...r.value, lapMs: body.clientLapMs! } } : r);
          server.calls.push({ body, account, answer });
          if (server.auto) answer(server.auto(body));
        }),
    },
  };
  return server;
}

/** 진짜 저장소(메모리)·계정(메모리)·가짜 서버. nickname이 null이면 로그인 전. */
function setup(nickname: string | null = '김GT') {
  const store = testGhosts(new MemStorage());
  const account = new AccountState(null);
  if (nickname !== null) account.set({ id: 1, nickname });
  const server = fakeServer();
  const uploader = new Uploader(server.api, () => store, account);
  const seen: [string, RankState][] = [];
  uploader.onRank((key, state) => seen.push([key, state]));
  return { store, account, server, uploader, seen };
}

/** 계정마다 사본(갑 = 1번 · 을 = 2번 — 올리기는 지금 로그인한 계정의 사본을 쓴다)·가짜 서버. 갑으로 로그인해 둔다. */
function perAccount() {
  const copies = new Map([
    [1, testGhosts(new MemStorage())],
    [2, testGhosts(new MemStorage())],
  ]);
  const account = new AccountState(null);
  account.set({ id: 1, nickname: '갑' });
  const server = fakeServer();
  const uploader = new Uploader(server.api, () => (account.id === undefined ? undefined : copies.get(account.id)), account);
  return { a: copies.get(1)!, b: copies.get(2)!, account, server, uploader };
}

/** 저장소에 한 판을 내고 결승 직후처럼 afterFinish를 부른다(그 판을 낸 사본 = store). */
function finish(store: GhostStore, uploader: Uploader, e: GhostEntry) {
  store.submit(e);
  return uploader.afterFinish(e, store);
}

/** 그 판의 차별 최고 올림 상태. */
const upload = (store: GhostStore, e: Pick<GhostEntry, 'trackId' | 'surface' | 'carId'>) => store.slot(e.trackId, e.surface)?.cars[e.carId]?.upload;

/** 걸려 있는 Promise들이 다 돌게 한 번 쉰다. */
const settle = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

afterEach(() => {
  vi.restoreAllMocks();
});

describe('uploadKey · submissionOf', () => {
  it('판 열쇠는 결승 기록과 저장소의 올릴 차례 항목에서 같다', () => {
    const { store } = setup();
    const e = run(90000);
    store.submit(e);
    const [p] = store.pending(SIM_VERSION);
    expect(uploadKey(p!)).toBe(uploadKey(e));
  });

  it('트랙·노면·차·시각이 하나라도 다르면 열쇠가 다르다', () => {
    const keys = [
      run(90000),
      run(90000, { trackId: 'city' }),
      run(90000, { surface: 'wet' }),
      run(90000, { carId: 'porsche-911-gt3-rs' }),
      run(90000.5),
    ].map(uploadKey);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('제출 모양: 칸·보조·물리 버전·조작 기록 + 브라우저 랩(움직임·표지·날짜는 보내지 않는다)', () => {
    expect(submissionOf(run(90123.25, { assists: 2 }))).toEqual({
      trackId: 'coast',
      surface: 'dry',
      carId: 'mazda-rx7',
      assists: 2,
      sim: SIM_VERSION,
      inputs: INPUTS,
      clientLapMs: 90123.25,
    });
  });
});

describe('afterFinish — 올릴 판인지', () => {
  it.each<[string, (store: GhostStore) => GhostEntry | undefined]>([
    ['기록이 없음(결과를 못 냄)', () => undefined],
    [
      '이 차로는 더 빠른 기록이 있음',
      (store) => {
        store.submit(run(80000));
        const e = run(90000);
        store.submit(e);
        return e;
      },
    ],
    [
      '자동 주행 판(조작 기록 없음)',
      (store) => {
        const e = run(90000, { inputs: '' });
        store.submit(e);
        return e;
      },
    ],
    [
      '다른 물리 버전',
      (store) => {
        const e = run(90000, { sim: SIM_VERSION + 1 });
        store.submit(e);
        return e;
      },
    ],
    ['저장소가 받지 않은 판(모양이 틀림 — submit이 던짐)', () => run(90000, { motion: 'AAAA' })],
    [
      '이미 올린 판',
      (store) => {
        const e = run(90000);
        store.submit(e);
        store.markUpload(e, 'done');
        return e;
      },
    ],
  ])('%s → undefined(순위 줄 없음), 요청하지 않는다', async (_why, make) => {
    const { store, server, uploader } = setup();
    const e = make(store);
    expect(uploader.afterFinish(e, store)).toBeUndefined();
    await settle();
    expect(server.calls).toHaveLength(0);
  });

  it('로그인 전이면(달리는 사이 로그아웃) 요청 없이 failed — 저장소에 올릴 차례로 남는다', async () => {
    const { store, server, uploader, seen } = setup(null);
    const e = run(90000);
    const r = finish(store, uploader, e);
    expect(r?.state).toEqual({ kind: 'failed' });
    await expect(r?.done).resolves.toEqual({ kind: 'failed' });
    await settle();
    expect(server.calls).toHaveLength(0);
    expect(store.pending(SIM_VERSION).map(uploadKey)).toEqual([uploadKey(e)]);
    expect(seen).toEqual([]);
  });

  it('물리를 고친 뒤: 그 차의 옛 물리 최고(70.000)보다 느려도 지금 물리의 첫 판(71.000)은 올린다', async () => {
    const { store, server, uploader, seen } = setup();
    store.submit(run(70000, { sim: SIM_VERSION - 1, inputs: inputsOf(keyboardLog({ ticks: 1100 })) }));
    server.auto = () => ranked(1, 1);
    const e = run(71000);
    const r = finish(store, uploader, e);
    expect(r?.state).toEqual({ kind: 'pending' });
    await expect(r?.done).resolves.toEqual({ kind: 'rank', rank: 1, total: 1, lapMs: 71000 });
    expect(server.calls.map((c) => c.body)).toEqual([submissionOf(e)]);
    expect(upload(store, e)).toBe('done');
    expect(seen).toEqual([[uploadKey(e), { kind: 'rank', rank: 1, total: 1, lapMs: 71000 }]]);
  });

  it('물리를 고친 뒤 로그인 전에(달리는 사이 로그아웃) 낸 지금 물리의 판은 올릴 차례로 남아 로그인 뒤 flush가 올린다', async () => {
    const { store, account, server, uploader } = setup(null);
    store.submit(run(70000, { sim: SIM_VERSION - 1, inputs: inputsOf(keyboardLog({ ticks: 1100 })) }));
    const e = run(71000);
    expect(finish(store, uploader, e)?.state).toEqual({ kind: 'failed' });
    account.set({ id: 1, nickname: '김GT' });
    server.auto = () => ranked(1, 1);
    await uploader.flush();
    expect(server.calls.map((c) => c.body)).toEqual([submissionOf(e)]);
  });

  it('지금 계정 사본이 없으면 flush는 요청하지 않는다', async () => {
    const store = testGhosts(new MemStorage());
    const account = new AccountState(null);
    account.set({ id: 1, nickname: '김GT' });
    const server = fakeServer();
    const uploader = new Uploader(server.api, () => undefined, account);
    store.submit(run(90000));
    await uploader.flush();
    expect(server.calls).toHaveLength(0);
  });

  it.each<[string, (account: AccountState) => void]>([
    ['로그아웃', (account) => account.clear()],
    ['다른 계정으로 로그인', (account) => account.set({ id: 2, nickname: '을' })],
  ])('판을 낸 사본이 결승 때 지금 계정 사본이 아니면(달리는 사이 %s) 요청 없이 failed — 그 사본에 남아 그 계정으로 돌아오면 올린다', async (_why, change) => {
    const { a, b, account, server, uploader } = perAccount();
    const e = run(90000);
    a.submit(e);
    change(account);
    const r = uploader.afterFinish(e, a);
    expect(r?.state).toEqual({ kind: 'failed' });
    await expect(r?.done).resolves.toEqual({ kind: 'failed' });
    expect(server.calls).toHaveLength(0);
    expect(a.pending(SIM_VERSION).map(uploadKey)).toEqual([uploadKey(e)]);
    expect(b.pending(SIM_VERSION)).toEqual([]);
    account.set({ id: 1, nickname: '갑' });
    server.auto = () => ranked(1);
    await uploader.flush();
    expect(server.calls.map((c) => c.body)).toEqual([submissionOf(e)]);
  });

  it('첫 기록이 아니어도 이 차로는 가장 빠르면 올린다', () => {
    const { store, server, uploader } = setup();
    store.submit(run(85000, { carId: 'porsche-911-gt3-rs' }));
    server.auto = () => ranked(1);
    expect(finish(store, uploader, run(90000))?.state).toEqual({ kind: 'pending' });
  });
});

describe('afterFinish — 서버 답', () => {
  it('성공: pending 다음 순위, 올림으로 표시한다 — 보낸 몸통은 submissionOf 그대로', async () => {
    const { store, server, uploader, seen } = setup();
    const e = run(90000);
    const r = finish(store, uploader, e);
    expect(r?.state).toEqual({ kind: 'pending' });
    await settle();
    expect(server.calls.map((c) => c.body)).toEqual([submissionOf(e)]);
    expect(upload(store, e)).toBe('pending');
    server.calls[0]!.answer(ranked(12, 340, 37));
    await expect(r?.done).resolves.toEqual({ kind: 'rank', rank: 12, prevRank: 37, total: 340, lapMs: 90000 });
    expect(upload(store, e)).toBe('done');
    expect(store.pending(SIM_VERSION)).toEqual([]);
    expect(seen).toEqual([[uploadKey(e), { kind: 'rank', rank: 12, prevRank: 37, total: 340, lapMs: 90000 }]]);
  });

  it('이 코스에 처음 오른 기록이면 이전 순위 없이', async () => {
    const { store, server, uploader } = setup();
    server.auto = () => ranked(12, 340);
    const done = await finish(store, uploader, run(90000))!.done;
    expect(done).toEqual({ kind: 'rank', rank: 12, total: 340, lapMs: 90000 });
    expect(done).not.toHaveProperty('prevRank');
  });

  it('순위의 랩은 서버가 다시 달린 랩 — 같으면 조용히', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { store, server, uploader } = setup();
    server.auto = () => ranked(3);
    await expect(finish(store, uploader, run(90123.5))!.done).resolves.toMatchObject({ kind: 'rank', lapMs: 90123.5 });
    expect(warn).not.toHaveBeenCalled();
  });

  it('서버 랩이 브라우저 랩과 다르면 서버 값을 쓰고 경고 한 줄(랩 둘과 칸·차만 — 조작 기록은 남기지 않는다)', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { store, server, uploader } = setup();
    server.auto = () => ranked(3, 100, undefined, 90008.25);
    const e = run(90000);
    await expect(finish(store, uploader, e)!.done).resolves.toEqual({ kind: 'rank', rank: 3, total: 100, lapMs: 90008.25 });
    expect(upload(store, e)).toBe('done');
    expect(warn).toHaveBeenCalledTimes(1);
    const logged = JSON.stringify(warn.mock.calls[0]);
    for (const v of ['coast', 'dry', 'mazda-rx7', '90000', '90008.25']) expect(logged).toContain(v);
    expect(logged).not.toContain(INPUTS);
  });

  it('검증 실패(rejected): 거절로 표시해 다시 올리지 않는다', async () => {
    const { store, server, uploader } = setup();
    server.auto = () => fail('rejected', { detail: 'unfinished' });
    const e = run(90000);
    await expect(finish(store, uploader, e)!.done).resolves.toEqual({ kind: 'rejected' });
    expect(upload(store, e)).toBe('rejected');
    expect(store.pending(SIM_VERSION)).toEqual([]);
  });

  it('auth(로그인이 풀림): 계정을 지우고 failed — 기록은 올릴 차례로 남는다(다시 로그인하면 올린다)', async () => {
    const { store, account, server, uploader } = setup();
    server.auto = () => fail('auth');
    const e = run(90000);
    await expect(finish(store, uploader, e)!.done).resolves.toEqual({ kind: 'failed' });
    expect(account.nickname).toBeUndefined();
    expect(upload(store, e)).toBe('pending');
  });

  it('판마다 지금 계정 번호를 싣는다 — 서버가 쿠키의 계정과 다르다고 하면(409 account — 다른 탭이 방금 다른 계정으로 로그인) failed: 계정은 그대로(바로잡기는 다음 받기), 기록은 올릴 차례로 남는다', async () => {
    const { store, account, server, uploader } = setup();
    server.auto = () => fail('account');
    const e = run(90000);
    await expect(finish(store, uploader, e)!.done).resolves.toEqual({ kind: 'failed' });
    expect(server.calls.map((c) => c.account)).toEqual([1]);
    expect(account.id).toBe(1);
    expect(upload(store, e)).toBe('pending');
  });

  it('version(새 버전): 그대로 남긴다', async () => {
    const { store, account, server, uploader } = setup();
    server.auto = () => fail('version');
    const e = run(90000);
    await expect(finish(store, uploader, e)!.done).resolves.toEqual({ kind: 'version' });
    expect(upload(store, e)).toBe('pending');
    expect(account.nickname).toBe('김GT');
  });

  it.each<[string, ApiResult<SubmitAnswer>]>([
    ['인터넷 끊김', fail('offline')],
    ['서버 오류', fail('server', { detail: 'http 503' })],
    ['한도(429 + Retry-After)', fail('limited', { retryAfterSec: 60 })],
    ['몸통 상한(413 → server)', fail('server', { detail: 'size' })],
    ['화면용 실패가 잘못 옴(taken)', fail('taken')],
  ])('%s → failed, 올릴 차례로 남겨 다음에 다시', async (_why, answer) => {
    const { store, account, server, uploader } = setup();
    server.auto = () => answer;
    const e = run(90000);
    await expect(finish(store, uploader, e)!.done).resolves.toEqual({ kind: 'failed' });
    expect(upload(store, e)).toBe('pending');
    expect(store.pending(SIM_VERSION).map(uploadKey)).toEqual([uploadKey(e)]);
    expect(account.nickname).toBe('김GT');
  });

  it('부르다 예외가 나도(우리 쪽 버그) done은 failed로 끝난다', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const store = testGhosts(new MemStorage());
    const account = new AccountState(null);
    account.set({ id: 1, nickname: '김GT' });
    const uploader = new Uploader({ submit: () => Promise.reject(new Error('버그')) }, () => store, account);
    const e = run(90000);
    store.submit(e);
    await expect(uploader.afterFinish(e, store)!.done).resolves.toEqual({ kind: 'failed' });
    expect(upload(store, e)).toBe('pending');
    expect(error).toHaveBeenCalled();
  });
});

describe('이 기기에서 먼저 검사(서버와 같은 규칙) — 걸리면 요청 없이 거절', () => {
  it.each<[string, string]>([
    ['키보드가 아닌 조향 방식', inputsOf(keyboardLog({ changes: [{ tick: 0, throttle: 1, brake: 0, steer: 0.4, handbrake: false, nitro: false, steerMode: 'analog' }] }))],
    ['키보드로 낼 수 없는 값', inputsOf(keyboardLog({ changes: [{ tick: 0, throttle: 0.5, brake: 0, steer: 0, handbrake: false, nitro: false, steerMode: 'keyboard' }] }))],
    ['첫 변화가 0틱이 아님', inputsOf(keyboardLog({ changes: [{ tick: 5, throttle: 1, brake: 0, steer: 0, handbrake: false, nitro: false, steerMode: 'keyboard' }] }))],
    ['바로 앞과 같은 변화', inputsOf(keyboardLog({ changes: [keyboardLog().changes[0]!, { ...keyboardLog().changes[0]!, tick: 9 }] }))],
    ['base64가 아님', '!!!'],
    ['풀리지 않는 바이트(너무 짧음)', 'AAAA'],
    ['뒤에 군더더기 바이트', toBase64(new Uint8Array([...encodeInputs(keyboardLog()), 0]))],
  ])('%s', async (_why, inputs) => {
    const { store, server, uploader, seen } = setup();
    const e = run(90000, { inputs });
    const r = finish(store, uploader, e);
    expect(r?.state).toEqual({ kind: 'pending' });
    await expect(r?.done).resolves.toEqual({ kind: 'rejected' });
    expect(server.calls).toHaveLength(0);
    expect(upload(store, e)).toBe('rejected');
    expect(seen).toEqual([[uploadKey(e), { kind: 'rejected' }]]);
  });

  it('flush도 걸리는 기록은 보내지 않고 거절로 표시한 뒤 다음 기록으로 간다', async () => {
    const { store, server, uploader } = setup();
    const bad = run(90000, { carId: 'audi-r8', inputs: 'AAAA' });
    const good = run(91000);
    store.submit(bad);
    store.submit(good);
    server.auto = () => ranked(3);
    await uploader.flush();
    expect(server.calls.map((c) => c.body.carId)).toEqual(['mazda-rx7']);
    expect(upload(store, bad)).toBe('rejected');
    expect(upload(store, good)).toBe('done');
  });
});

describe('flush — 못 올린 기록을 차례로', () => {
  /** 칸·차 순으로 셋: city:dry/mazda, coast:dry/mazda, coast:dry/porsche. */
  function three(store: GhostStore): GhostEntry[] {
    const es = [run(92000, { trackId: 'city' }), run(91000), run(90000, { carId: 'porsche-911-gt3-rs' })];
    for (const e of es) store.submit(e);
    return es;
  }

  it('로그인 전이면 아무것도 안 한다', async () => {
    const { store, server, uploader } = setup(null);
    three(store);
    await uploader.flush();
    expect(server.calls).toHaveLength(0);
    expect(store.pending(SIM_VERSION)).toHaveLength(3);
  });

  it('한 번에 하나씩, 칸·차 순으로 — 앞 답이 오기 전에 다음을 보내지 않는다', async () => {
    const { store, server, uploader, seen } = setup();
    const es = three(store);
    const done = uploader.flush();
    for (let i = 0; i < 3; i++) {
      await settle();
      expect(server.calls).toHaveLength(i + 1);
      expect(server.calls[i]!.body).toEqual(submissionOf(es[i]!));
      server.calls[i]!.answer(ranked(i + 1));
    }
    await done;
    expect(server.calls).toHaveLength(3);
    expect(es.map((e) => upload(store, e))).toEqual(['done', 'done', 'done']);
    expect(seen.map(([k]) => k)).toEqual(es.map(uploadKey));
  });

  it('거절은 표시하고 다음으로 간다', async () => {
    const { store, server, uploader } = setup();
    const es = three(store);
    server.auto = (s) => (s.trackId === 'city' ? fail('rejected') : ranked(1));
    await uploader.flush();
    expect(server.calls).toHaveLength(3);
    expect(es.map((e) => upload(store, e))).toEqual(['rejected', 'done', 'done']);
  });

  it.each<[string, ApiResult<SubmitAnswer>, RankState]>([
    ['인터넷 끊김', fail('offline'), { kind: 'failed' }],
    ['한도(429)', fail('limited', { retryAfterSec: 30 }), { kind: 'failed' }],
    ['새 버전', fail('version'), { kind: 'version' }],
    ['로그인이 풀림', fail('auth'), { kind: 'failed' }],
  ])('%s이면 거기서 멈춘다 — 남은 것은 올릴 차례 그대로', async (_why, answer, state) => {
    const { store, server, uploader, seen } = setup();
    const es = three(store);
    server.auto = (s) => (s.carId === 'mazda-rx7' && s.trackId === 'coast' ? answer : ranked(1));
    await uploader.flush();
    expect(server.calls.map((c) => c.body)).toEqual([submissionOf(es[0]!), submissionOf(es[1]!)]);
    expect(es.map((e) => upload(store, e))).toEqual(['done', 'pending', 'pending']);
    expect(seen.at(-1)).toEqual([uploadKey(es[1]!), state]);
  });

  it('이미 도는 중이면 같은 Promise(동시에 두 번 돌지 않는다)', async () => {
    const { store, server, uploader } = setup();
    three(store);
    const first = uploader.flush();
    expect(uploader.flush()).toBe(first);
    await settle();
    expect(server.calls).toHaveLength(1);
    server.auto = () => ranked(1);
    server.calls[0]!.answer(ranked(1));
    await first;
    expect(server.calls).toHaveLength(3);
  });

  it('끝난 뒤에 다시 부르면 새로 돈다(남은 것이 있으면)', async () => {
    const { store, server, uploader } = setup();
    three(store);
    server.auto = () => fail('offline');
    await uploader.flush();
    expect(server.calls).toHaveLength(1);
    server.auto = () => ranked(1);
    await uploader.flush();
    expect(server.calls).toHaveLength(4);
    expect(store.pending(SIM_VERSION)).toEqual([]);
  });

  it('도중에 로그아웃하면 멈춘다', async () => {
    const { store, account, server, uploader } = setup();
    three(store);
    const done = uploader.flush();
    await settle();
    account.clear();
    server.calls[0]!.answer(ranked(1));
    await done;
    expect(server.calls).toHaveLength(1);
    expect(store.pending(SIM_VERSION)).toHaveLength(2);
  });

  it('도중에 다른 계정으로 바뀌면 그 계정 사본의 판을 이어 올린다(올림 상태는 사본마다) — 그때 부른 flush도 같은 Promise', async () => {
    const { a, b, account, server, uploader } = perAccount();
    const es = three(a);
    const other = run(88000, { carId: 'bmw-m4' });
    b.submit(other);
    const first = uploader.flush();
    await settle();
    account.clear();
    account.set({ id: 2, nickname: '을' });
    expect(uploader.flush()).toBe(first);
    server.auto = () => ranked(1);
    server.calls[0]!.answer(ranked(1));
    await first;
    expect(server.calls.map((c) => c.body)).toEqual([submissionOf(es[0]!), submissionOf(other)]);
    // 판마다 그 판의 사본의 계정 번호(갑 1 · 을 2)
    expect(server.calls.map((c) => c.account)).toEqual([1, 2]);
    // 날아가던 판의 답은 그 판의 사본(갑)에, 갑의 남은 판은 갑으로 다시 로그인할 때까지 올릴 차례로
    expect(upload(a, es[0]!)).toBe('done');
    expect(a.pending(SIM_VERSION).map(uploadKey)).toEqual([es[1]!, es[2]!].map(uploadKey));
    expect(b.pending(SIM_VERSION)).toEqual([]);
  });

  it('계정이 다르다는 답(409 account)이면 멈춘다 — 남은 판은 보내지 않고 모두 올릴 차례로', async () => {
    const { store, server, uploader } = setup();
    const es = three(store);
    server.auto = () => fail('account');
    await uploader.flush();
    expect(server.calls).toHaveLength(1);
    expect(store.pending(SIM_VERSION).map(uploadKey)).toEqual(es.map(uploadKey));
  });

  it('도는 중에 또 불리면 멈춘 뒤 한 번 더 돈다(실패로 멈췄어도) — 다시 도는 동안 안 불리면 거기까지', async () => {
    const { store, server, uploader } = setup();
    const es = three(store);
    const first = uploader.flush();
    await settle();
    expect(uploader.flush()).toBe(first);
    server.calls[0]!.answer(fail('offline'));
    await settle();
    // 첫 차례는 실패로 멈췄고, 흡수된 부름 때문에 처음부터 한 번 더
    expect(server.calls.map((c) => c.body)).toEqual([submissionOf(es[0]!), submissionOf(es[0]!)]);
    server.calls[1]!.answer(fail('offline'));
    await first;
    expect(server.calls).toHaveLength(2);
    expect(store.pending(SIM_VERSION)).toHaveLength(3);
  });

  it('매번 저장소를 다시 읽는다 — 그사이 다른 탭이 올린 것은 보내지 않는다', async () => {
    const { store, server, uploader } = setup();
    const es = three(store);
    const done = uploader.flush();
    await settle();
    // 첫 기록이 날아가는 동안 다른 탭이 셋째를 올렸다
    store.markUpload(es[2]!, 'done');
    server.auto = () => ranked(1);
    server.calls[0]!.answer(ranked(1));
    await done;
    expect(server.calls.map((c) => c.body.carId)).toEqual(['mazda-rx7', 'mazda-rx7']);
  });

  it('매번 저장소를 다시 읽는다 — 그사이 더 빠른 판이 들어오면 그 판을 올린다', async () => {
    const { store, server, uploader } = setup();
    const es = three(store);
    const done = uploader.flush();
    await settle();
    const faster = run(85000, { carId: 'porsche-911-gt3-rs', inputs: inputsOf(keyboardLog({ ticks: 1100 })) });
    store.submit(faster);
    server.auto = () => ranked(1);
    server.calls[0]!.answer(ranked(1));
    await done;
    expect(server.calls.map((c) => c.body)).toEqual([submissionOf(es[0]!), submissionOf(es[1]!), submissionOf(faster)]);
  });

  it('올림 표시가 남지 않아도 한 번 돈 동안 같은 판을 다시 고르지 않는다', async () => {
    const p = (carId: string): PendingUpload => ({ trackId: 'coast', surface: 'dry', carId, lapMs: 90000, sim: SIM_VERSION, assists: 0, inputs: INPUTS, upload: 'pending' });
    const items = [p('a'), p('b')];
    const account = new AccountState(null);
    account.set({ id: 1, nickname: '김GT' });
    const server = fakeServer();
    // 같은 판을 거듭 고르면 끝없이 돌지 않게 몇 번 뒤에는 실패로 멈춘다(그래도 시험은 요청 수로 걸린다)
    server.auto = () => (server.calls.length > 4 ? fail('offline') : ranked(1));
    const uploader = new Uploader(server.api, () => ({ pending: () => items.map((i) => ({ ...i })), markUpload: () => {} }), account);
    await uploader.flush();
    expect(server.calls.map((c) => c.body.carId)).toEqual(['a', 'b']);
  });

  it('던지지 않는다 — 알림을 받는 쪽이 던져도 끝까지 돈다', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { store, server, uploader } = setup();
    three(store);
    uploader.onRank(() => {
      throw new Error('화면 버그');
    });
    server.auto = () => ranked(1);
    await expect(uploader.flush()).resolves.toBeUndefined();
    expect(server.calls).toHaveLength(3);
    expect(error).toHaveBeenCalled();
  });

  it('던지지 않는다 — 저장소가 던지면 거기서 멈춘다', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const account = new AccountState(null);
    account.set({ id: 1, nickname: '김GT' });
    const server = fakeServer();
    const uploader = new Uploader(
      server.api,
      () => ({
        pending: () => {
          throw new Error('버그');
        },
        markUpload: () => {},
      }),
      account,
    );
    await expect(uploader.flush()).resolves.toBeUndefined();
    expect(error).toHaveBeenCalled();
    // 멈춘 뒤 다시 부를 수 있다
    await expect(uploader.flush()).resolves.toBeUndefined();
  });
});

describe('onRank — 결과 판의 판이 나중에 올라가면', () => {
  it('달리는 사이 로그아웃한 결승 → failed, 다시 로그인한 뒤 flush → 그 판 열쇠로 순위가 온다', async () => {
    const { store, account, server, uploader, seen } = setup(null);
    const e = run(90000);
    expect(finish(store, uploader, e)?.state).toEqual({ kind: 'failed' });
    account.set({ id: 1, nickname: '김GT' });
    server.auto = () => ranked(12, 50);
    await uploader.flush();
    expect(seen).toEqual([[uploadKey(e), { kind: 'rank', rank: 12, total: 50, lapMs: 90000 }]]);
    expect(upload(store, e)).toBe('done');
  });

  it('달리는 사이 로그아웃한 결승 + 칸·차 순으로 앞선 판이 실패해도, 다시 로그인한 뒤 flush(결과 판의 판)가 그 판을 먼저 올려 순위가 온다', async () => {
    const { store, account, server, uploader, seen } = setup(null);
    const older = run(91000, { trackId: 'city' });
    store.submit(older);
    const e = run(90000);
    expect(finish(store, uploader, e)?.state).toEqual({ kind: 'failed' });
    account.set({ id: 1, nickname: '김GT' });
    server.auto = (s) => (s.trackId === 'city' ? fail('offline') : ranked(7, 20));
    await uploader.flush(e);
    expect(server.calls.map((c) => c.body)).toEqual([submissionOf(e), submissionOf(older)]);
    expect(seen[0]).toEqual([uploadKey(e), { kind: 'rank', rank: 7, total: 20, lapMs: 90000 }]);
    expect(upload(store, e)).toBe('done');
    expect(upload(store, older)).toBe('pending');
  });

  it('도는 중에 flush(판)가 불리면 다음 차례에 그 판을 먼저 고른다', async () => {
    const { store, server, uploader } = setup();
    const es = [run(92000, { trackId: 'city' }), run(91000), run(90000, { carId: 'porsche-911-gt3-rs' })];
    for (const e of es) store.submit(e);
    const first = uploader.flush();
    await settle();
    expect(uploader.flush(es[2])).toBe(first);
    server.auto = () => ranked(1);
    server.calls[0]!.answer(ranked(1));
    await first;
    expect(server.calls.map((c) => c.body)).toEqual([submissionOf(es[0]!), submissionOf(es[2]!), submissionOf(es[1]!)]);
  });

  it('먼저 올릴 판이 올릴 차례에 없으면(이미 올림) 평소 순서대로', async () => {
    const { store, server, uploader } = setup();
    const done = run(80000, { surface: 'wet' });
    store.submit(done);
    store.markUpload(done, 'done');
    const es = [run(92000, { trackId: 'city' }), run(91000)];
    for (const e of es) store.submit(e);
    server.auto = () => ranked(1);
    await uploader.flush(done);
    expect(server.calls.map((c) => c.body)).toEqual(es.map(submissionOf));
  });

  it('알림에 그 판(트랙·노면·차·랩)도 함께 싣는다 — 랭킹 화면이 보고 있는 코스인지 본다', async () => {
    const { store, server, uploader } = setup();
    const got: unknown[] = [];
    uploader.onRank((_key, state, r) => got.push([state.kind, r]));
    server.auto = () => ranked(1);
    await finish(store, uploader, run(90000, { surface: 'wet' }))!.done;
    expect(got).toEqual([['rank', { trackId: 'coast', surface: 'wet', carId: run(90000).carId, lapMs: 90000 }]]);
  });

  it('구독을 끊으면 더는 알리지 않는다', async () => {
    const { store, server, uploader } = setup();
    const got: string[] = [];
    const stop = uploader.onRank((key) => got.push(key));
    stop();
    server.auto = () => ranked(1);
    await finish(store, uploader, run(90000))!.done;
    expect(got).toEqual([]);
  });

  /** 늘 한도(429)로 답하는 서버. 상한을 넘으면 순위로 답해 끝없이 돌지 않게 한다(넘었으면 요청 수로 시험이 걸린다). */
  const alwaysLimited = (server: ReturnType<typeof fakeServer>): void => {
    server.auto = () => (server.calls.length > 20 ? ranked(1) : fail('limited', { retryAfterSec: 60 }));
  };

  it('구독자 안에서 flush를 불러도 다시 돌지 않는다 — 늘 실패하는 판에서 요청이 불어나지 않는다', async () => {
    const { store, server, uploader } = setup();
    for (const e of [run(92000, { trackId: 'city' }), run(91000)]) store.submit(e);
    uploader.onRank(() => void uploader.flush());
    alwaysLimited(server);
    await uploader.flush();
    await settle();
    expect(server.calls).toHaveLength(1);
  });

  it('afterFinish가 실패한 뒤 구독자가 flush를 불러도 요청은 작게 끝난다', async () => {
    const { store, server, uploader } = setup();
    uploader.onRank(() => void uploader.flush());
    alwaysLimited(server);
    await finish(store, uploader, run(90000))!.done;
    await settle();
    // afterFinish 한 번 + 구독자가 연 flush 한 번
    expect(server.calls).toHaveLength(2);
  });

  it('구독자 안에서 부른 flush(판)는 다음 차례에 그 판을 먼저 고른다', async () => {
    const { store, server, uploader } = setup();
    const es = [run(92000, { trackId: 'city' }), run(91000), run(90000, { carId: 'porsche-911-gt3-rs' })];
    for (const e of es) store.submit(e);
    const stop = uploader.onRank(() => {
      stop();
      void uploader.flush(es[2]);
    });
    server.auto = () => ranked(1);
    await uploader.flush();
    expect(server.calls.map((c) => c.body)).toEqual([submissionOf(es[0]!), submissionOf(es[2]!), submissionOf(es[1]!)]);
  });
});

describe('같은 판을 동시에 두 번 보내지 않는다', () => {
  it('afterFinish가 날아가는 동안 flush가 같은 판을 만나면 그 답을 같이 쓴다(요청 한 번, 알림 한 번)', async () => {
    const { store, server, uploader, seen } = setup();
    const e = run(90000);
    const r = finish(store, uploader, e)!;
    const flushed = uploader.flush();
    await settle();
    expect(server.calls).toHaveLength(1);
    server.calls[0]!.answer(ranked(12, 340, 37));
    await expect(r.done).resolves.toEqual({ kind: 'rank', rank: 12, prevRank: 37, total: 340, lapMs: 90000 });
    await flushed;
    await settle();
    expect(server.calls).toHaveLength(1);
    expect(seen).toEqual([[uploadKey(e), { kind: 'rank', rank: 12, prevRank: 37, total: 340, lapMs: 90000 }]]);
  });
});

describe('보낸 뒤 로그인 상태가 바뀌었을 때의 늦은 auth', () => {
  it('같은 계정으로 다시 로그인했으면 새 로그인을 지우지 않고, 새 열쇠로 한 번 더 보낸다', async () => {
    const { store, account, server, uploader } = setup();
    const e = run(90000);
    const r = finish(store, uploader, e)!;
    await settle();
    account.clear();
    account.set({ id: 1, nickname: '김GT' });
    server.calls[0]!.answer(fail('auth'));
    await settle();
    expect(account.nickname).toBe('김GT');
    expect(server.calls).toHaveLength(2);
    server.calls[1]!.answer(ranked(5));
    await expect(r.done).resolves.toEqual({ kind: 'rank', rank: 5, total: 100, lapMs: 90000 });
    expect(upload(store, e)).toBe('done');
  });

  it('다른 계정으로 바뀌었으면 새 로그인을 지우지 않고, 그 판을 새 계정으로 보내지 않는다(failed — 그 판의 사본에 올릴 차례로 남는다)', async () => {
    const { a, account, server, uploader } = perAccount();
    const e = run(90000);
    const r = finish(a, uploader, e)!;
    await settle();
    account.clear();
    account.set({ id: 2, nickname: '을' });
    server.calls[0]!.answer(fail('auth'));
    await expect(r.done).resolves.toEqual({ kind: 'failed' });
    expect(account.nickname).toBe('을');
    expect(server.calls).toHaveLength(1);
    expect(upload(a, e)).toBe('pending');
  });

  it('로그아웃했으면 다시 보내지 않고 failed', async () => {
    const { store, account, server, uploader } = setup();
    const e = run(90000);
    const r = finish(store, uploader, e)!;
    await settle();
    account.clear();
    server.calls[0]!.answer(fail('auth'));
    await expect(r.done).resolves.toEqual({ kind: 'failed' });
    expect(server.calls).toHaveLength(1);
    expect(upload(store, e)).toBe('pending');
  });

  it('다시 보내도 auth면(그동안 그대로) 그때는 지우고 failed', async () => {
    const { store, account, server, uploader } = setup();
    const r = finish(store, uploader, run(90000))!;
    await settle();
    account.set({ id: 1, nickname: '김GT' }); // 같은 계정으로 다시 로그인(값은 그대로)
    server.auto = () => fail('auth');
    server.calls[0]!.answer(fail('auth'));
    await expect(r.done).resolves.toEqual({ kind: 'failed' });
    expect(server.calls).toHaveLength(2);
    expect(account.nickname).toBeUndefined();
  });

  it('다시 보낸 것도 그사이 바뀌었으면 더 보내지 않고 failed(다음에 다시)', async () => {
    const { store, account, server, uploader } = setup('갑');
    const r = finish(store, uploader, run(90000))!;
    await settle();
    account.set({ id: 1, nickname: '갑' }); // 같은 계정으로 다시 로그인
    server.calls[0]!.answer(fail('auth'));
    await settle();
    account.set({ id: 3, nickname: '병' });
    server.calls[1]!.answer(fail('auth'));
    await expect(r.done).resolves.toEqual({ kind: 'failed' });
    expect(server.calls).toHaveLength(2);
    expect(account.nickname).toBe('병');
  });
});

describe('성공하면 남은 것을 이어 올린다', () => {
  it('afterFinish가 순위로 끝나면 앞서 못 올린 기록을 flush한다', async () => {
    const { store, server, uploader } = setup();
    const older = run(91000, { carId: 'porsche-911-gt3-rs' });
    store.submit(older);
    server.auto = () => ranked(1);
    const e = run(90000);
    await finish(store, uploader, e)!.done;
    await settle();
    expect(server.calls.map((c) => c.body.carId)).toEqual(['mazda-rx7', 'porsche-911-gt3-rs']);
    expect(upload(store, older)).toBe('done');
  });

  it('afterFinish가 실패하면 이어 올리지 않는다', async () => {
    const { store, server, uploader } = setup();
    store.submit(run(91000, { carId: 'porsche-911-gt3-rs' }));
    server.auto = () => fail('offline');
    await finish(store, uploader, run(90000))!.done;
    await settle();
    expect(server.calls).toHaveLength(1);
  });
});
