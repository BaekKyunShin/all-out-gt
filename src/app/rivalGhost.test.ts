import { afterEach, describe, expect, it, vi } from 'vitest';
import { fromBase64, toBase64 } from '../core/base64';
import { trackById } from '../data/tracks';
import { PROVING_GROUND } from '../data/tracks/proving';
import type { ApiFailure, ApiResult, BoardCourse } from '../online/api';
import { isIso } from '../online/json';
import type { RivalAnswer, RivalRow } from '../online/types';
import { STOCK_PAINT } from '../save/ghostStore';
import { decodeInputs, encodeMarks, encodeMotion } from '../sim/race/ghostCodec';
import { GhostRecorder } from '../sim/race/ghostRecorder';
import fixture from '../sim/race/lapFixture.json';
import { soloStart, startSoloRun } from '../sim/race/soloStart';
import { buildTrack } from '../sim/track/track';
import type { AssistLevel } from '../sim/vehicle/assistLevels';
import { emptyInput } from '../sim/vehicle/types';
import { SIM_VERSION } from '../sim/version';
import type { RivalChoice } from '../ui/menu/types';
import { GhostRebuild } from './ghostRebuild';
import { MENU_BUDGET_MS, START_BUDGET_MS } from './rebuildQueue';
import { RivalGhost, type FetchRival } from './rivalGhost';

const coast = buildTrack(trackById('coast')!.layout);
const proving = buildTrack(PROVING_GROUND.layout);
const log = decodeInputs(fromBase64(fixture.inputs));
const course: BoardCourse = { trackId: 'coast', surface: 'dry' };

/** 랭킹에서 고른 줄(고정본을 올린 rivalA — 해안 마름). */
const choice = (over: Partial<RivalChoice> = {}): RivalChoice => ({ trackId: 'coast', surface: 'dry', nickname: 'rivalA', lapMs: fixture.lapMs, ...over });

/** 서버가 준 상대 줄: 고정본 한 바퀴(다시 달리면 그 랩이 나온다). */
const rowOf = (over: Partial<RivalRow> = {}): RivalRow => ({
  rank: 1,
  nickname: 'rivalA',
  carId: fixture.carId,
  assists: fixture.assists as AssistLevel,
  lapMs: fixture.lapMs,
  inputs: fixture.inputs,
  ...over,
});
const answer = (over: Partial<RivalRow> = {}): ApiResult<RivalAnswer> => ({ ok: true, value: { rival: rowOf(over) } });

/** 고정본 조작을 게임의 기록기(GhostRecorder)로 달려 남긴 움직임·10m 표지(되살린 것이 이것과 바이트까지 같아야 한다). */
function recorded(): { motion: string; marks: string } {
  const run = startSoloRun(soloStart({ trackId: fixture.trackId, carId: fixture.carId, surface: 'dry', assists: fixture.assists as AssistLevel }, coast));
  const rec = new GhostRecorder();
  rec.begin(run);
  const input = emptyInput();
  let c = 0;
  for (let t = 0; t < log.ticks && !run.finished; t++) {
    for (; c < log.changes.length && log.changes[c]!.tick <= t; c++) {
      const ch = log.changes[c]!;
      input.throttle = ch.throttle;
      input.brake = ch.brake;
      input.steer = ch.steer;
      input.handbrake = ch.handbrake;
      input.nitro = ch.nitro;
      input.steerMode = ch.steerMode;
    }
    rec.onTick(run, input, run.tick(input));
  }
  expect(run.lapMs).toBe(fixture.lapMs);
  return { motion: toBase64(encodeMotion(rec.motion)), marks: toBase64(encodeMarks(run.marks)) };
}

/** 답의 뒤처리(then)까지 돈다. */
const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

/** 손으로 답하는 상대 받기: 요청마다 그 요청에 답할 함수를 남긴다. */
function manualFetch() {
  const calls: { reply: (r: ApiResult<RivalAnswer>) => Promise<void>; reject: (e: unknown) => Promise<void> }[] = [];
  const fetch = vi.fn<FetchRival>(
    () =>
      new Promise<ApiResult<RivalAnswer>>((resolve, reject) => {
        calls.push({
          reply: async (r) => {
            resolve(r);
            await flush();
          },
          reject: async (e) => {
            reject(e);
            await flush();
          },
        });
      }),
  );
  return { fetch, calls };
}

