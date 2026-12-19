import { afterEach, describe, expect, it, vi } from 'vitest';
import { fromBase64, toBase64 } from '../core/base64';
import { CARS } from '../data/cars';
import { trackById } from '../data/tracks';
import { needsRebuild, type GhostEntry } from '../save/ghostStore';
import { bareFixtureEntry, testGhosts } from '../save/ghostTestKit';
import { decodeInputs, encodeInputs } from '../sim/race/ghostCodec';
import type { InputLog } from '../sim/race/ghostTypes';
import fixture from '../sim/race/lapFixture.json';
import { MAX_RECORD_TICKS } from '../sim/step';
import { buildTrack } from '../sim/track/track';
import { calibrate } from '../sim/vehicle/calibrate';
import { emptyInput } from '../sim/vehicle/types';
import { Vehicle } from '../sim/vehicle/vehicle';
import { ChallengeSession } from './challengeSession';
import { CHUNK_TICKS, GhostRebuild } from './ghostRebuild';

const track = buildTrack(trackById(fixture.trackId)!.layout);
const log = decodeInputs(fromBase64(fixture.inputs));

/** 게임이 저장하는 기록: ChallengeSession(메모리 저장소)으로 같은 조작을 달려 finish가 낸 것(고정본에는 트랙 복귀가 없다). */
function recorded(): GhostEntry {
  const e = bareFixtureEntry();
  const spec = CARS.find((c) => c.id === e.carId)!;
  const setup = { carId: e.carId, paint: e.paint, trackId: e.trackId, timeOfDay: e.timeOfDay, weather: e.weather, assists: e.assists };
  const session = new ChallengeSession(testGhosts(null), setup, track, new Vehicle(calibrate(spec)));
  const input = emptyInput();
  let c = 0;
  for (let t = 0; t < log.ticks && !session.run.finished; t++) {
    for (; c < log.changes.length && log.changes[c]!.tick <= t; c++) {
      const ch = log.changes[c]!;
      input.throttle = ch.throttle;
      input.brake = ch.brake;
      input.steer = ch.steer;
      input.handbrake = ch.handbrake;
      input.nitro = ch.nitro;
      input.steerMode = ch.steerMode;
    }
    session.tick(input);
  }
  return session.finish().entry!;
}

/** 고정본 조작을 바꿔 다시 담은 inputs. */
const inputsWith = (over: Partial<InputLog>): string => toBase64(encodeInputs({ ...log, ...over }));

/** 부를 때마다 1ms 흐르는 가짜 시계 — 조각 하나가 1ms. */
function tickingClock(): () => number {
  let ms = 0;
  return () => ++ms;
}

/** 판 짓기(첫 advance)를 마친 되살리기. */
function built(entry = bareFixtureEntry()): GhostRebuild {
  const rebuild = new GhostRebuild(entry, track);
  expect(rebuild.advance(Infinity)).toBe(false);
  return rebuild;
}

/** 끝날 때까지 돌린 되살리기. */
function done(entry = bareFixtureEntry()): GhostRebuild {
  const rebuild = new GhostRebuild(entry, track);
  while (!rebuild.advance(Infinity));
  return rebuild;
}

afterEach(() => vi.restoreAllMocks());

