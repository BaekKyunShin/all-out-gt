import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { fromBase64, toBase64 } from '../../core/base64';
import { CARS } from '../../data/cars';
import { TRACKS, trackById } from '../../data/tracks';
import type { TrackDef } from '../../data/tracks/types';
import { keyboardDriver } from '../ai/keyboardDriver';
import { buildTrack, type Track } from '../track/track';
import type { AssistLevel } from '../vehicle/assistLevels';
import { flatTrack } from '../vehicle/testTracks';
import { emptyInput, type DriverInput } from '../vehicle/types';
import { decodeInputs, encodeInputs } from './ghostCodec';
import { GhostRecorder } from './ghostRecorder';
import type { SoloRun } from './soloRun';
import { replayLog } from './soloReplay';
import { soloStart, soloStartOn, startSoloRun, type SoloStart } from './soloStart';
import { SIM_VERSION } from '../version';
import { regenRefusal, staleBaseline } from '../versionGuard';

/**
 * 기록 도전 물리 기준값: 경우(트랙 × 보조 단계 × 각본)마다 저장해 둔 조작 기록(출발 신호부터 30초)을 새 SoloRun에서 다시 돌려
 * 끝 상태가 그대로인지 본다. 물리 코드(차량·충돌·진행 판정)가 바뀌면 깨진다 — 데이터(다른 차·노면 접지·트랙)는 물리 입력 지문
 * (src/sim/simFingerprint.test.ts)이 본다. 파일에는 만든 때의 SIM_VERSION을 적는다: 끝 상태가 바뀌었는데 SIM_VERSION이 그대로면
 * 실패하고 다시 만들기도 거절한다 → src/sim/version.ts의 SIM_VERSION을 올린 뒤 기준 파일을 모두 다시 만든다(versionGuard.ts REGEN_BASELINES).
 * 조작은 각본 운전자가 만들어 JSON에 저장하므로 AI를 고쳐도 깨지지 않는다(온라인 기록판 검증과 같은 길).
 */
const UPDATE = process.env.UPDATE_SOLO_GOLDEN === '1';
/** 기준값만 다시 만드는 명령(처음 만들 때·경우를 더할 때). */
const REGEN = 'UPDATE_SOLO_GOLDEN=1 npx vitest run --project unit src/sim/race/soloGolden.test.ts';
const FILE = fileURLToPath(new URL('./soloGolden.json', import.meta.url));
const TICKS = 3600;
const CAR = CARS.find((c) => c.id === 'porsche-911-gt3-rs')!;

interface End {
  x: number;
  z: number;
  yaw: number;
  speed: number;
  nitro: number;
  marks: number;
}

/** 비교할 끝 상태(JSON에 키가 빠져도 건너뛰지 않게 정해 둔다). */
const END_KEYS = ['x', 'z', 'yaw', 'speed', 'nitro', 'marks'] as const satisfies readonly (keyof End)[];

/**
 * 기준값 경우(JSON 키: 보조 0단계는 트랙 id 그대로, 그 밖은 `<트랙>@level<단계>`).
 * 각본 race = 트랙을 도는 키보드 운전자(ai/keyboardDriver), pulses = 평지 미끄러짐 되풀이(아래 pulseDriver).
 */
interface Case {
  key: string;
  build: () => Track;
  /** 지은 트랙 → 시작 상태(기록 도전·검증과 같은 soloStart). */
  start: (track: Track) => SoloStart;
  level: AssistLevel;
  script: 'race' | 'pulses';
}

const onTrack = (def: TrackDef, level: AssistLevel): Case => ({
  key: level === 0 ? def.id : `${def.id}@level${level}`,
  build: () => buildTrack(def.layout),
  start: (track) => soloStart({ trackId: def.id, carId: CAR.id, surface: 'dry', assists: level }, track),
  level,
  script: 'race',
});

const CASES: readonly Case[] = [
  ...TRACKS.map((def) => onTrack(def, 0)),
  onTrack(trackById('city')!, 1),
  onTrack(trackById('proving')!, 2),
  { key: 'flat@level1', build: flatTrack, start: (track) => soloStartOn({ track, startS: 0 }, CAR, 'dry', 1), level: 1, script: 'pulses' },
];

interface Golden {
  /** base64(encodeInputs(조작 기록)). */
  inputs: string;
  end: End;
}

interface GoldenFile {
  /** 만든 때의 SIM_VERSION. */
  sim: number;
  cases: Record<string, Golden>;
}

function freshRun(c: Case, track: Track): SoloRun {
  return startSoloRun(c.start(track));
}

function endOf(run: SoloRun): End {
  const v = run.vehicle;
  return { x: v.x, z: v.z, yaw: v.yaw, speed: v.speed, nitro: v.nitro, marks: run.marks.length };
}