/** 부를 때마다 1ms 흐르는 가짜 시계. */
function tickingClock(): () => number {
  let ms = 0;
  return () => ++ms;
}

/** 해안 코스에 둔 상대 상태(가짜 시계). */
function coastRival(fetch: FetchRival): RivalGhost {
  const r = new RivalGhost(fetch, tickingClock());
  r.setTrack('coast', coast);
  return r;
}

/** 받는 중이 끝날 때까지 쉬는 프레임을 돈다(돈 프레임 수). */
function settle(r: RivalGhost, budgetMs = MENU_BUDGET_MS): number {
  let frames = 0;
  while (r.view()?.state === 'loading' && frames < 1000) {
    r.frame(budgetMs);
    frames++;
  }
  return frames;
}

/** 고르고 고정본 줄로 답한 뒤 되살려 준비된 상대 상태. */
async function readyRival(fetch = manualFetch()): Promise<RivalGhost> {
  const r = coastRival(fetch.fetch);
  r.choose(choice());
  await fetch.calls.at(-1)!.reply(answer());
  settle(r);
  expect(r.view()?.state).toBe('ready');
  return r;
}

/** 그 닉네임의 고정본 줄을 고른다: 기억에 없어 새로 묻게 되면 답하고 되살린다(준비까지 확인). 새로 물었는지 돌려준다. */
async function pick(r: RivalGhost, f: ReturnType<typeof manualFetch>, nickname: string): Promise<boolean> {
  const asked = f.fetch.mock.calls.length;
  r.choose(choice({ nickname }));
  const fetched = f.fetch.mock.calls.length > asked;
  if (fetched) {
    await f.calls.at(-1)!.reply(answer({ nickname }));
    settle(r);
  }
  expect(r.view(), nickname).toMatchObject({ state: 'ready', choice: { nickname } });
  return fetched;
}

afterEach(() => vi.restoreAllMocks());

