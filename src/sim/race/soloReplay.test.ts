import { describe, expect, it } from 'vitest';
import { fromBase64 } from '../../core/base64';
import { CARS } from '../../data/cars';
import type { Surface } from '../../data/challenge';
import { COAST_CIRCUIT } from '../../data/tracks/coast';
import { AiDriver } from '../ai/driver';
import { buildRacingLine } from '../ai/racingLine';
import { SIM_STEP } from '../step';
import { buildTrack } from '../track/track';
import type { AssistLevel } from '../vehicle/assistLevels';
import { calibrate } from '../vehicle/calibrate';
import { FULL_ASSISTS, emptyInput } from '../vehicle/types';
import { Vehicle } from '../vehicle/vehicle';
import { decodeInputs, encodeInputs } from './ghostCodec';
import { GhostRecorder } from './ghostRecorder';
import type { InputLog } from './ghostTypes';
import fixture from './lapFixture.json';
import { gridSlots } from './session';
import { SoloRun } from './soloRun';
import { LogPlayer, replayLog } from './soloReplay';
import { soloStart, startSoloRun } from './soloStart';

const track = buildTrack(COAST_CIRCUIT.layout);
const spec = CARS.find((c) => c.id === 'porsche-911-gt3-rs')!;
const slot = gridSlots(1, COAST_CIRCUIT.startS, track.length)[0]!;
const env = { track, startS: COAST_CIRCUIT.startS, gripScale: 0.82, assists: FULL_ASSISTS };

function freshRun(): SoloRun {
  const v = new Vehicle(calibrate(spec));
  v.placeAt(track, slot.s, slot.lateral);
  return new SoloRun(v, env);
}

/** AI가 빗길 한 바퀴(1500틱에 트랙 복귀 한 번)를 달린 판과 직렬화를 거친 그 조작 기록. 한 번만 달린다. */
let aiLap: { run: SoloRun; log: InputLog } | undefined;
function aiWetLap(): { run: SoloRun; log: InputLog } {
  if (aiLap) return aiLap;
  const line = buildRacingLine(track, { margin: 1.5, lateralAccel: 10, brakeAccel: 9, topSpeed: 90 });
  const run = freshRun();
  const ai = new AiDriver(track, line, run.vehicle, { pace: 0.97, seed: 3, gripScale: env.gripScale });
  const rec = new GhostRecorder();
  rec.begin(run);
  const input = emptyInput();
  for (let t = 0; t < 120 * 200 && !run.finished; t++) {
    if (t === 1500) run.requestRecover();
    ai.update(SIM_STEP, [run.vehicle], input);
    const r = run.tick(input);
    rec.onTick(run, input, r);
  }
  aiLap = { run, log: decodeInputs(encodeInputs(rec.log())) };
  return aiLap;
}

/** 랩 시각·틱·끝 자세·부스트 게이지·10m 표지가 비트 단위로 같다. */
function expectSameRun(again: SoloRun, run: SoloRun): void {
  expect(again.lapMs).toBe(run.lapMs);
  expect(again.ticks).toBe(run.ticks);
  expect(again.vehicle.x).toBe(run.vehicle.x);
  expect(again.vehicle.z).toBe(run.vehicle.z);
  expect(again.vehicle.yaw).toBe(run.vehicle.yaw);
  // 드리프트로 채운 부스트 게이지와 10m 표지도 같다.
  expect(again.vehicle.nitro).toBe(run.vehicle.nitro);
  expect(again.marks).toEqual(run.marks);
}

describe('조작 기록으로 다시 달리기', () => {
  it('AI가 빗길 한 바퀴(중간에 트랙 복귀 한 번) → 직렬화한 조작만으로 랩 시각·끝 자세가 비트 단위로 같다', () => {
    const { run, log } = aiWetLap();
    expect(run.lapMs).toBeDefined();
    expect(log.recovers).toEqual([1500]);
    expectSameRun(replayLog(freshRun(), log), run);
  });

  it('출발 신호 순간(0틱)의 새 판에서만 다시 돈다', () => {
    const run = freshRun();
    run.tick(emptyInput());
    expect(() => replayLog(run, { changes: [], recovers: [], ticks: 10 })).toThrow();
  });

  it('onTick은 틱마다 tick 바로 뒤에 한 번 불린다(엔진 간 시험이 어디서 갈렸는지 찾는다) — 주행은 그대로', () => {
    const log = { changes: [{ tick: 0, throttle: 1, brake: 0, steer: 0.5, handbrake: false, nitro: false, steerMode: 'direct' as const }], recovers: [], ticks: 50 };
    const seen: number[] = [];
    const watched = replayLog(freshRun(), log, (r) => seen.push(r.ticks));
    expect(seen).toEqual(Array.from({ length: 50 }, (_, k) => k + 1));
    const plain = replayLog(freshRun(), log);
    expect([watched.vehicle.x, watched.vehicle.z, watched.vehicle.yaw]).toEqual([plain.vehicle.x, plain.vehicle.z, plain.vehicle.yaw]);
  });
});

describe('LogPlayer — 나눠 다시 달리기', () => {
  // 키보드 한 바퀴 고정본(해안 — 위 track과 같은 트랙).
  const key = { trackId: fixture.trackId, carId: fixture.carId, surface: fixture.surface as Surface, assists: fixture.assists as AssistLevel };
  const log = decodeInputs(fromBase64(fixture.inputs));
  const fresh = (): SoloRun => startSoloRun(soloStart(key, track));

  it('틱 몇 개씩 나눠 돌려도 한 번에 돈 replayLog와 랩·틱·10m 표지·끝 자세가 같다', () => {
    const whole = replayLog(fresh(), log);
    const run = fresh();
    const player = new LogPlayer(run, log);
    let unfinished = 0;
    while (!player.step(1000)) unfinished++;
    expect(unfinished).toBe(Math.ceil(whole.ticks / 1000) - 1);
    expect(run.lapMs).toBe(fixture.lapMs);
    expect(run.lapMs).toBe(whole.lapMs);
    expect(run.ticks).toBe(whole.ticks);
    expect(run.marks).toEqual(whole.marks);
    expect([run.vehicle.x, run.vehicle.z, run.vehicle.yaw]).toEqual([whole.vehicle.x, whole.vehicle.z, whole.vehicle.yaw]);
  });

  it('트랙 복귀가 조각 경계(1500틱 = 750 × 2)에 걸려도 한 번에 달린 판과 같다', () => {
    const { run: whole, log } = aiWetLap();
    expect(log.recovers).toEqual([1500]);
    const run = freshRun();
    const player = new LogPlayer(run, log);
    player.step(750);
    player.step(750);
    expect(run.ticks).toBe(1500);
    while (!player.step(750));
    expectSameRun(run, whole);
  });

  it('step은 많아야 maxTicks개를 돌고, 끝난 뒤로는(done) 돌지 않는다', () => {
    const run = fresh();
    const player = new LogPlayer(run, { ...log, ticks: 10 });
    expect(player.step(7)).toBe(false);
    expect(player.done).toBe(false);
    expect(run.ticks).toBe(7);
    expect(player.step(7)).toBe(true);
    expect(player.done).toBe(true);
    expect(run.ticks).toBe(10);
    expect(player.step(7)).toBe(true);
    expect(run.ticks).toBe(10);
  });

  it('출발 신호 순간(0틱)의 새 판에서만 만든다', () => {
    const run = fresh();
    run.tick(emptyInput());
    expect(() => new LogPlayer(run, log)).toThrow();
  });
});
