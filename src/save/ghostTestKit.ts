import { toBase64 } from '../core/base64';
import type { Surface } from '../data/challenge';
import { encodeMotion } from '../sim/race/ghostCodec';
import fixture from '../sim/race/lapFixture.json';
import type { AssistLevel } from '../sim/vehicle/assistLevels';
import { accountKey } from './accountKeys';
import { DeferredWriter } from './deferredWriter';
import { GhostStore, STOCK_PAINT, type GhostEntry } from './ghostStore';
import type { StorageLike } from './store';

/** 시험용: 풀리는 가장 작은 움직임(멈춘 한 프레임). 저장소는 풀리지 않는(반투명한 차로 재생할 수 없는) 최고 기록을 받지 않는다. */
export const STILL_MOTION = toBase64(
  encodeMotion([{ x: 0, y: 0, z: 0, yaw: 0, nx: 0, nz: 0, bodyPitch: 0, bodyRoll: 0, steer: 0, speed: 0, brake: false, reverse: false }]),
);

/** 시험용 기록 도전 사본의 키(계정 1). */
export const GHOSTS_KEY = accountKey(1, 'ghosts');

/** 시험용 기록 도전 사본: 계정 1의 키 · 쓰개는 주지 않으면 미루지 않는 것(바로 쓴다). */
export function testGhosts(storage: StorageLike | null, writer = new DeferredWriter(() => false)): GhostStore {
  return new GhostStore(storage, GHOSTS_KEY, writer);
}

/** 시험용: 키보드 한 바퀴 고정본(lapFixture.json)을 서버 줄로 받은 것처럼 조작 기록만 있는 칸 최고(needsRebuild — 다시 달리면 그 랩이 나온다). */
export const bareFixtureEntry = (over: Partial<GhostEntry> = {}): GhostEntry => ({
  format: 1,
  sim: fixture.sim,
  trackId: fixture.trackId,
  surface: fixture.surface as Surface,
  carId: fixture.carId,
  paint: STOCK_PAINT,
  timeOfDay: 'day',
  weather: 'clear',
  assists: fixture.assists as AssistLevel,
  lapMs: fixture.lapMs,
  date: '2026-12-14T00:00:00.000Z',
  motion: '',
  inputs: fixture.inputs,
  marks: '',
  ...over,
});