describe('RivalGhost — 고른 상대의 기록을 받아 반투명한 차로 되살린다', () => {
  it('고르면 바로 그 탭으로 받기 시작하고, 받은 뒤 쉬는 프레임마다 되살려 준비된다 — 움직임·표지가 같은 조작을 기록기로 달린 것과 바이트까지 같다', async () => {
    const advance = vi.spyOn(GhostRebuild.prototype, 'advance');
    const f = manualFetch();
    const r = coastRival(f.fetch);
    const heard = vi.fn();
    r.subscribe(heard);

    r.choose(choice({ carClass: 'A' }));
    expect(f.fetch).toHaveBeenCalledTimes(1);
    expect(f.fetch.mock.calls[0]![0]).toMatchObject({ trackId: 'coast', surface: 'dry', carClass: 'A', nickname: 'rivalA' });
    expect(r.view()).toEqual({ choice: choice({ carClass: 'A' }), state: 'loading', lapMs: undefined, carId: undefined });
    expect(r.waiting(course)).toBe(true);
    expect(r.ready(course)).toBeUndefined();
    expect(heard).toHaveBeenCalledTimes(1);
    // 받기 전에는 되살릴 것이 없다.
    expect(r.frame(MENU_BUDGET_MS)).toBe(false);
    expect(advance).not.toHaveBeenCalled();

    await f.calls[0]!.reply(answer());
    expect(r.view()).toMatchObject({ state: 'loading', lapMs: fixture.lapMs, carId: fixture.carId });
    expect(heard).toHaveBeenCalledTimes(2);

    let frames = 0;
    while (r.view()!.state === 'loading' && frames < 1000) {
      expect(r.frame(MENU_BUDGET_MS)).toBe(true);
      expect(r.busy).toBe(r.view()!.state === 'loading');
      frames++;
    }
    expect(advance.mock.calls.every(([budget]) => budget === MENU_BUDGET_MS)).toBe(true);
    // 판 짓기 한 번 + 조각 셋(가짜 시계로 조각 하나 1ms)씩 + 마무리 한 번 — 한 프레임에 끝까지 돌지 않는다.
    expect(frames).toBeGreaterThan(10);
    expect(heard).toHaveBeenCalledTimes(3);

    const got = r.ready(course)!;
    expect(got.name).toBe('rivalA');
    expect({ motion: got.entry.motion, marks: got.entry.marks }).toEqual(recorded());
    expect(got.entry).toMatchObject({
      format: 1,
      sim: SIM_VERSION,
      trackId: 'coast',
      surface: 'dry',
      carId: fixture.carId,
      paint: STOCK_PAINT,
      timeOfDay: 'day',
      weather: 'clear',
      assists: fixture.assists,
      lapMs: fixture.lapMs,
      inputs: fixture.inputs,
    });
    expect(isIso(got.entry.date)).toBe(true);
    expect(r.view()).toMatchObject({ state: 'ready', lapMs: fixture.lapMs, carId: fixture.carId });
    expect(r.waiting(course)).toBe(false);
    expect(r.busy).toBe(false);
    // 준비된 뒤로는 돌지 않는다.
    expect(r.frame(MENU_BUDGET_MS)).toBe(false);
    expect(advance).toHaveBeenCalledTimes(frames);
    expect(r.ready(course)!.entry).toBe(got.entry);
  });

  it('frame은 받은 예산 그대로 되살린다(출발 붙잡기 START_BUDGET_MS)', async () => {
    const advance = vi.spyOn(GhostRebuild.prototype, 'advance');
    const f = manualFetch();
    const r = coastRival(f.fetch);
    r.choose(choice());
    await f.calls[0]!.reply(answer());
    settle(r, START_BUDGET_MS);
    expect(r.view()!.state).toBe('ready');
    expect(advance.mock.calls.every(([budget]) => budget === START_BUDGET_MS)).toBe(true);
  });

  it.each<[ApiFailure, number]>([
    ['offline', 0],
    ['limited', 0],
    ['auth', 0],
    ['server', 1],
    ['account', 1],
  ])('받지 못하면(%s) 못 받음 — 되살리지 않고, 기다리지도 않는다(경고 %i번)', async (error, warned) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const advance = vi.spyOn(GhostRebuild.prototype, 'advance');
    const f = manualFetch();
    const r = coastRival(f.fetch);
    const heard = vi.fn();
    r.subscribe(heard);
    r.choose(choice());
    await f.calls[0]!.reply({ ok: false, error, detail: 'why' });
    expect(r.view()).toMatchObject({ state: 'failed', lapMs: undefined });
    expect(heard).toHaveBeenCalledTimes(2);
    expect(r.waiting(course)).toBe(false);
    expect(r.ready(course)).toBeUndefined();
    expect(r.frame(START_BUDGET_MS)).toBe(false);
    expect(advance).not.toHaveBeenCalled();
    // 망·한도·로그인 풀림은 흔한 일이라 콘솔에 남기지 않는다(화면이 알린다). 서버 오류·계정 다름은 고칠 일이라 한 줄.
    expect(warn).toHaveBeenCalledTimes(warned);
    if (warned) expect(warn.mock.calls[0]![1]).toMatchObject({ trackId: 'coast', surface: 'dry', nickname: 'rivalA', error, detail: 'why' });
  });

  it('빈 답(범위 밖 · 그 탭에 없음 · 계정 지움)도 못 받음', async () => {
    const f = manualFetch();
    const r = coastRival(f.fetch);
    r.choose(choice());
    await f.calls[0]!.reply({ ok: true, value: {} });
    expect(r.view()!.state).toBe('failed');
    expect(r.waiting(course)).toBe(false);
  });

  it('로그인 전(받을 수 없다 — FetchRival이 undefined)이면 바로 못 받음', () => {
    const r = coastRival(() => undefined);
    const heard = vi.fn();
    r.subscribe(heard);
    r.choose(choice());
    expect(r.view()!.state).toBe('failed');
    expect(r.waiting(course)).toBe(false);
    expect(heard).toHaveBeenCalledTimes(1);
  });

  it('받기가 던지거나(우리 쪽 버그) 거절되면 못 받음 — 경고 한 번', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const thrown = coastRival(() => {
      throw new Error('버그');
    });
    thrown.choose(choice());
    expect(thrown.view()!.state).toBe('failed');
    expect(warn).toHaveBeenCalledTimes(1);

    const f = manualFetch();
    const rejected = coastRival(f.fetch);
    rejected.choose(choice());
    await f.calls[0]!.reject(new Error('버그'));
    expect(rejected.view()!.state).toBe('failed');
    expect(warn).toHaveBeenCalledTimes(2);
  });

  it('꼴이 틀린 줄은 받지 않는다 — 못 받음, 경고 한 번', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const advance = vi.spyOn(GhostRebuild.prototype, 'advance');
    const f = manualFetch();
    const r = coastRival(f.fetch);
    r.choose(choice());
    await f.calls[0]!.reply(answer({ lapMs: 'fast' as unknown as number }));
    expect(r.view()!.state).toBe('failed');
    expect(r.frame(MENU_BUDGET_MS)).toBe(false);
    expect(advance).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('다시 달린 랩이 서버 랩과 다르면 못 받음 — 경고는 되살리기의 한 번, 같은 기록을 다시 골라도 묻지도 달리지도 않는다', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const advance = vi.spyOn(GhostRebuild.prototype, 'advance');
    const f = manualFetch();
    const r = coastRival(f.fetch);
    const off = fixture.lapMs + 1;
    r.choose(choice({ lapMs: off }));
    await f.calls[0]!.reply(answer({ lapMs: off }));
    settle(r);
    expect(r.view()).toMatchObject({ state: 'failed', lapMs: off });
    expect(r.ready(course)).toBeUndefined();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]![0]).toContain('결정론');
    const runs = advance.mock.calls.length;

    r.choose(undefined);
    r.choose(choice({ lapMs: off }));
    expect(r.view()!.state).toBe('failed');
    expect(f.fetch).toHaveBeenCalledTimes(1);
    settle(r);
    expect(advance).toHaveBeenCalledTimes(runs);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['advance', () => vi.spyOn(GhostRebuild.prototype, 'advance').mockImplementation(() => {
      throw new Error('터짐');
    })],
    ['result', () => vi.spyOn(GhostRebuild.prototype, 'result').mockImplementation(() => {
      throw new Error('터짐');
    })],
  ] as const)('되살리기(%s)가 던져도 경고만 하고 못 받음 — 신호등을 영영 붙잡거나 프레임마다 던지지 않고, 다시 골라도 달리지 않는다', async (_, explode) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const thrower = explode();
    const f = manualFetch();
    const r = coastRival(f.fetch);
    r.choose(choice());
    await f.calls[0]!.reply(answer());
    let frames = 0;
    expect(() => {
      while (r.waiting(course) && frames < 1000) {
        r.frame(START_BUDGET_MS);
        frames++;
      }
    }).not.toThrow();
    expect(frames).toBeLessThan(1000);
    expect(r.view()!.state).toBe('failed');
    expect(r.busy).toBe(false);
    expect(warn).toHaveBeenCalledTimes(1);
    const calls = thrower.mock.calls.length;
    expect(r.frame(MENU_BUDGET_MS)).toBe(false);

    r.choose(undefined);
    r.choose(choice());
    expect(r.view()!.state).toBe('failed');
    expect(f.fetch).toHaveBeenCalledTimes(1);
    for (let k = 0; k < 20; k++) expect(r.frame(MENU_BUDGET_MS)).toBe(false);
    expect(thrower).toHaveBeenCalledTimes(calls);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('같은 상대·같은 랩을 다시 고르면 받지도 되살리지도 않고 바로 준비 — 탭이 달라도 같은 기록이다', async () => {
    const advance = vi.spyOn(GhostRebuild.prototype, 'advance');
    const f = manualFetch();
    const r = await readyRival(f);
    const first = r.ready(course)!.entry;
    const runs = advance.mock.calls.length;

    r.choose(choice({ nickname: 'rivalB', lapMs: 80_000 }));
    expect(f.fetch).toHaveBeenCalledTimes(2);
    const heard = vi.fn();
    r.subscribe(heard);
    // 닉네임 키(대소문자·닮은 글자)가 같으면 같은 사람이다.
    r.choose(choice({ nickname: 'RIVALA', carClass: 'A' }));
    expect(f.fetch).toHaveBeenCalledTimes(2);
    expect(heard).toHaveBeenCalledTimes(1);
    expect(r.view()).toMatchObject({ state: 'ready', choice: { nickname: 'RIVALA' }, lapMs: fixture.lapMs });
    expect(r.ready(course)!.entry).toBe(first);
    expect(r.frame(MENU_BUDGET_MS)).toBe(false);
    expect(advance).toHaveBeenCalledTimes(runs);
  });

  it('되살린 기록은 최근에 쓴 4개만 기억한다 — 다섯째를 되살리면 가장 오래 쓰지 않은 것을 버리고(지금 상대는 남는다), 버린 기록을 다시 고르면 다시 받아 되살린다', async () => {
    const advance = vi.spyOn(GhostRebuild.prototype, 'advance');
    const f = manualFetch();
    const r = coastRival(f.fetch);
    for (const n of ['r0', 'r1', 'r2', 'r3']) expect(await pick(r, f, n), n).toBe(true);
    // r0을 다시 쓰면 가장 최근에 쓴 기록이 된다 — 다섯째 r4를 되살리면 가장 오래 쓰지 않은 r1을 버린다
    expect(await pick(r, f, 'r0')).toBe(false);
    expect(await pick(r, f, 'r4')).toBe(true);
    const r4 = r.ready(course)!.entry;
    for (const n of ['r0', 'r2', 'r3', 'r4']) expect(await pick(r, f, n), n).toBe(false);
    expect(r.ready(course)!.entry).toBe(r4);
    const runs = advance.mock.calls.length;

    expect(await pick(r, f, 'r1')).toBe(true);
    expect(advance.mock.calls.length).toBeGreaterThan(runs);
    // r1이 들어오며 이번엔 가장 오래 쓰지 않은 r0을 버렸다
    expect(await pick(r, f, 'r0')).toBe(true);
    expect(f.fetch).toHaveBeenCalledTimes(7);
  });

  it('되살릴 수 없음 표시는 되살린 기록이 넘쳐도 남는다 — 그 기록은 다시 묻지도 달리지도 않는다', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const f = manualFetch();
    const r = coastRival(f.fetch);
    const off = fixture.lapMs + 1;
    const broken = choice({ nickname: 'broken', lapMs: off });
    r.choose(broken);
    await f.calls[0]!.reply(answer({ nickname: 'broken', lapMs: off }));
    settle(r);
    expect(r.view()!.state).toBe('failed');
    for (const n of ['r0', 'r1', 'r2', 'r3', 'r4']) expect(await pick(r, f, n), n).toBe(true);

    r.choose(broken);
    expect(r.view()!.state).toBe('failed');
    expect(f.fetch).toHaveBeenCalledTimes(6);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('지금 상대를 받는 중에 다시 고르면 그대로 — 다시 묻지 않는다', () => {
    const f = manualFetch();
    const r = coastRival(f.fetch);
    r.choose(choice());
    const heard = vi.fn();
    r.subscribe(heard);
    r.choose(choice({ carClass: 'A' }));
    expect(f.fetch).toHaveBeenCalledTimes(1);
    expect(heard).not.toHaveBeenCalled();
    expect(r.view()!.state).toBe('loading');
  });

  it('그사이 더 빨라진 기록(받은 랩 < 줄의 랩)이 그 선택의 상대 — 받은 랩의 줄은 묻지 않고, 옛 줄은 묻기만 하고 다시 달리지 않는다', async () => {
    const advance = vi.spyOn(GhostRebuild.prototype, 'advance');
    const f = manualFetch();
    const r = coastRival(f.fetch);
    const stale = choice({ lapMs: fixture.lapMs + 500 });
    r.choose(stale);
    await f.calls[0]!.reply(answer());
    settle(r);
    expect(r.view()).toMatchObject({ choice: stale, state: 'ready', lapMs: fixture.lapMs });
    const first = r.ready(course)!.entry;
    const runs = advance.mock.calls.length;

    r.choose(undefined);
    r.choose(choice());
    expect(f.fetch).toHaveBeenCalledTimes(1);
    expect(r.ready(course)!.entry).toBe(first);

    r.choose(undefined);
    r.choose(stale);
    expect(r.view()!.state).toBe('loading');
    expect(f.fetch).toHaveBeenCalledTimes(2);
    await f.calls[1]!.reply(answer());
    expect(r.view()!.state).toBe('ready');
    expect(r.ready(course)!.entry).toBe(first);
    expect(advance).toHaveBeenCalledTimes(runs);
  });

  it('못 받은 상대는 그 선택 동안 다시 묻지 않고, 다시 고르면 다시 묻는다', async () => {
    const f = manualFetch();
    const r = coastRival(f.fetch);
    r.choose(choice());
    await f.calls[0]!.reply({ ok: false, error: 'offline' });
    for (let k = 0; k < 20; k++) r.frame(MENU_BUDGET_MS);
    expect(r.waiting(course)).toBe(false);
    expect(f.fetch).toHaveBeenCalledTimes(1);

    r.choose(choice());
    expect(f.fetch).toHaveBeenCalledTimes(2);
    expect(r.view()!.state).toBe('loading');
    await f.calls[1]!.reply(answer());
    settle(r);
    expect(r.view()!.state).toBe('ready');
  });

  it('늦게 온 옛 답은 지금 상대에 쓰지 않는다 — 옛 상대를 다시 고르면 그 답으로 이어 가 다시 묻지 않는다', async () => {
    const advance = vi.spyOn(GhostRebuild.prototype, 'advance');
    const f = manualFetch();
    const r = coastRival(f.fetch);
    r.choose(choice());
    const b = choice({ nickname: 'rivalB', lapMs: 80_000 });
    r.choose(b);
    const heard = vi.fn();
    r.subscribe(heard);
    await f.calls[0]!.reply(answer());
    expect(heard).not.toHaveBeenCalled();
    expect(r.view()).toMatchObject({ choice: b, state: 'loading', lapMs: undefined });
    for (let k = 0; k < 20; k++) expect(r.frame(MENU_BUDGET_MS)).toBe(false);
    expect(advance).not.toHaveBeenCalled();

    await f.calls[1]!.reply({ ok: true, value: {} });
    expect(r.view()!.state).toBe('failed');
    r.choose(choice());
    expect(f.fetch).toHaveBeenCalledTimes(2);
    await flush();
    settle(r);
    expect(r.view()).toMatchObject({ choice: choice(), state: 'ready' });
  });

  it('상대를 지운 뒤에 온 답도 버린다', async () => {
    const f = manualFetch();
    const r = coastRival(f.fetch);
    r.choose(choice());
    r.choose(undefined);
    const heard = vi.fn();
    r.subscribe(heard);
    await f.calls[0]!.reply(answer());
    expect(r.view()).toBeUndefined();
    expect(heard).not.toHaveBeenCalled();
    expect(r.frame(MENU_BUDGET_MS)).toBe(false);
  });

  it('받는 도중 지웠다가 같은 기록을 다시 고르면 날아가는 요청을 이어받는다 — 탭이 달라도 다시 묻지 않고, 그 답으로 준비된다', async () => {
    const f = manualFetch();
    const r = coastRival(f.fetch);
    r.choose(choice());
    r.choose(undefined);
    r.choose(choice({ carClass: 'A' }));
    expect(f.fetch).toHaveBeenCalledTimes(1);
    expect(r.view()!.state).toBe('loading');
    const heard = vi.fn();
    r.subscribe(heard);
    await f.calls[0]!.reply(answer());
    expect(heard, '옛 선택과 새 선택 둘이 아니라 지금 선택만 알린다').toHaveBeenCalledTimes(1);
    settle(r);
    expect(r.view()).toMatchObject({ choice: choice({ carClass: 'A' }), state: 'ready' });
    expect(f.fetch).toHaveBeenCalledTimes(1);
  });

  it('답이 온 뒤 되살리는 중에 지웠다가 다시 골라도 다시 묻지 않는다 — 받은 답으로 처음부터 되살린다', async () => {
    const f = manualFetch();
    const r = coastRival(f.fetch);
    r.choose(choice());
    await f.calls[0]!.reply(answer());
    r.frame(MENU_BUDGET_MS);
    expect(r.busy).toBe(true);
    r.choose(undefined);
    r.choose(choice());
    expect(f.fetch).toHaveBeenCalledTimes(1);
    await flush();
    settle(r);
    expect(r.view()!.state).toBe('ready');
  });

  it('지운 사이 못 받은 답(끊김 · 빈 답)은 이어받지 않는다 — 다시 고르면 다시 묻는다', async () => {
    const f = manualFetch();
    const r = coastRival(f.fetch);
    const fails: ApiResult<RivalAnswer>[] = [{ ok: false, error: 'offline' }, { ok: true, value: {} }];
    for (const [k, fail] of fails.entries()) {
      r.choose(choice());
      expect(f.fetch).toHaveBeenCalledTimes(k + 1);
      r.choose(undefined);
      await f.calls[k]!.reply(fail);
    }
    r.choose(choice());
    expect(f.fetch).toHaveBeenCalledTimes(3);
    expect(r.view()!.state).toBe('loading');
  });

  it('되살리지 않은 답은 최근 4개만 둔다 — 넘으면 가장 오래된 것부터 놓아 다시 묻는다', async () => {
    const f = manualFetch();
    const r = coastRival(f.fetch);
    const names = ['rivalA', 'rivalB', 'rivalC', 'rivalD', 'rivalE'];
    for (const [k, nickname] of names.entries()) {
      r.choose(choice({ nickname }));
      r.choose(undefined);
      await f.calls[k]!.reply(answer({ nickname }));
    }
    r.choose(choice({ nickname: 'rivalB' }));
    expect(f.fetch).toHaveBeenCalledTimes(5);
    r.choose(choice({ nickname: 'rivalA' }));
    expect(f.fetch).toHaveBeenCalledTimes(6);
  });

  it('다른 상대를 거쳐 돌아와도 이어받는다 — 사이에 고른 상대의 늦은 답은 버린다', async () => {
    const f = manualFetch();
    const r = coastRival(f.fetch);
    r.choose(choice());
    r.choose(choice({ nickname: 'rivalB', lapMs: 80_000 }));
    r.choose(choice());
    expect(f.fetch).toHaveBeenCalledTimes(2);
    await f.calls[1]!.reply({ ok: true, value: {} });
    expect(r.view()).toMatchObject({ choice: choice(), state: 'loading' });
    await f.calls[0]!.reply(answer());
    settle(r);
    expect(r.view()!.state).toBe('ready');
  });

  it('이어받은 요청이 거절되면 못 받음 — 경고는 한 번, 끝난 요청은 이어받지 않아 다시 고르면 다시 묻는다', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const f = manualFetch();
    const r = coastRival(f.fetch);
    r.choose(choice());
    r.choose(undefined);
    r.choose(choice());
    await f.calls[0]!.reject(new Error('시험'));
    expect(r.view()!.state).toBe('failed');
    expect(warn).toHaveBeenCalledTimes(1);
    r.choose(choice());
    expect(f.fetch).toHaveBeenCalledTimes(2);
  });

  it('reset(계정이 바뀜)은 상대를 지우고, 앞 계정으로 보낸 요청은 이어받지 않는다 — 그 요청이 늦게 끝나도 새 요청은 그대로 이어받을 수 있다', async () => {
    const f = manualFetch();
    const r = coastRival(f.fetch);
    r.choose(choice());
    r.reset();
    expect(r.view()).toBeUndefined();
    r.choose(choice());
    expect(f.fetch).toHaveBeenCalledTimes(2);
    await f.calls[0]!.reply({ ok: false, error: 'account' });
    expect(r.view()!.state, '앞 계정의 답은 버린다').toBe('loading');
    r.choose(undefined);
    r.choose(choice());
    expect(f.fetch).toHaveBeenCalledTimes(2);
  });

  it('그 코스의 트랙이 지금 트랙이 아니면 되살리지 않고 기다린다 — 트랙이 바뀌면 하던 되살리기를 놓고, 돌아오면 처음부터', async () => {
    const advance = vi.spyOn(GhostRebuild.prototype, 'advance');
    const f = manualFetch();
    const r = new RivalGhost(f.fetch, tickingClock());
    r.setTrack('proving', proving);
    r.choose(choice());
    await f.calls[0]!.reply(answer());
    for (let k = 0; k < 20; k++) expect(r.frame(MENU_BUDGET_MS)).toBe(false);
    expect(advance).not.toHaveBeenCalled();
    expect(r.waiting(course)).toBe(true);

    r.setTrack('coast', coast);
    for (let k = 0; k < 3; k++) r.frame(MENU_BUDGET_MS);
    const first = advance.mock.contexts[0];
    expect(new Set(advance.mock.contexts)).toEqual(new Set([first]));
    expect(r.busy).toBe(true);

    r.setTrack('proving', proving);
    expect(r.busy).toBe(false);
    for (let k = 0; k < 20; k++) r.frame(MENU_BUDGET_MS);
    expect(advance).toHaveBeenCalledTimes(3);

    r.setTrack('coast', coast);
    r.frame(MENU_BUDGET_MS);
    expect(advance.mock.contexts[3]).not.toBe(first);
    settle(r);
    expect(r.ready(course)!.entry.lapMs).toBe(fixture.lapMs);
  });

  it('같은 트랙을 다시 불러오면(같은 id) 하던 되살리기를 이어 간다', async () => {
    const advance = vi.spyOn(GhostRebuild.prototype, 'advance');
    const f = manualFetch();
    const r = coastRival(f.fetch);
    r.choose(choice());
    await f.calls[0]!.reply(answer());
    for (let k = 0; k < 3; k++) r.frame(MENU_BUDGET_MS);
    r.setTrack('coast', coast);
    r.frame(MENU_BUDGET_MS);
    expect(new Set(advance.mock.contexts).size).toBe(1);
  });

  it('waiting·ready는 고른 상대의 코스에서만', async () => {
    const f = manualFetch();
    const r = coastRival(f.fetch);
    const wet: BoardCourse = { trackId: 'coast', surface: 'wet' };
    const city: BoardCourse = { trackId: 'city', surface: 'dry' };
    r.choose(choice());
    expect(r.waiting(course)).toBe(true);
    expect(r.waiting(wet)).toBe(false);
    expect(r.waiting(city)).toBe(false);
    await f.calls[0]!.reply(answer());
    settle(r);
    expect(r.ready(course)).toBeDefined();
    expect(r.ready(wet)).toBeUndefined();
    expect(r.ready(city)).toBeUndefined();
  });

  it('choose(undefined)는 상대를 지운다 — 보기 · 준비 · 기다림 모두 없고, 알림은 바뀔 때만', async () => {
    const r = await readyRival();
    const heard = vi.fn();
    r.subscribe(heard);
    r.choose(undefined);
    expect(r.view()).toBeUndefined();
    expect(r.ready(course)).toBeUndefined();
    expect(r.waiting(course)).toBe(false);
    expect(r.frame(MENU_BUDGET_MS)).toBe(false);
    expect(heard).toHaveBeenCalledTimes(1);
    r.choose(undefined);
    expect(heard).toHaveBeenCalledTimes(1);
  });

  it('받는 중·되살리는 중에 지우면 하던 되살리기도 놓는다', async () => {
    const f = manualFetch();
    const r = coastRival(f.fetch);
    r.choose(choice());
    await f.calls[0]!.reply(answer());
    r.frame(MENU_BUDGET_MS);
    expect(r.busy).toBe(true);
    r.choose(undefined);
    expect(r.busy).toBe(false);
  });

  it('듣는 쪽이 던져도 다른 쪽은 듣고, 답 뒤처리에 처리되지 않은 거절이 남지 않는다', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const unhandled = vi.fn();
    process.on('unhandledRejection', unhandled);
    try {
      const f = manualFetch();
      const r = coastRival(f.fetch);
      r.subscribe(() => {
        throw new Error('그리다 터짐');
      });
      const second = vi.fn();
      r.subscribe(second);
      expect(() => r.choose(choice())).not.toThrow();
      expect(second).toHaveBeenCalledTimes(1);
      await f.calls[0]!.reply(answer());
      await flush();
      expect(second).toHaveBeenCalledTimes(2);
      expect(r.view()).toMatchObject({ state: 'loading', lapMs: fixture.lapMs });
      expect(() => settle(r)).not.toThrow();
      expect(r.view()!.state).toBe('ready');
      expect(second).toHaveBeenCalledTimes(3);
      expect(error).toHaveBeenCalledTimes(3);
      expect(unhandled).not.toHaveBeenCalled();
    } finally {
      process.off('unhandledRejection', unhandled);
    }
  });

  it('subscribe가 돌려준 함수를 부르면 그만 듣는다', () => {
    const r = coastRival(() => undefined);
    const heard = vi.fn();
    const stop = r.subscribe(heard);
    r.choose(choice());
    stop();
    r.choose(undefined);
    expect(heard).toHaveBeenCalledTimes(1);
  });
});
