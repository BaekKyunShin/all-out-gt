import { describe, expect, it, vi } from 'vitest';
import { fromBase64, toBase64 } from '../core/base64';
import { CARS } from '../data/cars';
import { resolveConditions } from '../data/conditions';
import { PROVING_GROUND } from '../data/tracks/proving';
import { carBestOf, needsRebuild, type GhostEntry, type GhostStore } from '../save/ghostStore';
import { GHOSTS_KEY, testGhosts } from '../save/ghostTestKit';
import { FakeWindow, MemStorage } from '../save/storageTestKit';
import { followLine } from '../sim/ai/testDriver';
import { decodeInputs, decodeMarks, decodeMotion } from '../sim/race/ghostCodec';
import { gridSlots } from '../sim/race/session';
import { SoloRun } from '../sim/race/soloRun';
import { replayLog } from '../sim/race/soloReplay';
import { soloStart, startSoloRun } from '../sim/race/soloStart';
import { buildTrack } from '../sim/track/track';
import { assistsFor } from '../sim/vehicle/assistLevels';
import { calibrate } from '../sim/vehicle/calibrate';
import { emptyInput } from '../sim/vehicle/types';
import { Vehicle } from '../sim/vehicle/vehicle';
import { MAX_RECORD_TICKS } from '../sim/step';
import { SIM_VERSION } from '../sim/version';
import { formatLapTime } from '../ui/hud/format';
import { TOO_LONG_NOTE } from './challengeOutcome';
import { ChallengeSession, type ChallengeSetup } from './challengeSession';

const track = buildTrack(PROVING_GROUND.layout);
const CAR = CARS.find((c) => c.id === 'porsche-911-gt3-rs')!;
const slot = gridSlots(1, PROVING_GROUND.startS, track.length)[0]!;
const START = { s: slot.s, lateral: slot.lateral };
const SETUP: ChallengeSetup = { carId: CAR.id, paint: 0x2366c4, trackId: 'proving', timeOfDay: 'day', weather: 'clear', assists: 0 };

function session(store: GhostStore, setup = SETUP, options?: { keepInputs?: boolean }): ChallengeSession {
  return new ChallengeSession(store, setup, track, new Vehicle(calibrate(CAR)), options);
}

/** 검증처럼: 기록의 칸(트랙·차·노면·보조)만으로 새 판을 지어 조작 기록을 다시 달린다. */
function replayEntry(e: GhostEntry): SoloRun {
  return replayLog(startSoloRun(soloStart(e, track)), decodeInputs(fromBase64(e.inputs)));
}

/** 한 판을 끝내 저장해 둔 저장소(목표가 있는 상태). */
function storeWithBest(pace = 1): { store: GhostStore; lapMs: number } {
  const store = testGhosts(new MemStorage());
  const s = session(store);
  const lapMs = lap(s, pace);
  s.finish();
  return { store, lapMs };
}

/** 결승선까지 달린다(최대 150초). */
function lap(s: ChallengeSession, pace = 1): number {
  const input = emptyInput();
  for (let t = 0; t < 120 * 150 && !s.run.finished; t++) s.tick(followLine(track, s.run.vehicle, input, 1, pace));
  expect(s.run.finished).toBe(true);
  return s.run.lapMs!;
}

