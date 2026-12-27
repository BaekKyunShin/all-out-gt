import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { toBase64 } from '../core/base64';
import { CARS } from '../data/cars';
import { SURFACES } from '../data/challenge';
import { AccountState } from '../online/account';
import { accountKey, accountKeysIn } from '../save/accountKeys';
import { DeferredWriter } from '../save/deferredWriter';
import { GhostStore, type GhostEntry } from '../save/ghostStore';
import { MemStorage } from '../save/storageTestKit';
import { encodeInputs, encodeMotion } from '../sim/race/ghostCodec';
import { SIM_VERSION } from '../sim/version';
import { selectableTracks } from '../ui/menu/screens/setupModel';
import { AccountRecords } from './accountRecords';

/**
 * 기록을 다 채운 계정 둘을 한 브라우저에 두면(PC방) 진짜 localStorage 한도(출처당 약 5M자)를 넘는다 → 서버에 다 보낸 다른 계정 사본을 비우고 쓰는지 본다.
 * 크기는 잰 값에 맞춘다: 서킷 넷 × 노면 셋 × 차 12 = 144판을 이 PC에서 모두 달린 사본이 약 341만 자
 * (docs/plans/2026-12-25-canyon-track/logs.mjs copy — 키보드 시험 운전자의 조작 기록 · 움직임 그대로).
 */
const WEATHER = { dry: 'clear', wet: 'rain', snow: 'snow' } as const;
/** 90초쯤 달린 판: 움직임 초당 30장 · 조작 변화 375번(144판의 평균). */
const MOTION = toBase64(encodeMotion(Array.from({ length: 2700 }, (_, i) => ({ x: i, y: 0, z: 0, yaw: 0, nx: 0, nz: 0, bodyPitch: 0, bodyRoll: 0, steer: 0, speed: 50, brake: false, reverse: false }))));
const INPUTS = toBase64(encodeInputs({ ticks: 10_800, recovers: [], changes: Array.from({ length: 375 }, (_, i) => ({ tick: i * 28, throttle: i % 2, brake: 0, steer: 0, handbrake: false, nitro: false, steerMode: 'keyboard' as const })) }));
const FULL: readonly GhostEntry[] = selectableTracks().flatMap(({ id: trackId }) =>
  SURFACES.flatMap((surface) =>
    CARS.map(({ id: carId }, i): GhostEntry => ({ format: 1, sim: SIM_VERSION, trackId, surface, carId, paint: -1, timeOfDay: 'day', weather: WEATHER[surface], assists: 0, lapMs: 90_000 + i, date: '2026-12-26T00:00:00.000Z', motion: MOTION, inputs: INPUTS, marks: '' })),
  ),
);

/** 그 계정이 전에 이 PC에서 다 채운 사본(unsent = 서버에 못 보낸 판 수). */
function fill(id: number, unsent = 0): void {
  const writer = new DeferredWriter(() => true);
  const ghosts = new GhostStore(localStorage, accountKey(id, 'ghosts'), writer);
  FULL.forEach((e, i) => {
    ghosts.submit(e);
    if (i >= unsent) ghosts.markUpload(e, 'done');
  });
  writer.flush();
  expect(ghosts.persistent).toBe(true);
}
const sizeOf = (id: number): number => localStorage.getItem(accountKey(id, 'ghosts'))?.length ?? 0;
/** 지금 로그인한 계정(2번)이 이 PC에서 144판을 모두 달린다. */
function play(): GhostStore {
  const account = new AccountState(new MemStorage());
  const writer = new DeferredWriter(() => true);
  const records = new AccountRecords(localStorage, account, writer, window);
  account.set({ id: 2, nickname: '을' });
  const { ghosts } = records.current!;
  for (const e of FULL) ghosts.submit(e);
  writer.flush();
  return ghosts;
}
const wipe = (): void => [...accountKeysIn(localStorage).values()].flat().forEach((k) => localStorage.removeItem(k));

beforeEach(wipe);
afterEach(() => {
  wipe();
  vi.restoreAllMocks();
});

describe('다 찬 계정 둘 — 진짜 브라우저 저장소', () => {
  it('앞 계정의 기록이 모두 서버에 있으면 그 사본을 비우고 새 계정의 144판을 다 남긴다', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    fill(1);
    expect(FULL).toHaveLength(144);
    expect(sizeOf(1)).toBeGreaterThan(3_200_000);
    const ghosts = play();
    expect(sizeOf(1)).toBe(0);
    expect(sizeOf(2)).toBeGreaterThan(3_200_000);
    expect(ghosts.persistent).toBe(true);
    expect(warn).not.toHaveBeenCalled();
    // 다시 읽어도 그대로다
    const again = new GhostStore(localStorage, accountKey(2, 'ghosts'), new DeferredWriter(() => true));
    expect(again.pending(SIM_VERSION)).toHaveLength(144);
  });

  it('앞 계정에 못 보낸 기록이 하나라도 있으면 지우지 않고, 새 계정의 기록은 이 창에 있는 동안 메모리에 둔다(알린다)', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    fill(1, 1);
    const before = sizeOf(1);
    const ghosts = play();
    expect(sizeOf(1)).toBe(before);
    expect(sizeOf(2)).toBe(0);
    expect(ghosts.persistent).toBe(false);
    expect(ghosts.pending(SIM_VERSION)).toHaveLength(144);
    expect(warn).toHaveBeenCalledTimes(1);
  });
});
