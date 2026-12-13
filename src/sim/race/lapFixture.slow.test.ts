import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { fromBase64, toBase64 } from '../../core/base64';
import { keyboardDriver } from '../ai/keyboardDriver';
import { MAX_RECORD_TICKS } from '../step';
import { emptyInput } from '../vehicle/types';
import { SIM_VERSION } from '../version';
import { REGEN_LAP_FIXTURE, regenRefusal, staleBaseline } from '../versionGuard';
import { decodeInputs, encodeInputs } from './ghostCodec';
import { GhostRecorder } from './ghostRecorder';
import type { InputLog } from './ghostTypes';
import { replayLog } from './soloReplay';
import { soloStart, startSoloRun, type SoloKey } from './soloStart';

/**
 * 키보드 한 바퀴 조작 고정본(lapFixture.json): 키보드 시험 운전자(ai/keyboardDriver)가 기록 도전 한 판을 결승선까지 돈 조작 기록.
 * 게임(ChallengeSession)과 같이 출발 신호 순간 GhostRecorder.begin, 틱마다 SoloRun.tick 바로 뒤 onTick, 결승선을 지난 틱까지만 남긴다 —
 * 사람이 키보드로 낸 기록과 같은 모양이다(조향 −1·0·1 · 가속·제동 0·1 · 조향 방식 키보드). 온라인 기록판의 서버 검증·입력 검사 시험과
 * E2E가 「진짜 한 바퀴」로 쓴다(자동 주행 판은 키보드 기록이 아니라 받지 않는다).
 * 만든 때의 SIM_VERSION을 적는다: 물리가 바뀌면(저장된 조작이 같은 랩을 못 내면) 실패하고, 버전을 올린 뒤 다시 만든다(versionGuard).
 */
const UPDATE = process.env.UPDATE_LAP_FIXTURE === '1';
const FILE = fileURLToPath(new URL('./lapFixture.json', import.meta.url));
/** 고정본의 칸: 해안 · 911 GT3 RS(S 등급) · 마른 노면 · 보조 0. */
const KEY: SoloKey = { trackId: 'coast', carId: 'porsche-911-gt3-rs', surface: 'dry', assists: 0 };
/** 운전자가 결승선까지 가야 하는 시간 한도(틱, 4분). */
const LIMIT_TICKS = 4 * 60 * 120;

interface LapFixture extends SoloKey {
  /** 만든 때의 SIM_VERSION. */
  sim: number;
  /** 결승 기록(ms) — 이 조작을 지금 물리로 다시 달리면 나와야 하는 값. */
  lapMs: number;
  /** 돈 틱 수·조작 변화 수(읽는 사람용 — inputs와 같아야 한다). */
  ticks: number;
  changes: number;
  /** base64(encodeInputs(조작 기록)). */
  inputs: string;
}

function readFixture(): LapFixture | undefined {
  return existsSync(FILE) ? (JSON.parse(readFileSync(FILE, 'utf8')) as LapFixture) : undefined;
}

const logOf = (fx: LapFixture): InputLog => decodeInputs(fromBase64(fx.inputs));

/** 저장된 조작을 지금 물리로 다시 달린 랩(결승선을 못 지나면 undefined). 서버 검증과 같은 길(soloStart → replayLog). */
function replayLap(fx: LapFixture): number | undefined {
  return replayLog(startSoloRun(soloStart(fx)), logOf(fx)).lapMs;
}

/** 키보드 운전자로 결승선까지 돌며 게임과 같은 방식으로 기록한다. */
function record(): LapFixture {
  const start = soloStart(KEY);
  const run = startSoloRun(start);
  const rec = new GhostRecorder();
  rec.begin(run);
  const drive = keyboardDriver(start.env.track, run.vehicle, start.env.gripScale);
  const input = emptyInput();
  for (let t = 0; t < LIMIT_TICKS && !run.finished; t++) {
    drive(t, input);
    const r = run.tick(input);
    rec.onTick(run, input, r);
  }
  if (run.lapMs === undefined) throw new Error(`키보드 운전자가 ${LIMIT_TICKS / 120}초 안에 결승선을 지나지 못했다 — keyboardDriver나 고정본의 칸(KEY)을 고친다`);
  const log = rec.log();
  return { sim: SIM_VERSION, ...KEY, lapMs: run.lapMs, ticks: log.ticks, changes: log.changes.length, inputs: toBase64(encodeInputs(log)) };
}

describe('키보드 한 바퀴 조작 고정본(lapFixture.json)', () => {
  const saved = readFixture();
  if (UPDATE) {
    it('키보드 운전자로 한 바퀴를 새로 기록해 lapFixture.json을 다시 쓴다 — 저장된 조작의 랩이 바뀌었는데 SIM_VERSION이 그대로면 거절한다', () => {
      const changed = saved && replayLap(saved) !== saved.lapMs ? ['lapFixture'] : [];
      const refusal = regenRefusal({ savedSim: saved?.sim, sim: SIM_VERSION, changed });
      if (refusal) throw new Error(refusal);
      writeFileSync(FILE, `${JSON.stringify(record(), null, 2)}\n`);
    });
    return;
  }

  it('지금 SIM_VERSION으로 만든 것이고, 지금 물리로 다시 달리면 같은 랩이 나온다', () => {
    expect(saved, `lapFixture.json이 없다 — 만든다: ${REGEN_LAP_FIXTURE}`).toBeDefined();
    const fx = saved!;
    const lap = replayLap(fx);
    const problem = staleBaseline({ savedSim: fx.sim, sim: SIM_VERSION, changed: lap === fx.lapMs ? [] : [`lapFixture(랩 ${fx.lapMs} → ${lap})`] });
    if (problem) throw new Error(problem);
  });

  it('게임 기록과 같은 모양: 칸이 KEY, 결승선을 지난 틱에서 끝나고, 사람이 키보드로 낼 수 있는 값만 있다', () => {
    const fx = saved!;
    expect({ trackId: fx.trackId, carId: fx.carId, surface: fx.surface, assists: fx.assists }).toEqual(KEY);
    const log = logOf(fx);
    expect({ ticks: log.ticks, changes: log.changes.length }).toEqual({ ticks: fx.ticks, changes: fx.changes });
    expect(log.ticks).toBeLessThanOrEqual(MAX_RECORD_TICKS);
    // 결승선을 지난 틱이 마지막 틱이다(기록기는 그 뒤를 남기지 않는다)
    const run = replayLog(startSoloRun(soloStart(fx)), log);
    expect(run.ticks).toBe(log.ticks);
    expect(log.recovers).toEqual([]);
    expect(log.changes[0]!.tick).toBe(0);
    for (let k = 1; k < log.changes.length; k++) expect(log.changes[k]!.tick).toBeGreaterThan(log.changes[k - 1]!.tick);
    // 키보드 값만(해안은 급한 굽이가 없어 핸드브레이크는 당기지 않는다 — 참·거짓 어느 쪽이든 키보드 값)
    const valuesOf = <K extends 'steerMode' | 'steer' | 'throttle' | 'brake'>(k: K) => [...new Set(log.changes.map((c) => c[k]))].sort();
    expect(valuesOf('steerMode')).toEqual(['keyboard']);
    expect(valuesOf('steer')).toEqual([-1, 0, 1]);
    expect(valuesOf('throttle')).toEqual([0, 1]);
    expect(valuesOf('brake')).toEqual([0, 1]);
    expect(log.changes.every((c) => c.throttle * c.brake === 0), '가속과 제동을 함께 누르지 않는다').toBe(true);
    expect(log.changes.some((c) => c.nitro), '부스트도 쓴다').toBe(true);
  });
});
