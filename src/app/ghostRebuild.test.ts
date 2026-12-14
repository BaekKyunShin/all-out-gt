import { afterEach, describe, expect, it, vi } from 'vitest';
import { fromBase64, toBase64 } from '../core/base64';
import { trackById } from '../data/tracks';
import { needsRebuild } from '../save/ghostStore';
import { bareFixtureEntry } from '../save/ghostTestKit';
import { decodeInputs, encodeInputs, encodeMarks, encodeMotion } from '../sim/race/ghostCodec';
import { GhostRecorder } from '../sim/race/ghostRecorder';
import fixture from '../sim/race/lapFixture.json';
import { soloStart, startSoloRun } from '../sim/race/soloStart';
import { buildTrack } from '../sim/track/track';
import { emptyInput } from '../sim/vehicle/types';
import { GhostRebuild } from './ghostRebuild';

const track = buildTrack(trackById(fixture.trackId)!.layout);
const log = decodeInputs(fromBase64(fixture.inputs));

/** 게임(ChallengeSession)처럼 기록기를 달고 같은 조작으로 달린 판 — 되살린 결과가 바이트까지 같아야 하는 실제 기록. */
function recorded(): { motion: string; marks: string; inputs: string } {
  const run = startSoloRun(soloStart(bareFixtureEntry(), track));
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
    if (log.recovers.includes(t)) run.requestRecover();
    rec.onTick(run, input, run.tick(input));
  }
  return { motion: toBase64(encodeMotion(rec.motion)), marks: toBase64(encodeMarks(run.marks)), inputs: toBase64(encodeInputs(rec.log())) };
}

/** 부를 때마다 1ms 흐르는 가짜 시계 — 예산 1ms면 advance 한 번에 한 조각만 돈다. */
function tickingClock(): () => number {
  let ms = 0;
  return () => ++ms;
}

afterEach(() => vi.restoreAllMocks());

describe('GhostRebuild — 조작 기록만 있는 기록의 반투명한 차 되살리기', () => {
  it('되살린 움직임·10m 표지가 같은 조작을 실제로 기록한 판과 바이트까지 같다', () => {
    const entry = bareFixtureEntry();
    expect(needsRebuild(entry)).toBe(true);
    const real = recorded();
    // 시험 운전이 고정본과 같은 판을 냈다(조작 기록이 그대로 다시 나온다).
    expect(real.inputs).toBe(fixture.inputs);

    const rebuild = new GhostRebuild(entry, track);
    expect(rebuild.advance(Infinity)).toBe(true);
    expect(rebuild.result()).toEqual({ motion: real.motion, marks: real.marks });
  });

  it('예산을 잘게 나눠도 같은 바이트 — 시계는 틱 256개마다 본다', () => {
    const once = new GhostRebuild(bareFixtureEntry(), track);
    once.advance(Infinity);

    const sliced = new GhostRebuild(bareFixtureEntry(), track);
    const now = tickingClock();
    let calls = 1;
    while (!sliced.advance(1, now)) calls++;
    expect(calls).toBe(Math.ceil(fixture.ticks / 256));
    expect(sliced.result()).toEqual(once.result());
  });

  it('시계가 예산 안이면 한 번에 끝까지 돈다', () => {
    expect(new GhostRebuild(bareFixtureEntry(), track).advance(1, () => 0)).toBe(true);
  });

  it('끝나기 전에는 결과가 없다', () => {
    const rebuild = new GhostRebuild(bareFixtureEntry(), track);
    expect(() => rebuild.result()).toThrow();
    rebuild.advance(1, tickingClock());
    expect(() => rebuild.result()).toThrow();
  });

  it('다시 달린 랩이 기록과 다르면 mismatch(결정론 신호) — 되살리지 않고 경고는 한 번', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const rebuild = new GhostRebuild(bareFixtureEntry({ lapMs: fixture.lapMs + 1 }), track);
    expect(rebuild.advance(Infinity)).toBe(true);
    expect(rebuild.result()).toBe('mismatch');
    expect(rebuild.advance(Infinity)).toBe(true);
    expect(rebuild.result()).toBe('mismatch');
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('결승선에 닿지 못한 조작 기록도 mismatch', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const short = toBase64(encodeInputs({ ...log, changes: log.changes.filter((c) => c.tick < 1000), ticks: 1000 }));
    const rebuild = new GhostRebuild(bareFixtureEntry({ inputs: short }), track);
    rebuild.advance(Infinity);
    expect(rebuild.result()).toBe('mismatch');
  });
});
