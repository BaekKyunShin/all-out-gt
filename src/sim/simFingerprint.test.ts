import { createHash, type Hash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { CARS } from '../data/cars';
import { SURFACE_GRIP } from '../data/challenge';
import { TRACKS } from '../data/tracks';
import { DEFAULT_STEERING } from '../input/steeringFilter';
import { soloStart } from './race/soloStart';
import { MARK_M, SIM_STEP } from './step';
import { SURFACES } from './track/surfaces';
import { buildTrack } from './track/track';
import { ASSIST_LEVELS, assistsFor } from './vehicle/assistLevels';
import { calibrate } from './vehicle/calibrate';
import { SIM_VERSION } from './version';
import { regenRefusal, staleBaseline } from './versionGuard';

/**
 * 물리 입력 지문: 저장된 조작 기록이 같은 주행을 내는 데 쓰는 데이터 전부를 해시해 simFingerprint.json에 SIM_VERSION과 함께 둔다.
 * - car:<id> — 12종 calibrate 결과(차 스펙·목표 성능·엔진 데이터·게임 배수가 모두 여기로 모인다)
 * - surfaceGrip — 노면 접지(SURFACE_GRIP: 마름·젖음·눈) · assists — 보조 단계마다의 묶음(assistsFor)
 * - track:<id> — 트랙 표본 배열 전부 + 길이·간격 + 출발선·시작 자리·시작 부스트(soloStart)
 * - constants — SIM_STEP · MARK_M · 키보드 조향 필터(DEFAULT_STEERING) · 노면 종류 표(아스팔트·잔디… 마찰·구름저항)
 * 기준값 시험(race/soloGolden.test.ts)은 911 한 대·마른 노면의 끝 상태만 보므로 다른 차의 스펙·젖은/눈 접지·잔디 마찰이 바뀌어도
 * 깨지지 않는다 — 여기가 그 구멍을 막는다(물리 공식, 곧 코드가 바뀐 것은 기준값이 본다).
 * 해시는 숫자를 float64 비트 그대로(반올림 없이), 객체는 키 순서로 읽는다: 같은 엔진(V8)·같은 코드면 실행마다 같다.
 * 다른 엔진에서 같은지는 보장하지 않는다(calibrate 이분법·트랙의 CatmullRomCurve3가 Math를 쓴다 — 설계 5절 R-4).
 */
const UPDATE = process.env.UPDATE_SIM_FINGERPRINT === '1';
/** 지문만 다시 만드는 명령(처음 만들 때). SIM_VERSION을 올렸으면 versionGuard의 REGEN_BASELINES로 기준 파일을 모두. */
const REGEN = 'UPDATE_SIM_FINGERPRINT=1 npx vitest run --project unit src/sim/simFingerprint.test.ts';
const FILE = fileURLToPath(new URL('./simFingerprint.json', import.meta.url));

interface Fingerprint {
  /** 만든 때의 SIM_VERSION. */
  sim: number;
  /** parts 전체의 해시. */
  hash: string;
  /** 부분마다의 해시(무엇이 바뀌었는지 알리려고). */
  parts: Record<string, string>;
}

const f64 = new DataView(new ArrayBuffer(8));

/** 값을 해시에 넣는다: 숫자는 float64 비트(리틀 엔디언), 배열·형식 배열은 길이와 함께, 객체는 키 순서로. */
function feed(h: Hash, v: unknown): void {
  if (typeof v === 'number') {
    f64.setFloat64(0, v, true);
    h.update('n').update(new Uint8Array(f64.buffer));
  } else if (typeof v === 'string') h.update(`s${v.length}:${v}`);
  else if (typeof v === 'boolean') h.update(v ? 'T' : 'F');
  else if (v === undefined) h.update('u');
  else if (v === null) h.update('z');
  else if (ArrayBuffer.isView(v)) {
    // 형식 배열은 바이트 그대로(이 기기의 바이트 순서 — 지금 쓰는 모든 기기가 리틀 엔디언).
    h.update(`a${v.constructor.name}${v.byteLength}:`).update(new Uint8Array(v.buffer, v.byteOffset, v.byteLength));
  } else if (Array.isArray(v)) {
    h.update(`[${v.length}`);
    for (const x of v) feed(h, x);
    h.update(']');
  } else if (typeof v === 'object') {
    const o = v as Record<string, unknown>;
    const keys = Object.keys(o).sort();
    h.update(`{${keys.length}`);
    for (const k of keys) {
      feed(h, k);
      feed(h, o[k]);
    }
    h.update('}');
  } else throw new Error(`지문에 넣을 수 없는 값: ${typeof v}`);
}

function digest(v: unknown): string {
  const h = createHash('sha256');
  feed(h, v);
  return h.digest('hex');
}

/** 트랙의 공개 표본 배열 전부(형식 배열인 필드)와 길이·간격. */
function trackSamples(def: (typeof TRACKS)[number]): unknown {
  const track = buildTrack(def.layout);
  const samples: Record<string, unknown> = { length: track.length, count: track.count, spacing: track.spacing };
  for (const [k, v] of Object.entries(track)) if (ArrayBuffer.isView(v)) samples[k] = v;
  const start = soloStart({ trackId: def.id, carId: CARS[0]!.id, surface: 'dry', assists: 0 }, track);
  return { samples, startS: start.env.startS, grid: start.grid, nitro: start.nitro };
}

function fingerprint(): Fingerprint {
  const parts: Record<string, string> = {};
  for (const spec of CARS) parts[`car:${spec.id}`] = digest(calibrate(spec));
  parts.surfaceGrip = digest(SURFACE_GRIP);
  parts.assists = digest(ASSIST_LEVELS.map((level) => [level, assistsFor(level)]));
  for (const def of TRACKS) parts[`track:${def.id}`] = digest(trackSamples(def));
  parts.constants = digest({ SIM_STEP, MARK_M, steering: DEFAULT_STEERING, tireSurfaces: SURFACES });
  return { sim: SIM_VERSION, hash: digest(parts), parts };
}

/** 저장된 지문과 달라진 부분(새로 생기거나 없어진 것 포함). */
function changedParts(saved: Fingerprint | undefined, now: Fingerprint): string[] {
  if (!saved) return Object.keys(now.parts);
  const names = new Set([...Object.keys(saved.parts), ...Object.keys(now.parts)]);
  return [...names].filter((k) => saved.parts[k] !== now.parts[k]).sort();
}

const saved: Fingerprint | undefined = existsSync(FILE) ? (JSON.parse(readFileSync(FILE, 'utf8')) as Fingerprint) : undefined;

describe('물리 입력 지문(차 12종 보정값 · 노면 접지 · 보조 묶음 · 트랙 표본·시작 자리 · 물리 상수)', () => {
  if (UPDATE) {
    it('simFingerprint.json을 다시 쓴다 — 물리 입력이 바뀌었는데 SIM_VERSION이 그대로면 거절한다', () => {
      const now = fingerprint();
      const refusal = regenRefusal({ savedSim: saved?.sim, sim: SIM_VERSION, changed: saved && saved.hash === now.hash ? [] : changedParts(saved, now) });
      if (refusal) throw new Error(refusal);
      writeFileSync(FILE, `${JSON.stringify(now, null, 2)}\n`);
    });
    return;
  }

  it('저장된 지문과 같고, 같은 SIM_VERSION으로 만든 것이다(물리 입력이 바뀌면 SIM_VERSION을 올리고 다시 만든다)', () => {
    expect(saved, `src/sim/simFingerprint.json이 없다 — 만든다: ${REGEN}`).toBeDefined();
    const now = fingerprint();
    const changed = saved!.hash === now.hash ? [] : changedParts(saved, now);
    const problem = staleBaseline({ savedSim: saved!.sim, sim: SIM_VERSION, changed });
    if (problem) throw new Error(problem);
  });
});
