import { fromBase64 } from '../../core/base64';
import { CARS } from '../../data/cars';
import { TRACKS, trackById } from '../../data/tracks';
import type { TrackDef } from '../../data/tracks/types';
import { buildTrack, type Track } from '../track/track';
import type { AssistLevel } from '../vehicle/assistLevels';
import { flatTrack } from '../vehicle/testTracks';
import { decodeInputs } from './ghostCodec';
import type { SoloRun } from './soloRun';
import { replayLog } from './soloReplay';
import { soloStart, soloStartOn, startSoloRun, type SoloStart } from './soloStart';

/**
 * 기록 도전 물리 기준값(soloGolden.json)의 경우 정의(시험 도구 — 게임은 쓰지 않는다). 기준값 시험(soloGolden.test.ts)과
 * 엔진 간 결정론 시험(determinism.engines.test.ts)이 같은 경우를 같은 길로 다시 달린다.
 */

/** 경우마다 조작을 남기는 틱 수(출발 신호부터 30초). */
export const SOLO_GOLDEN_TICKS = 3600;
export const SOLO_GOLDEN_CAR = CARS.find((c) => c.id === 'porsche-911-gt3-rs')!;

export interface SoloGoldenEnd {
  x: number;
  z: number;
  yaw: number;
  speed: number;
  nitro: number;
  marks: number;
}

/** 비교할 끝 상태(JSON에 키가 빠져도 건너뛰지 않게 정해 둔다). */
export const SOLO_GOLDEN_END_KEYS = ['x', 'z', 'yaw', 'speed', 'nitro', 'marks'] as const satisfies readonly (keyof SoloGoldenEnd)[];

/**
 * 기준값 경우(JSON 키: 보조 0단계는 트랙 id 그대로, 그 밖은 `<트랙>@level<단계>`).
 * 각본 race = 트랙을 도는 키보드 운전자(ai/keyboardDriver), pulses = 평지 미끄러짐 되풀이(soloGolden.test.ts의 pulseDriver).
 */
export interface SoloGoldenCase {
  key: string;
  build: () => Track;
  /** 지은 트랙 → 시작 상태(기록 도전·검증과 같은 soloStart). */
  start: (track: Track) => SoloStart;
  level: AssistLevel;
  script: 'race' | 'pulses';
}

const onTrack = (def: TrackDef, level: AssistLevel): SoloGoldenCase => ({
  key: level === 0 ? def.id : `${def.id}@level${level}`,
  build: () => buildTrack(def.layout),
  start: (track) => soloStart({ trackId: def.id, carId: SOLO_GOLDEN_CAR.id, surface: 'dry', assists: level }, track),
  level,
  script: 'race',
});

export const SOLO_GOLDEN_CASES: readonly SoloGoldenCase[] = [
  ...TRACKS.map((def) => onTrack(def, 0)),
  onTrack(trackById('city')!, 1),
  onTrack(trackById('proving')!, 2),
  {
    key: 'flat@level1',
    build: flatTrack,
    start: (track) => soloStartOn({ track, startS: 0 }, SOLO_GOLDEN_CAR, 'dry', 1),
    level: 1,
    script: 'pulses',
  },
];

export interface SoloGoldenEntry {
  /** base64(encodeInputs(조작 기록)). */
  inputs: string;
  end: SoloGoldenEnd;
}

export interface SoloGoldenFile {
  /** 만든 때의 SIM_VERSION. */
  sim: number;
  cases: Record<string, SoloGoldenEntry>;
}

export function soloGoldenEnd(run: SoloRun): SoloGoldenEnd {
  const v = run.vehicle;
  return { x: v.x, z: v.z, yaw: v.yaw, speed: v.speed, nitro: v.nitro, marks: run.marks.length };
}

/** 저장된 조작을 지금 물리로 새 판에서 다시 돌린 끝 상태. */
export function replaySoloGolden(c: SoloGoldenCase, inputs: string): SoloGoldenEnd {
  return soloGoldenEnd(replayLog(startSoloRun(c.start(c.build())), decodeInputs(fromBase64(inputs))));
}

/** 끝 상태에서 달라진 값(「x 874.51 → 874.52」). JSON은 −0을 0으로 적으므로 −0과 0은 가르지 않는다. */
export function soloGoldenEndDiff(saved: SoloGoldenEnd, now: SoloGoldenEnd): string[] {
  return SOLO_GOLDEN_END_KEYS.filter((k) => now[k] !== saved[k]).map((k) => `${k} ${saved[k]} → ${now[k]}`);
}