describe('GhostRebuild — 조작 기록만 있는 기록의 반투명한 차 되살리기', () => {
  it('되살린 움직임·10m 표지가 게임이 같은 조작으로 저장한 기록과 바이트까지 같다', () => {
    const entry = bareFixtureEntry();
    expect(needsRebuild(entry)).toBe(true);
    const real = recorded();
    // 시험 운전이 고정본과 같은 판을 냈다(조작 기록이 그대로 다시 나온다).
    expect(real.inputs).toBe(fixture.inputs);
    expect(real.lapMs).toBe(fixture.lapMs);

    expect(done(entry).result()).toEqual({ motion: real.motion, marks: real.marks });
  });

  it('첫 advance는 판 짓기만 한다 — 예산이 끝없어도 돌지 않고 false, 결과는 아직 없다', () => {
    const rebuild = new GhostRebuild(bareFixtureEntry(), track);
    expect(rebuild.advance(Infinity)).toBe(false);
    expect(() => rebuild.result()).toThrow();
  });

  it('예산을 잘게 나눠도 같은 바이트 — 판 짓기 한 번 + 조각(CHUNK_TICKS틱)마다 한 번 + 마무리 한 번', () => {
    const sliced = new GhostRebuild(bareFixtureEntry(), track);
    const now = tickingClock();
    let calls = 1;
    while (!sliced.advance(1, now)) calls++;
    expect(calls).toBe(1 + Math.ceil(fixture.ticks / CHUNK_TICKS) + 1);
    expect(sliced.result()).toEqual(done().result());
  });

  it('직전 조각 시간으로 다음 조각을 내다봐 예산을 넘기 전에 멈춘다(조각 1ms · 예산 2.5ms → 두 조각)', () => {
    const rebuild = built();
    const now = tickingClock();
    let calls = 1;
    while (!rebuild.advance(2.5, now)) calls++;
    expect(calls).toBe(Math.ceil(Math.ceil(fixture.ticks / CHUNK_TICKS) / 2) + 1);
  });

  it('시계가 예산 안이면 한 번에 끝까지 돌고, 마무리(움직임 인코딩 — 랩 길이에 비례해 몇 ms)는 다음 advance가 따로 한다', () => {
    const rebuild = built();
    expect(rebuild.advance(1, () => 0)).toBe(false);
    expect(() => rebuild.result()).toThrow();
    // 예산 0 · 흐르는 시계: 남은 틱이 있었다면 한 조각만 돌고 false였다.
    expect(rebuild.advance(0, tickingClock())).toBe(true);
    expect(rebuild.result()).not.toBe('mismatch');
  });

  it('끝나기 전에는 결과가 없다', () => {
    const rebuild = built();
    expect(() => rebuild.result()).toThrow();
    rebuild.advance(1, tickingClock());
    expect(() => rebuild.result()).toThrow();
  });

  it('다시 달린 랩이 기록과 다르면 mismatch(결정론 신호) — 되살리지 않고 경고는 한 번', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const rebuild = done(bareFixtureEntry({ lapMs: fixture.lapMs + 1 }));
    expect(rebuild.result()).toBe('mismatch');
    expect(rebuild.advance(Infinity)).toBe(true);
    expect(rebuild.result()).toBe('mismatch');
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]![0]).toContain('결정론');
  });

  it('결승선에 닿지 못한 조작 기록도 mismatch', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const short = inputsWith({ changes: log.changes.filter((c) => c.tick < 1000), ticks: 1000 });
    expect(done(bareFixtureEntry({ inputs: short })).result()).toBe('mismatch');
  });

  it.each<[string, Partial<GhostEntry>]>([
    ['풀리지 않는 base64', { inputs: '%%%' }],
    ['풀리지 않는 바이트', { inputs: toBase64(new Uint8Array([1, 2, 3])) }],
    ['키보드로 낼 수 없는 조향 값', { inputs: inputsWith({ changes: log.changes.map((c, k) => (k === 0 ? { ...c, steer: 0.5 } : c)) }) }],
    ['틱 수 상한(10분) 넘음', { inputs: inputsWith({ ticks: MAX_RECORD_TICKS + 1 }) }],
    ['모르는 차', { carId: 'no-such-car' }],
    ['모르는 트랙', { trackId: 'no-such-track' }],
  ])('깨진 기록(%s)은 던지지 않고 첫 advance에서 mismatch — 경고는 한 번', (_, over) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const rebuild = new GhostRebuild(bareFixtureEntry(over), track);
    expect(rebuild.advance(Infinity)).toBe(true);
    expect(rebuild.result()).toBe('mismatch');
    expect(rebuild.advance(Infinity)).toBe(true);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]![0]).toContain('기록이 깨져');
    expect(warn.mock.calls[0]![0]).not.toContain('결정론');
  });
});