describe('ChallengeSession', () => {
  it('코스(랭킹 화면이 여는 것)는 이 판의 트랙 × 날씨의 노면(안개는 마른 노면)', () => {
    const store = testGhosts(new MemStorage());
    expect(session(store).course).toEqual({ trackId: 'proving', surface: 'dry' });
    expect(session(store, { ...SETUP, weather: 'fog' }).course).toEqual({ trackId: 'proving', surface: 'dry' });
    expect(session(store, { ...SETUP, weather: 'rain' }).course).toEqual({ trackId: 'proving', surface: 'wet' });
    expect(session(store, { ...SETUP, weather: 'snow' }).course).toEqual({ trackId: 'proving', surface: 'snow' });
  });

  it('기록이 없으면 겨룰 목표도 시간 차도 없다', () => {
    const s = session(testGhosts(new MemStorage()));
    expect(s.target).toBeUndefined();
    expect(s.targetEntry).toBeUndefined();
    expect(s.opponent).toBeUndefined();
    expect(s.opponentEntry).toBeUndefined();
    const input = emptyInput();
    for (let t = 0; t < 600; t++) s.tick(followLine(track, s.run.vehicle, input));
    expect(s.run.progress.distance).toBeGreaterThan(0);
    expect(s.gapMs()).toBeUndefined();
  });

  it('첫 판을 끝내면 첫 기록으로 저장하고, 그 주행이 목표가 된다', () => {
    const store = testGhosts(new MemStorage());
    const s = session(store);
    const lapMs = lap(s);
    const f = s.finish();
    expect(f.saved).toBe(true);
    expect(f.result.newBest).toBe(true);
    expect(f.view.kind).toBe('first');
    expect(f.entry).toMatchObject({ format: 1, sim: SIM_VERSION, ...SETUP, surface: 'dry', lapMs });
    // 시작 자리는 기록에 적지 않는다(검증은 기록의 칸으로 soloStart가 다시 낸다 — 보낸 값을 믿지 않는다).
    expect(f.entry).not.toHaveProperty('startS');
    expect(f.entry).not.toHaveProperty('lateral');
    expect(f.entry).not.toHaveProperty('gridS');
    expect(store.slot('proving', 'dry')?.best).toEqual(f.entry);
    expect(s.target?.lapMs).toBe(lapMs);
    expect(s.targetEntry).toBe(f.entry);
    // 움직임·표지는 결승선까지(뒤 감속 주행은 남기지 않는다): 4틱마다 한 프레임, 10m마다 한 표지.
    expect(decodeMotion(fromBase64(f.entry!.motion)).length).toBe(Math.floor(s.run.ticks / 4) + 1);
    expect(decodeMarks(fromBase64(f.entry!.marks))).toHaveLength(s.run.marks.length);
  });

  it('목표를 모르고 출발한 판(targetUnknown — 내 기록을 받지 못한 채)이 사본 기준 첫 기록이면 결과는 unknown(「첫 기록」이라 단정하지 않는다), 견줄 기록이 있으면 그대로 — 다시 준비하면 풀린다', () => {
    const store = testGhosts(new MemStorage());
    const s = session(store);
    s.targetUnknown = true;
    const lapMs = lap(s);
    const f = s.finish();
    expect(f.view.kind).toBe('unknown');
    expect(f.view.title).toBeUndefined();
    expect(f.view.rows).toEqual([{ k: '이번', v: formatLapTime(lapMs) }]);
    // 기록은 그대로 저장한다(서버 답이 오면 합쳐진다)
    expect(f.saved).toBe(true);
    expect(store.slot('proving', 'dry')?.best).toEqual(f.entry);
    // 다시 준비한 판은 목표를 아는 판에서 시작한다(Game이 출발 전에 다시 정한다)
    s.reset();
    expect(s.targetUnknown).toBe(false);
    // 견줄 기록이 있는 판(prevBestMs)은 목표를 모르고 출발했어도 지금 그대로
    s.targetUnknown = true;
    lap(s, 0.95);
    expect(s.finish().view.kind).not.toBe('unknown');
  });

  it('저장한 조작 기록만으로 새 차가 같은 랩을 다시 낸다(온라인 기록판 검증의 바탕)', () => {
    const store = testGhosts(new MemStorage());
    const s = session(store);
    const lapMs = lap(s);
    const entry = s.finish().entry!;
    expect(replayEntry(entry).lapMs).toBe(lapMs);
  });

  it('결승 뒤에 더 달려도 기록은 결승선에서 끝난다', () => {
    const s = session(testGhosts(new MemStorage()));
    lap(s);
    const ticks = s.run.ticks;
    const input = emptyInput();
    for (let t = 0; t < 240; t++) s.tick(followLine(track, s.run.vehicle, input));
    const entry = s.finish().entry!;
    expect(decodeMotion(fromBase64(entry.motion)).length).toBe(Math.floor(ticks / 4) + 1);
    expect(decodeInputs(fromBase64(entry.inputs)).ticks).toBe(ticks);
  });

  it('다시 시작하면 출발 자리에 새 차 상태로 서고, 같은 조작이면 출발선부터 표지마다 시간 차가 정확히 0이다', () => {
    const s = session(testGhosts(new MemStorage()));
    const first = lap(s);
    s.finish();
    s.run.vehicle.nitro = 0.1;
    s.reset();
    expect(s.run.ticks).toBe(0);
    expect(s.run.vehicle.speed).toBe(0);
    expect(s.run.vehicle.nitro).toBe(1);
    // 출발선(첫 표지) 전에는 시간 차가 없다.
    expect(s.run.progress.distance).toBeLessThan(0);
    expect(s.gapMs()).toBeUndefined();
    const input = emptyInput();
    let compared = 0;
    while (!s.run.finished) {
      s.tick(followLine(track, s.run.vehicle, input));
      if (s.run.finished) break;
      const gap = s.gapMs();
      if (s.run.marks.length === 0) {
        expect(gap).toBeUndefined();
        continue;
      }
      expect(gap).toBe(0);
      compared++;
    }
    expect(compared).toBeGreaterThan(120 * 60);
    // 끝까지 같은 랩(다시 시작이 차를 새것과 같게 되돌린다) → 같은 시각은 신기록이 아니다.
    expect(s.run.lapMs).toBe(first);
    expect(s.gapMs()).toBe(0);
    const f = s.finish();
    expect(f.result.newBest).toBe(false);
    expect(f.view.kind).toBe('tie');
  });

  it('시간 차는 마지막으로 지난 표지에서 잰 값, 목표가 다음 표지를 이미 지났으면 그 뒤로 흐른 시간이 바닥', () => {
    const { store } = storeWithBest(0.85);
    const s = session(store);
    const input = emptyInput();
    let prevMarks = 0;
    let changes = 0;
    let gap: number | undefined;
    for (let t = 0; t < 120 * 20; t++) {
      s.tick(followLine(track, s.run.vehicle, input));
      gap = s.gapMs();
      const k = s.run.marks.length - 1;
      if (k < 0) {
        expect(gap).toBeUndefined();
        continue;
      }
      const atMark = s.run.marks[k]! - s.opponent!.markAt(k)!;
      expect(gap).toBe(Math.max(atMark, s.run.timeMs - s.opponent!.markAt(k + 1)!));
      if (s.run.marks.length !== prevMarks) changes++;
      prevMarks = s.run.marks.length;
    }
    expect(changes).toBeGreaterThan(20);
    // 더 빠른 조작이라 앞선다(음수).
    expect(gap!).toBeLessThan(0);
  });

  it('표지를 지난 뒤 멈춰 서 있으면 시간 차가 굳지 않고 계속 늘어난다', () => {
    const { store } = storeWithBest();
    const s = session(store);
    const input = emptyInput();
    while (s.run.marks.length < 30) s.tick(followLine(track, s.run.vehicle, input));
    const stop = { ...emptyInput(), brake: 1 };
    for (let t = 0; t < 120 * 10 && Math.abs(s.run.vehicle.speed) > 0.05; t++) s.tick(stop);
    expect(Math.abs(s.run.vehicle.speed)).toBeLessThan(0.05);
    const marks = s.run.marks.length;
    const before = s.gapMs()!;
    let last = before;
    for (let t = 0; t < 120 * 3; t++) {
      s.tick(stop);
      const gap = s.gapMs()!;
      expect(gap).toBeGreaterThanOrEqual(last);
      last = gap;
    }
    expect(s.run.marks.length).toBe(marks);
    expect(last - before).toBeCloseTo(3000, 0);
  });

  it('신기록이면 다음 판의 목표가 이번 주행이 되고, 끝난 판의 시간 차는 겨룬 기록과의 최종 차로 남는다', () => {
    const s = session(testGhosts(new MemStorage()));
    const slow = lap(s, 0.85);
    s.finish();
    s.reset();
    const fast = lap(s);
    expect(fast).toBeLessThan(slow);
    expect(s.gapMs()).toBeCloseTo(fast - slow, 6);
    const f = s.finish();
    expect(f.view.kind).toBe('best');
    // 다음 판의 목표는 이번 주행, 끝난 판(감속 주행)의 상대는 겨룬 기록 그대로.
    expect(s.target?.lapMs).toBe(fast);
    expect(s.targetEntry?.lapMs).toBe(fast);
    expect(s.opponent?.lapMs).toBe(slow);
    expect(s.opponentEntry?.lapMs).toBe(slow);
    expect(s.gapMs()).toBeCloseTo(fast - slow, 6);
    s.reset();
    expect(s.opponent?.lapMs).toBe(fast);
    expect(s.opponentEntry).toBe(f.entry);
  });

  it('못 깬 판이 같은 묶음의 바로 전 판보다 빨랐으면 결과 안내에 「직전보다 …초 빨라졌습니다」(느렸으면 없음)', () => {
    const { store, lapMs: best } = storeWithBest();
    const s = session(store);
    expect(s.previousMs).toBeUndefined();
    const slow = lap(s, 0.85);
    const a = s.finish();
    expect(a.view.kind).toBe('slower');
    // 묶음의 첫 판: 견줄 바로 전 판이 없다.
    expect(a.view.note).toBeUndefined();
    expect(s.previousMs).toBe(slow);
    s.reset();
    const better = lap(s, 0.9);
    expect(better).toBeLessThan(slow);
    expect(better).toBeGreaterThan(best + 200);
    const b = s.finish();
    expect(b.view.kind).toBe('slower');
    const cs = Math.round((Math.floor(slow) - Math.floor(better)) / 10);
    expect(b.view.note).toBe(`직전보다 ${(cs / 100).toFixed(2)}초 빨라졌습니다`);
    expect(s.previousMs).toBe(better);
    s.reset();
    lap(s, 0.85);
    // 바로 전 판보다 느렸다: 나무라지 않는다.
    expect(s.finish().view.note).toBeUndefined();
  });

  it('같은 저장소로 새로 만들면 저장된 기록을 풀어 목표로 둔다', () => {
    const store = testGhosts(new MemStorage());
    const a = session(store);
    const lapMs = lap(a);
    a.finish();
    const b = session(store);
    expect(b.targetEntry?.lapMs).toBe(lapMs);
    expect(b.target?.lapMs).toBe(lapMs);
  });

  it('저장된 움직임·표지가 깨졌으면 목표 없이 시작한다(예외 없이)', () => {
    const base = session(testGhosts(new MemStorage()));
    lap(base);
    const entry = base.finish().entry!;
    const broken = [
      { motion: '@@ 깨진 글자' },
      { motion: 'AAAA' }, // 3바이트: 프레임 수도 못 읽는다
      { motion: toBase64(new Uint8Array(4)) }, // 프레임 0개
      { marks: 'AAA' }, // 2바이트: 표지 하나(4바이트)가 안 된다
    ];
    for (const patch of broken) {
      // 저장소는 풀 수 없는 기록을 submit으로 받지 않는다 — 저장된 원문이 깨진 경우(바이트 손상·옛 판)를 만든다.
      const mem = new MemStorage();
      const rx7 = { ...entry, carId: 'mazda-rx7', lapMs: entry.lapMs + 9000 };
      const saved = { [CAR.id]: carBestOf(entry), 'mazda-rx7': carBestOf(rx7) };
      mem.setItem(GHOSTS_KEY, JSON.stringify({ version: 2, slots: { 'proving:dry': { best: { ...entry, ...patch }, cars: saved } } }));
      const store = testGhosts(mem);
      let s: ChallengeSession | undefined;
      expect(() => (s = session(store))).not.toThrow();
      expect(s!.target).toBeUndefined();
      expect(s!.targetEntry).toBeUndefined();
      expect(s!.opponent).toBeUndefined();
      expect(s!.gapMs()).toBeUndefined();
      // 풀 수 없는 최고 기록은 저장소가 읽을 때 버리고(설정 화면이 알린다), 차별 최고는 남긴다.
      expect(store.slot('proving', 'dry')?.best).toBeUndefined();
      const cars = store.slot('proving', 'dry')?.cars ?? {};
      expect(Object.fromEntries(Object.entries(cars).map(([id, c]) => [id, c.lapMs]))).toEqual({ [CAR.id]: entry.lapMs, 'mazda-rx7': entry.lapMs + 9000 });
      expect(store.dropped).toBe(true);
    }
  });

  it('칸 최고가 아직 움직임을 만들지 않은 기록(서버에서 받음 — 조작 기록을 받기 전 · 받은 뒤)이면 목표 없이 시작하고 버리지 않는다(되살리기를 기다린다)', () => {
    const row = { sim: SIM_VERSION, trackId: 'proving', surface: 'dry', carId: CAR.id, assists: 0, lapMs: 60000, date: '2026-12-10T00:00:00.000Z' } as const;
    for (const fill of [(st: GhostStore) => st.applyServer([row]), (st: GhostStore) => st.applyCourseBest({ ...row, inputs: 'AAAA' })]) {
      const store = testGhosts(new MemStorage());
      fill(store);
      const discard = vi.spyOn(store, 'discardBest');
      const s = session(store);
      expect(s.target).toBeUndefined();
      expect(s.targetEntry).toBeUndefined();
      expect(s.opponent).toBeUndefined();
      expect(discard).not.toHaveBeenCalled();
      expect(needsRebuild(store.slot('proving', 'dry')!.best!)).toBe(true);
      expect(store.dropped).toBe(false);
    }
  });

  it('retarget: 출발 전에 되살린 칸 최고를 이번 판 목표로 삼는다 — 아직 움직임이 없으면 목표 없이 그대로', () => {
    const base = session(testGhosts(new MemStorage()));
    lap(base);
    const e = base.finish().entry!;
    const store = testGhosts(new MemStorage());
    store.applyCourseBest({ sim: e.sim, trackId: e.trackId, surface: e.surface, carId: e.carId, assists: e.assists, lapMs: e.lapMs, date: e.date, inputs: e.inputs });
    const s = session(store);
    s.retarget();
    expect(s.opponent).toBeUndefined();
    expect(s.target).toBeUndefined();

    expect(store.restoreBest(e, e.motion, e.marks)).toBe(true);
    s.retarget();
    expect(s.opponent?.lapMs).toBe(e.lapMs);
    expect(s.opponentEntry?.motion).toBe(e.motion);
    expect(s.target).toBe(s.opponent);
    expect(s.targetEntry).toBe(s.opponentEntry);
  });

  it('retarget: 출발한 판의 상대는 바꾸지 않는다 — 되살린 기록은 다음 판부터 목표', () => {
    const base = session(testGhosts(new MemStorage()));
    lap(base);
    const e = base.finish().entry!;
    const store = testGhosts(new MemStorage());
    store.applyCourseBest({ sim: e.sim, trackId: e.trackId, surface: e.surface, carId: e.carId, assists: e.assists, lapMs: e.lapMs, date: e.date, inputs: e.inputs });
    const s = session(store);
    s.tick(emptyInput());
    expect(store.restoreBest(e, e.motion, e.marks)).toBe(true);
    s.retarget();
    expect(s.opponent).toBeUndefined();
    expect(s.opponentEntry).toBeUndefined();
    expect(s.gapMs()).toBeUndefined();
    s.reset();
    expect(s.opponent?.lapMs).toBe(e.lapMs);
    expect(s.opponentEntry?.motion).toBe(e.motion);
  });

  it('firstRun: 판을 준비할 때(출발 전 retarget 포함) 그 코스에 칸 최고가 없었던 판만 — 반투명한 차로 풀지 못한 칸 최고(조작 기록 받기 전 · 되살리기 전)가 있으면 첫 판이 아니다', () => {
    const empty = session(testGhosts(new MemStorage()));
    expect(empty.firstRun).toBe(true);
    // 결승해 칸 최고가 생겨도 그 판은 첫 판 그대로(결과 판 「첫 기록」과 같은 판), 다음 판부터 아니다
    lap(empty);
    const e = empty.finish().entry!;
    expect(empty.firstRun).toBe(true);
    empty.reset();
    expect(empty.firstRun).toBe(false);

    const row = { sim: e.sim, trackId: e.trackId, surface: e.surface, carId: e.carId, assists: e.assists, lapMs: e.lapMs, date: e.date } as const;
    for (const fill of [(st: GhostStore) => st.applyServer([row]), (st: GhostStore) => st.applyCourseBest({ ...row, inputs: e.inputs })]) {
      const store = testGhosts(new MemStorage());
      fill(store);
      const s = session(store);
      expect(s.opponent).toBeUndefined();
      expect(s.firstRun).toBe(false);
    }
    // 판을 준비한 뒤 출발 전에 칸 최고가 들어오면(「내 기록」 답) retarget이 다시 본다
    const store = testGhosts(new MemStorage());
    const s = session(store);
    expect(s.firstRun).toBe(true);
    store.applyServer([row]);
    s.retarget();
    expect(s.firstRun).toBe(false);
  });

  it('다시 준비하면(reset — Game이 같은 설정으로 묶음을 다시 쓸 때 · 다시 시작) 그 사이 사본에 생긴 칸 최고가 이번 판 상대 — 같은 기록이면 다시 풀지 않는다', () => {
    const store = testGhosts(new MemStorage());
    const a = session(store);
    expect(a.opponent).toBeUndefined();
    // 그 사이 같은 사본에 칸 최고가 생긴다(서버 답이 합쳐져 메뉴에서 되살아난 기록과 같다 — 여기서는 다른 묶음의 한 판)
    const b = session(store);
    const fast = lap(b, 0.9);
    b.finish();
    a.reset();
    expect(a.opponent?.lapMs).toBe(fast);
    expect(a.opponentEntry).toBe(store.slot('proving', 'dry')!.best);
    const target = a.target;
    a.reset();
    expect(a.target, '같은 기록이면 다시 풀지 않는다').toBe(target);
  });

  it('이 PC의 느린 기록을 목표로 쥔 묶음도 다시 준비하면 그 사이 사본에 온 더 빠른 칸 최고와 겨룬다', () => {
    const store = testGhosts(new MemStorage());
    const a = session(store);
    const slow = lap(a, 0.8);
    a.finish();
    a.reset();
    expect(a.opponent?.lapMs).toBe(slow);
    const b = session(store);
    const fast = lap(b);
    b.finish();
    expect(fast).toBeLessThan(slow);
    a.reset();
    expect(a.opponent?.lapMs).toBe(fast);
  });

  it('⌫ 다시 시작(같은 묶음 reset): 방금 낸 신기록과 겨루고(다시 풀지 않는다), 다른 탭이 낸 더 빠른 기록이 사본에 합쳐지면 그것과 겨룬다', () => {
    const mem = new MemStorage();
    const win = new FakeWindow();
    const store = testGhosts(mem);
    store.listen(win);
    const s = session(store);
    const first = lap(s, 0.85);
    s.finish();
    const firstTarget = s.target;
    s.reset();
    expect(s.opponent?.lapMs).toBe(first);
    expect(s.target, '방금 낸 기록은 다시 풀지 않는다(이번 주행 그대로)').toBe(firstTarget);
    const better = lap(s, 0.95);
    expect(s.finish().result.newBest).toBe(true);
    const betterTarget = s.target;
    s.reset();
    expect(s.opponent?.lapMs).toBe(better);
    expect(s.target).toBe(betterTarget);
    // 다른 탭(같은 저장소의 다른 사본)이 더 빠른 판을 낸다 → storage 알림으로 이 탭 사본에 합쳐진다
    const other = session(testGhosts(mem));
    const fastest = lap(other, 1);
    other.finish();
    expect(fastest).toBeLessThan(better);
    win.fire(GHOSTS_KEY);
    expect(store.slot('proving', 'dry')!.best!.lapMs).toBe(fastest);
    s.reset();
    expect(s.opponent?.lapMs).toBe(fastest);
  });

  it('깨진 기록을 버린 뒤 끝낸 판은 그 칸의 첫 기록이 되어 다음 판의 목표가 된다', () => {
    const base = session(testGhosts(new MemStorage()));
    lap(base);
    const entry = base.finish().entry!;
    const mem = new MemStorage();
    mem.setItem(GHOSTS_KEY, JSON.stringify({ version: 2, slots: { 'proving:dry': { best: { ...entry, motion: 'AAAA' }, cars: { [CAR.id]: carBestOf(entry) } } } }));
    const store = testGhosts(mem);
    const s = session(store);
    const lapMs = lap(s);
    const f = s.finish();
    expect(f.saved).toBe(true);
    expect(f.view.kind).toBe('first');
    expect(store.slot('proving', 'dry')?.best?.lapMs).toBe(lapMs);
    expect(s.target?.lapMs).toBe(lapMs);
  });

  it('keepInputs: false(자동 주행)면 조작 기록을 남기지 않는다', () => {
    const store = testGhosts(new MemStorage());
    const s = session(store, SETUP, { keepInputs: false });
    lap(s);
    const f = s.finish();
    expect(f.entry!.inputs).toBe('');
    expect(store.slot('proving', 'dry')?.best?.inputs).toBe('');
    expect(f.entry!.motion.length).toBeGreaterThan(0);
  });

  it('저장소가 받지 않는 기록이어도 결과는 돌려주고 목표는 그대로다', () => {
    const store = testGhosts(new MemStorage());
    const s = session(store, { ...SETUP, paint: Number.NaN });
    lap(s);
    let f: ReturnType<ChallengeSession['finish']> | undefined;
    expect(() => (f = s.finish())).not.toThrow();
    expect(f!.saved).toBe(false);
    expect(f!.view.kind).toBe('first');
    expect(f!.view.rows[0]!.k).toBe('이번');
    // 「다음 판부터는 방금 달린 그대로 …」는 저장했을 때만.
    expect(f!.view.note).toBeUndefined();
    expect(store.slot('proving', 'dry')).toBeUndefined();
    expect(s.target).toBeUndefined();
  });

  it('저장하지 않는 판(받지 않는 기록·10분 넘은 판)도 그 차의 화면 시각(물리와 상관없이 가장 빠른 것)과 견준다', () => {
    const { store: first, lapMs: best } = storeWithBest();
    const e = first.slot('proving', 'dry')!.best!;
    // 옛 물리의 최고(best) + 지금 물리의 그 차 항목(더 느림): 차 항목 시각은 best + 5초, 화면 시각은 best
    const mem = new MemStorage();
    mem.setItem(GHOSTS_KEY, JSON.stringify({ version: 2, slots: { 'proving:dry': { best: { ...e, sim: SIM_VERSION - 1 }, cars: { [CAR.id]: { ...carBestOf(e), lapMs: best + 5000 } } } } }));
    const want = { newBest: false, carBest: false, prevBestMs: best, prevCarBestMs: best };
    const rejected = session(testGhosts(mem), { ...SETUP, paint: Number.NaN });
    lap(rejected);
    expect(rejected.finish().result).toEqual(want);
    const tooLong = session(testGhosts(mem));
    const hold = { ...emptyInput(), brake: 1 };
    for (let t = 0; t <= MAX_RECORD_TICKS; t++) tooLong.tick(hold);
    lap(tooLong);
    expect(tooLong.finish().result).toEqual(want);
  });

  it('저장소가 받지 않는 기록이 목표보다 빨라도: 앞선 차이(−)만 쓰고, 목표·저장소는 그대로다', () => {
    const { store, lapMs: slow } = storeWithBest(0.85);
    const s = session(store, { ...SETUP, paint: Number.NaN });
    const fast = lap(s);
    expect(fast).toBeLessThan(slow);
    const f = s.finish();
    expect(f.saved).toBe(false);
    expect(f.view.kind).toBe('unsaved');
    expect(f.view.rows[2]!.v.startsWith('−')).toBe(true);
    expect(f.view.note).toBe('기록을 저장하지 못했습니다');
    expect(store.slot('proving', 'dry')?.best?.lapMs).toBe(slow);
    expect(s.target?.lapMs).toBe(slow);
  });

  it('결승선을 지나고 결과를 내기 전에 다시 시작해도 그 판의 기록은 저장한다', () => {
    const store = testGhosts(new MemStorage());
    const s = session(store);
    const lapMs = lap(s);
    s.reset();
    expect(store.slot('proving', 'dry')?.best?.lapMs).toBe(lapMs);
    // 결과를 낸 판으로 센다(다음 판의 「직전보다 …」가 이 판과 견준다).
    expect(s.previousMs).toBe(lapMs);
    expect(s.opponent?.lapMs).toBe(lapMs);
  });

  it('달리다 다시 시작한 판은 결과를 내지 않고, 다음 판의 기록에는 새 판만 남는다', () => {
    const store = testGhosts(new MemStorage());
    const s = session(store);
    const input = emptyInput();
    for (let t = 0; t < 120 * 5; t++) s.tick(followLine(track, s.run.vehicle, input));
    s.reset();
    expect(store.slot('proving', 'dry')).toBeUndefined();
    expect(s.previousMs).toBeUndefined();
    const lapMs = lap(s);
    const entry = s.finish().entry!;
    expect(decodeInputs(fromBase64(entry.inputs)).ticks).toBe(s.run.ticks);
    expect(decodeMotion(fromBase64(entry.motion)).length).toBe(Math.floor(s.run.ticks / 4) + 1);
    expect(replayEntry(entry).lapMs).toBe(lapMs);
  });

  it('그립·보조는 기록 조건(날씨·보조 단계)에서 정한다', () => {
    const setup: ChallengeSetup = { ...SETUP, weather: 'rain', assists: 2 };
    const s = session(testGhosts(new MemStorage()), setup);
    const v = new Vehicle(calibrate(CAR));
    v.placeAt(track, START.s, START.lateral);
    const manual = new SoloRun(v, { track, startS: PROVING_GROUND.startS, gripScale: resolveConditions('day', 'rain').grip, assists: assistsFor(2) });
    const input = emptyInput();
    for (let t = 0; t < 120 * 15; t++) {
      followLine(track, s.run.vehicle, input, 0.82);
      s.tick(input);
      manual.tick(input);
    }
    expect(s.run.vehicle.x).toBe(manual.vehicle.x);
    expect(s.run.vehicle.z).toBe(manual.vehicle.z);
    expect(s.run.vehicle.speed).toBe(manual.vehicle.speed);
  });

  it('finish는 결승선을 지난 판에만, 같은 판에 두 번 불러도 한 번만 낸다', () => {
    const s = session(testGhosts(new MemStorage()));
    expect(() => s.finish()).toThrow();
    lap(s);
    const f = s.finish();
    expect(s.finish()).toBe(f);
  });

  it('10분(기록 한도)이 넘은 판: 결승해 시각은 보이지만 저장하지 않고(차별 최고 시각도), 결과 판에 그렇다고 쓴다', () => {
    const { store, lapMs: best } = storeWithBest();
    const s = session(store);
    // 출발선 뒤에서 10분 넘게 서 있다가 달린다(자리를 비우고 창을 켜 둔 판).
    const hold = { ...emptyInput(), brake: 1 };
    for (let t = 0; t <= MAX_RECORD_TICKS; t++) s.tick(hold);
    const lapMs = lap(s);
    expect(lapMs).toBeGreaterThan(600_000);
    const f = s.finish();
    expect(f.saved).toBe(false);
    expect(f.entry).toBeUndefined();
    expect(f.result).toEqual({ newBest: false, carBest: false, prevBestMs: best, prevCarBestMs: best });
    expect(f.view.kind).toBe('unsaved');
    expect(f.view.note).toBe(TOO_LONG_NOTE);
    expect(f.view.rows.map((row) => row.k)).toEqual(['이번', '최고', '차이']);
    expect(f.view.rows[0]!.v).toBe(formatLapTime(lapMs));
    expect(store.slot('proving', 'dry')).toEqual({ best: expect.objectContaining({ lapMs: best }), cars: { [CAR.id]: expect.objectContaining({ lapMs: best }) } });
    expect(s.target?.lapMs).toBe(best);
    // 자리를 비운 판은 「직전보다 …초 빨라졌습니다」의 견줄 판으로 삼지 않는다.
    expect(s.previousMs).toBeUndefined();
    expect(s.finish()).toBe(f);
  });

  it('첫 판이 10분을 넘으면 「첫 기록」이라 하지 않는다: 시각과 안내만, 저장소는 비어 있고 다음 판도 첫 판', () => {
    const store = testGhosts(new MemStorage());
    const s = session(store);
    const hold = { ...emptyInput(), brake: 1 };
    for (let t = 0; t <= MAX_RECORD_TICKS; t++) s.tick(hold);
    const lapMs = lap(s);
    const f = s.finish();
    expect(f.view).toEqual({ kind: 'unsaved', rows: [{ k: '이번', v: formatLapTime(lapMs) }], note: TOO_LONG_NOTE });
    expect(store.slot('proving', 'dry')).toBeUndefined();
    expect(s.target).toBeUndefined();
    // 다음 판은 다시 기록한다.
    s.reset();
    const next = lap(s);
    const g = s.finish();
    expect(g.saved).toBe(true);
    expect(g.view.kind).toBe('first');
    expect(store.slot('proving', 'dry')?.best?.lapMs).toBe(next);
  });
});