/** 평지 각본: 출발 뒤 가속하다가, 꺾으며 가속(미끄러짐 시작) → 가속을 놓고 반대로 잡기를 되풀이한다(틱 수). */
const PULSE_FROM = 240;
const PULSE_SLIDE = 40;
const PULSE_CATCH = 100;

/**
 * 열린 루프 평지 각본: 트랙션 보조 없이(보조 1단계) 핸드브레이크 없는 미끄러짐이 짧게 시작·끝나고 0.8초쯤 뒤 다시 시작하는 경로를 지난다.
 * 트랙 주행 각본은 미끄러짐이 길게 이어져 이 경로(드리프트 의도의 시작값)가 결과에 드러나지 않는다.
 */
function pulseDriver(t: number, out: DriverInput): void {
  const k = (t - PULSE_FROM) % (PULSE_SLIDE + PULSE_CATCH);
  const sliding = t < PULSE_FROM || k < PULSE_SLIDE;
  out.steerMode = 'keyboard';
  out.throttle = sliding ? 1 : 0;
  out.steer = t < PULSE_FROM ? 0 : sliding ? -1 : 1;
  out.brake = 0;
  out.handbrake = false;
  out.nitro = false;
}

function record(c: Case): Golden {
  const track = c.build();
  const run = freshRun(c, track);
  const drive = c.script === 'race' ? keyboardDriver(track, run.vehicle) : pulseDriver;
  const rec = new GhostRecorder();
  rec.begin(run);
  const input = emptyInput();
  for (let t = 0; t < TICKS; t++) {
    drive(t, input);
    const r = run.tick(input);
    rec.onTick(run, input, r);
  }
  return { inputs: toBase64(encodeInputs(rec.log())), end: endOf(run) };
}

/** 저장된 조작을 지금 물리로 다시 돌린 끝 상태. */
function replayEnd(c: Case, g: Golden): End {
  return endOf(replayLog(freshRun(c, c.build()), decodeInputs(fromBase64(g.inputs))));
}

/** 끝 상태에서 달라진 값(「x 874.51 → 874.52」). */
function endDiff(saved: End, now: End): string[] {
  return END_KEYS.filter((k) => now[k] !== saved[k]).map((k) => `${k} ${saved[k]} → ${now[k]}`);
}

function readGolden(): GoldenFile | undefined {
  if (!existsSync(FILE)) return undefined;
  const raw = JSON.parse(readFileSync(FILE, 'utf8')) as Partial<GoldenFile>;
  return typeof raw.sim === 'number' && raw.cases && typeof raw.cases === 'object' ? (raw as GoldenFile) : undefined;
}

describe('기록 도전 물리 기준값(저장된 조작 30초 다시 달리기)', () => {
  const saved = readGolden();
  if (UPDATE) {
    it('각본 운전자로 경우마다 조작을 새로 만들어 soloGolden.json을 다시 쓴다 — 저장된 조작의 끝 상태가 바뀌었는데 SIM_VERSION이 그대로면 거절한다', () => {
      // 물리가 바뀌었는지는 저장된 조작을 지금 물리로 다시 돌려 본다(각본 운전자만 고친 것은 물리 변화가 아니다).
      const changed = CASES.filter((c) => {
        const g = saved?.cases[c.key];
        return g !== undefined && endDiff(g.end, replayEnd(c, g)).length > 0;
      }).map((c) => c.key);
      const refusal = regenRefusal({ savedSim: saved?.sim, sim: SIM_VERSION, changed });
      if (refusal) throw new Error(refusal);
      const cases: Record<string, Golden> = {};
      for (const c of CASES) cases[c.key] = record(c);
      const file: GoldenFile = { sim: SIM_VERSION, cases };
      writeFileSync(FILE, `${JSON.stringify(file, null, 2)}\n`);
    });
    return;
  }

  it('soloGolden.json은 지금 SIM_VERSION으로 만든 것이다', () => {
    expect(saved, `soloGolden.json이 없거나 SIM_VERSION이 적혀 있지 않다 — 만든다: ${REGEN}`).toBeDefined();
    const problem = staleBaseline({ savedSim: saved!.sim, sim: SIM_VERSION, changed: [] });
    if (problem) throw new Error(problem);
  });

  for (const c of CASES) {
    it(`${c.key}: porsche-911-gt3-rs · 마른 노면 · 보조 ${c.level}단계로 저장된 조작을 다시 돌리면 끝 상태가 비트 단위로 같다`, () => {
      const g = saved?.cases[c.key];
      expect(g, `soloGolden.json에 ${c.key}가 없다 — 만든다: ${REGEN}`).toBeDefined();
      expect(decodeInputs(fromBase64(g!.inputs)).ticks).toBe(TICKS);
      const diff = endDiff(g!.end, replayEnd(c, g!));
      if (diff.length > 0) throw new Error(`${diff.join(', ')} — ${staleBaseline({ savedSim: saved!.sim, sim: SIM_VERSION, changed: [c.key] })}`);
    });
  }
});
