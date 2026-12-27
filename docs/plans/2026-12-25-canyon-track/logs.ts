import { toBase64 } from '../../../src/core/base64';
import { CARS } from '../../../src/data/cars';
import { SURFACES, type Surface } from '../../../src/data/challenge';
import { GhostStore, type GhostEntry } from '../../../src/save/ghostStore';
import { DeferredWriter } from '../../../src/save/deferredWriter';
import { keyboardDriver, type KeyboardStyle } from '../../../src/sim/ai/keyboardDriver';
import { encodeInputs, encodeMotion } from '../../../src/sim/race/ghostCodec';
import { GhostRecorder } from '../../../src/sim/race/ghostRecorder';
import { checkInputLog } from '../../../src/sim/race/inputLogCheck';
import { soloStart, startSoloRun } from '../../../src/sim/race/soloStart';
import { emptyInput } from '../../../src/sim/vehicle/types';
import { SIM_VERSION } from '../../../src/sim/version';

/** 조작 기록 · 계정 사본의 크기 재기(logs.mjs가 부른다): 키보드 시험 운전자의 버릇 넷(assistLaps.slow.test.ts와 같다)으로 기록 도전 한 판씩. */
const STYLES: readonly (readonly [string, KeyboardStyle])[] = [
  ['기본', {}],
  ['공격', { corner: 0.9 }],
  ['카운터', { countersteer: 0.3 }],
  ['카운터+공격', { corner: 0.9, countersteer: 0.3 }],
];
const WEATHER = { dry: 'clear', wet: 'rain', snow: 'snow' } as const;

export interface Row { trackId: string; car: string; surface: Surface; style: string; lapMs: number | null; ticks: number; changes: number; recovers: number; chars: number; problem?: string; entry?: GhostEntry }

/** cars = 차 번호들. all이 거짓이면 기본 버릇만(사본용 — 움직임까지 담은 기록을 같이 낸다). */
export function measure(trackId: string, cars: readonly number[], all = true): Row[] {
  const out: Row[] = [];
  for (const i of cars) for (const surface of SURFACES) for (const [style, habit] of all ? STYLES : STYLES.slice(0, 1)) {
    const carId = CARS[i]!.id, start = soloStart({ trackId, carId, surface, assists: 0 });
    const run = startSoloRun(start), rec = new GhostRecorder(), input = emptyInput();
    rec.begin(run);
    const drive = keyboardDriver(start.env.track, run.vehicle, start.env.gripScale, habit);
    for (let t = 0; t < 4 * 60 * 120 && !run.finished; t++) { drive(t, input); const r = run.tick(input); rec.onTick(run, input, r); }
    const log = rec.log(), inputs = toBase64(encodeInputs(log));
    const row: Row = { trackId, car: carId, surface, style, lapMs: run.lapMs ?? null, ticks: log.ticks, changes: log.changes.length, recovers: log.recovers.length, chars: inputs.length, problem: checkInputLog(log) };
    if (!all && run.lapMs !== undefined) row.entry = { format: 1, sim: SIM_VERSION, trackId, surface, carId, paint: -1, timeOfDay: 'day', weather: WEATHER[surface], assists: 0, lapMs: run.lapMs, date: '2026-12-26T00:00:00.000Z', motion: toBase64(encodeMotion(rec.motion)), inputs, marks: '' };
    out.push(row);
  }
  return out;
}

/** 그 기록들을 모두 낸 이 PC의 계정 사본(저장되는 글자 그대로). */
export function copyOf(entries: readonly GhostEntry[]): { text: string; pending: number } {
  let text = '';
  const storage = { getItem: () => text || null, setItem: (_: string, v: string) => void (text = v), removeItem: () => void (text = '') };
  const store = new GhostStore(storage, 'copy', new DeferredWriter(() => false));
  for (const e of entries) store.submit(e);
  return { text, pending: store.pending(SIM_VERSION).length };
}