/** 상대 닉네임(설계 2-3의 예). */
const NAME = '달리는거북이';

/** 남의 기록(RivalGhost가 되살려 넘기는 것과 같은 꼴 — 움직임·표지가 있는 메모리 기록): 다른 저장소에서 한 판을 끝낸 기록. */
function rivalEntry(pace = 1): GhostEntry {
  const s = session(testGhosts(new MemStorage()));
  lap(s, pace);
  return s.finish().entry!;
}

describe('ChallengeSession 상대(setRival — 남의 기록과 겨루기)', () => {
  it('상대를 두면 이번 판 상대(반투명한 차 · 시간 차)는 상대 기록이고 이름은 닉네임 — 내 칸 최고(target)는 그대로 읽는다', () => {
    const { store, lapMs: mine } = storeWithBest(0.85);
    const entry = rivalEntry();
    const s = session(store);
    expect(s.opponent?.lapMs).toBe(mine);
    expect(s.opponentName, '내 최고 기록이면 이름 없음').toBeUndefined();
    s.setRival({ entry, name: NAME });
    expect(s.opponentEntry).toBe(entry);
    expect(s.opponent?.lapMs).toBe(entry.lapMs);
    expect(s.opponentName).toBe(NAME);
    expect(s.target?.lapMs).toBe(mine);
    expect(s.targetEntry).toBe(store.slot('proving', 'dry')!.best);
    expect(s.firstRun).toBe(false);
    // 상대와 같은 조작으로 달리면 표지마다 시간 차가 0 안팎(상대 표지는 Float32) — 내 최고(훨씬 느림)와 견준 값이 아니다
    const input = emptyInput();
    let compared = 0;
    for (let t = 0; t < 120 * 150 && !s.run.finished; t++) {
      s.tick(followLine(track, s.run.vehicle, input));
      if (s.run.finished || s.run.marks.length === 0) continue;
      expect(Math.abs(s.gapMs()!)).toBeLessThan(0.01);
      compared++;
    }
    expect(s.run.finished).toBe(true);
    expect(compared).toBeGreaterThan(120 * 30);
    expect(s.gapMs()).toBe(0);
    const f = s.finish();
    // 결과는 상대와 견준다(같은 시각) — 내 판은 내 사본에 그대로 내고, 내 신기록은 안내 한 줄
    expect(f.view.kind).toBe('rivalTie');
    expect(f.view.rows).toEqual([
      { k: '이번', v: formatLapTime(entry.lapMs), tone: 'best' },
      { k: NAME, v: formatLapTime(entry.lapMs), name: true },
      { k: '차이', v: '±0.000' },
    ]);
    expect(f.view.mine).toBe('best');
    expect(f.saved).toBe(true);
    expect(f.result.newBest).toBe(true);
    expect(store.slot('proving', 'dry')?.best).toBe(f.entry);
  });

  it('결과 종류: 이김(이 코스 첫 기록) · 짐(직전보다 빨라짐) · 목표를 모르고 출발한 판은 내 기록 소식 unknown', () => {
    const slowRival = rivalEntry(0.85);
    const fastRival = rivalEntry(1);
    const store = testGhosts(new MemStorage());
    const s = session(store);
    s.setRival({ entry: slowRival, name: NAME });
    lap(s);
    const win = s.finish();
    expect(win.view).toMatchObject({ kind: 'rivalWin', title: '상대를 이겼습니다', mine: 'first', note: '이 코스 첫 기록입니다' });
    expect(win.view.rows.map((r) => r.k)).toEqual(['이번', NAME, '차이']);
    expect(win.view.rows[2]!.tone).toBe('gain');
    expect(store.slot('proving', 'dry')?.best).toBe(win.entry);

    s.setRival({ entry: fastRival, name: NAME });
    s.reset();
    const slow = lap(s, 0.85);
    const lose = s.finish();
    expect(lose.view.kind).toBe('rivalLose');
    expect(lose.view.rows[1]).toEqual({ k: NAME, v: formatLapTime(fastRival.lapMs), name: true });
    expect(lose.view.mine).toBeUndefined();
    // 바로 전 판(이긴 판)보다 느렸다: 나무라지 않는다
    expect(lose.view.note).toBeUndefined();
    s.reset();
    const better = lap(s, 0.9);
    expect(better).toBeLessThan(slow);
    const again = s.finish();
    expect(again.view.kind).toBe('rivalLose');
    const cs = Math.round((Math.floor(slow) - Math.floor(better)) / 10);
    expect(again.view.note).toBe(`직전보다 ${(cs / 100).toFixed(2)}초 빨라졌습니다`);

    const unknown = session(testGhosts(new MemStorage()));
    unknown.setRival({ entry: slowRival, name: NAME });
    unknown.targetUnknown = true;
    lap(unknown);
    expect(unknown.finish().view).toMatchObject({ kind: 'rivalWin', mine: 'unknown' });
  });

  it('상대 판이 10분(기록 한도)을 넘으면 저장하지 않고, 줄은 「이번 · 닉네임 · 차이」(상대와)', () => {
    const { store, lapMs: best } = storeWithBest();
    const entry = rivalEntry(0.85);
    const s = session(store);
    s.setRival({ entry, name: NAME });
    const hold = { ...emptyInput(), brake: 1 };
    for (let t = 0; t <= MAX_RECORD_TICKS; t++) s.tick(hold);
    const lapMs = lap(s);
    const f = s.finish();
    expect(f.saved).toBe(false);
    expect(f.entry).toBeUndefined();
    expect(f.view.kind).toBe('unsaved');
    expect(f.view.note).toBe(TOO_LONG_NOTE);
    expect(f.view.rows.map((r) => r.k)).toEqual(['이번', NAME, '차이']);
    expect(f.view.rows[0]!.v).toBe(formatLapTime(lapMs));
    expect(f.view.rows[1]!.v).toBe(formatLapTime(entry.lapMs));
    expect(store.slot('proving', 'dry')?.best?.lapMs).toBe(best);
  });

  it('신기록을 내도 상대는 바뀌지 않는다(내 칸 최고 target만 이번 주행) — 같은 기록으로 다시 부르면 아무 일도 하지 않는다', () => {
    const entry = rivalEntry();
    const store = testGhosts(new MemStorage());
    const s = session(store);
    s.setRival({ entry, name: NAME });
    const playback = s.opponent;
    // Game이 프레임마다 불러도(같은 기록 · 새 감싸개) 다시 풀지 않는다
    s.setRival({ entry, name: NAME });
    expect(s.opponent).toBe(playback);
    const first = lap(s, 0.85);
    const a = s.finish();
    expect(a.result.newBest).toBe(true);
    expect(a.view.mine).toBe('first');
    expect(s.target?.lapMs).toBe(first);
    expect(s.opponent).toBe(playback);
    s.reset();
    expect(s.opponent).toBe(playback);
    expect(s.opponentEntry).toBe(entry);
    expect(s.opponentName).toBe(NAME);
    expect(s.firstRun).toBe(false);
    const better = lap(s, 0.9);
    const b = s.finish();
    expect(b.result.newBest).toBe(true);
    expect(b.view.mine).toBe('best');
    expect(s.target?.lapMs).toBe(better);
    s.setRival({ entry, name: NAME });
    s.reset();
    expect(s.opponent).toBe(playback);
    expect(s.opponentName).toBe(NAME);
  });

  it('상대를 지우면: 첫 틱 전이면 이번 판부터, 출발한 뒤면 이번 판(결과까지)은 상대 그대로이고 다음 판부터 칸 최고', () => {
    const { store, lapMs: mine } = storeWithBest(0.85);
    const entry = rivalEntry();
    const s = session(store);
    s.setRival({ entry, name: NAME });
    s.setRival(undefined);
    expect(s.opponent?.lapMs).toBe(mine);
    expect(s.opponentEntry).toBe(store.slot('proving', 'dry')!.best);
    expect(s.opponentName).toBeUndefined();

    s.setRival({ entry, name: NAME });
    s.tick(emptyInput());
    s.setRival(undefined);
    expect(s.opponentEntry).toBe(entry);
    expect(s.opponentName).toBe(NAME);
    const better = lap(s, 0.9);
    expect(s.finish().view.kind).toBe('rivalLose');
    s.reset();
    // 다음 판은 내 칸 최고(방금 낸 신기록)
    expect(s.opponent?.lapMs).toBe(better);
    expect(s.opponentEntry).toBe(store.slot('proving', 'dry')!.best);
    expect(s.opponentName).toBeUndefined();
  });

  it('첫 틱 뒤에 둔 상대는 다음 판부터 — 이번 판은 내 최고 기록과 겨루고 결과도 지금 규칙', () => {
    const { store, lapMs: mine } = storeWithBest(0.85);
    const entry = rivalEntry(0.9);
    const s = session(store);
    s.tick(emptyInput());
    s.setRival({ entry, name: NAME });
    expect(s.opponent?.lapMs).toBe(mine);
    expect(s.opponentName).toBeUndefined();
    lap(s);
    expect(s.gapMs()).toBeCloseTo(s.run.lapMs! - mine, 6);
    expect(s.finish().view.kind).toBe('best');
    s.reset();
    expect(s.opponentEntry).toBe(entry);
    expect(s.opponentName).toBe(NAME);
  });

  it('firstRun · 출발 전 retarget은 내 사본 칸 최고 기준 그대로 — 되살린 내 칸 최고는 target만, 상대는 그대로', () => {
    const rival = rivalEntry();
    const empty = session(testGhosts(new MemStorage()));
    empty.setRival({ entry: rival, name: NAME });
    expect(empty.firstRun, '내 기록이 없는 코스라 첫 판').toBe(true);

    const e = rivalEntry(0.85);
    const store = testGhosts(new MemStorage());
    store.applyCourseBest({ sim: e.sim, trackId: e.trackId, surface: e.surface, carId: e.carId, assists: e.assists, lapMs: e.lapMs, date: e.date, inputs: e.inputs });
    const s = session(store);
    s.setRival({ entry: rival, name: NAME });
    expect(s.firstRun).toBe(false);
    expect(store.restoreBest(e, e.motion, e.marks)).toBe(true);
    s.retarget();
    expect(s.target?.lapMs).toBe(e.lapMs);
    expect(s.targetEntry?.motion).toBe(e.motion);
    expect(s.opponentEntry).toBe(rival);
    expect(s.opponentName).toBe(NAME);
    // 상대를 지우면 되살린 칸 최고와 겨룬다
    s.setRival(undefined);
    expect(s.opponentEntry).toBe(s.targetEntry);
  });

  it('다른 코스(트랙 · 노면) 기록이면 경고 한 줄 남기고 무시한다 — 지금 상대 그대로', () => {
    const { store, lapMs: mine } = storeWithBest();
    const entry = rivalEntry();
    const s = session(store);
    s.setRival({ entry, name: NAME });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      for (const other of [{ ...rivalEntry(0.9), trackId: 'coast' }, { ...rivalEntry(0.9), surface: 'wet' as const }]) {
        warn.mockClear();
        expect(() => s.setRival({ entry: other, name: 'rivalB' })).not.toThrow();
        expect(warn).toHaveBeenCalledTimes(1);
        expect(s.opponentEntry).toBe(entry);
        expect(s.opponentName).toBe(NAME);
      }
    } finally {
      warn.mockRestore();
    }
    s.setRival(undefined);
    expect(s.opponent?.lapMs).toBe(mine);
  });

  it('풀 수 없는 상대 기록이면 던지지 않고(경고 한 번) 내 최고 기록과 겨룬다 — 같은 기록을 다시 줘도 다시 풀지 않는다', () => {
    const { store, lapMs: mine } = storeWithBest();
    const broken = { ...rivalEntry(0.9), motion: 'AAAA' };
    const s = session(store);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      expect(() => s.setRival({ entry: broken, name: NAME })).not.toThrow();
      s.setRival({ entry: broken, name: NAME });
      expect(warn).toHaveBeenCalledTimes(1);
    } finally {
      warn.mockRestore();
    }
    expect(s.opponent?.lapMs).toBe(mine);
    expect(s.opponentName).toBeUndefined();
    lap(s, 0.9);
    expect(s.finish().view.kind).not.toMatch(/^rival/);
  });
});
