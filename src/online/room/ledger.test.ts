import { describe, expect, it } from 'vitest';
import { roundEntry, type AiHit, type Sight } from './aiEntry';
import { emptyLog, follow, LATE_MS, Ledger, openLedger, type AiLog } from './ledger';
import { decodePoses, encodePoses, ENTRY_MAX, isPoseBatch, splitBatch, type PoseSample } from './poseCodec';
import { ROOM_MAX } from './protocol';

/** AI의 장부: 줄의 바이트와, 방이 받아 주는 줄. */

const GO = 1_800_000_000_000;
const hit = (tick: number, more: Partial<AiHit> = {}): AiHit => ({ tick, ai: 1, x: 0.12, z: -0.034, yaw: 0.0123, vx: -8.5, vz: 3.25, yawRate: 1.5, ...more });
const sight = (tick: number, more: Partial<Sight> = {}): Sight => ({ tick, ai: null, x: 1234.56, y: 12.34, z: -987.65, yaw: 3.1, speed: 61.2, ...more });
const pose = (tick: number): PoseSample =>
  ({ tick, distance: 5, flags: 0, frame: { x: 1, y: 0, z: 2, yaw: 0, nx: 0, nz: 0, bodyPitch: 0, bodyRoll: 0, steer: 0, speed: 30, brake: false, reverse: false } });
const at = (tick: number): number => GO + (tick * 1000) / 120;
const book = (ai = 3): Ledger => new Ledger({ goAt: GO, ai: Array.from({ length: ai }, () => 0) });

describe('장부의 줄', () => {
  it('보내는 꼴로 반올림한 값은 바이트를 거쳐도 비트까지 그대로다(적은 PC와 받은 PC가 같은 값을 쓴다)', () => {
    const entries = [hit(1234), hit(9), hit(16_000_000, { x: 4.9999, vz: -59.99, yawRate: -9.9 }), sight(77), sight(100_000, { yaw: -3.14159, speed: -8 }), sight(5, { yaw: 3.14159 })].map(roundEntry);
    expect(splitBatch(encodePoses([pose(8)], entries))!.entries).toStrictEqual(entries);
    expect(entries.map(roundEntry)).toStrictEqual(entries);
    expect(entries[0]!.x).toBeCloseTo(0.12, 3);
  });

  it('자세와 한 묶음으로 간다. 방은 자세만 떼어 남에게 넘긴다', () => {
    const both = splitBatch(encodePoses([pose(8), pose(16)], [roundEntry(hit(12))]))!;
    expect(isPoseBatch(both.poses!)).toBe(true);
    expect(both.poses).toEqual(encodePoses([pose(8), pose(16)]));
    expect(splitBatch(encodePoses([], [roundEntry(hit(12))]))).toMatchObject({ poses: undefined, entries: [{ tick: 12 }] });
    const plain = encodePoses([pose(8)]);
    expect(splitBatch(plain)).toEqual({ poses: plain, entries: [] });
    expect(() => encodePoses([], [])).toThrow();
    expect(() => encodePoses([], Array.from({ length: ENTRY_MAX + 1 }, (_, k) => hit(k)))).toThrow();
  });

  it('꼴이 틀린 바이트는 버린다', () => {
    const good = encodePoses([pose(8)], [roundEntry(hit(12))]);
    for (const cut of [1, 2, 3, good.length - 1]) expect(splitBatch(good.subarray(0, cut))).toBeUndefined();
    for (const [k, v] of [[0, 3], [1, 2], [1, 8], [2, 0], [2, 2], [2, ENTRY_MAX + 1]] as const) expect(splitBatch(Uint8Array.from(good, (b, i) => (i === k ? v : b)))).toBeUndefined();
  });
});

describe('방의 장부', () => {
  it('받은 차례로 쌓고, 새로 쌓인 줄만 누가 적었는지 붙여 알린다. 자세의 묶음과 헷갈리지 않는다', () => {
    const b = book();
    const first = b.take(2, [hit(100), sight(96)].map(roundEntry), at(110)).news!, second = b.take(0, [roundEntry(hit(105, { ai: 0 }))], at(112)).news!;
    expect(first[0]).toBeGreaterThan(ROOM_MAX);
    expect(decodePoses(first)).toBeUndefined();
    expect(openLedger(first)).toEqual({ at: 0, lines: [hit(100), sight(96)].map((e) => ({ ...roundEntry(e), runner: 2 })) });
    expect(openLedger(second)).toMatchObject({ at: 2, lines: [{ runner: 0, tick: 105, ai: 0 }] });
    expect(openLedger(second.subarray(0, second.length - 1))).toBeUndefined();
  });

  it('3초 넘게 늦은 줄 · 앞날의 줄 · 없는 AI · 부딪혀 나올 수 없는 자리는 쌓지 않는다', () => {
    const b = book(), tick = 1200, late = (LATE_MS / 1000) * 120;
    const refuse = [
      hit(tick - late - 1), hit(tick + 61), hit(tick, { ai: 3 }), hit(tick, { x: 5.1 }), hit(tick, { z: -5.1 }),
      sight(tick, { x: 100_001 }), sight(tick, { speed: 201 }),
    ];
    for (const e of refuse) expect(b.take(0, [e], at(tick)).news, JSON.stringify(e)).toBeUndefined();
    expect(b.lines).toEqual([]);
    expect(b.take(0, [hit(tick - late + 1), hit(tick + 59), hit(tick, { ai: 2, x: -4.9, vx: 59 })], at(tick)).news).toBeDefined();
    expect(b.lines).toHaveLength(3);
  });

  it('받지 않은 줄은 적은 사람에게 돌려줄 프레임으로 낸다. 장부에는 섞이지 않는다', () => {
    const b = book(), [good, late, over] = [hit(1200), hit(10), hit(1201)].map(roundEntry) as [AiHit, AiHit, AiHit];
    let left = 2;
    const { news, refused } = b.take(2, [good, late, over], at(1200), () => left-- > 0);
    expect(openLedger(news!)!.lines).toEqual([{ ...good, runner: 2 }]);
    const log = follow(emptyLog(), openLedger(news!)!), told = follow(log, openLedger(refused!)!);
    expect(told).toBe(log);
    expect(told).toEqual({ turn: 1, lines: [{ ...good, runner: 2 }], refused: [late, over].map((e) => ({ ...e, runner: 2 })) });
    expect(b.take(2, [hit(1202)], at(1202)).refused).toBeUndefined();
    expect(follow(told, openLedger(b.all()[0]!)!)).toMatchObject({ turn: 2, refused: [] });
  });

  it('세게 박은 줄도 받는다: 방향 · 빠르기 · 회전은 줄에 담기는 끝까지', () => {
    const b = book(), most = roundEntry(hit(1200, { yaw: 99, vx: 999, vz: -999, yawRate: 999 }));
    expect(b.take(0, [most], at(1200)).news).toBeDefined();
    expect(b.lines).toEqual([{ ...most, runner: 0 }]);
  });

  it('처음부터 모두: 빈 장부도 알리고, 긴 장부는 나눠 보낸다. 이으면 그대로다', () => {
    expect(book().all().map(openLedger)).toEqual([{ at: 0, lines: [] }]);
    const b = book();
    for (let t = 0; t < 9000; t++) b.take(t % 3, [roundEntry(hit(t))], at(t));
    const frames = b.all();
    expect(frames).toHaveLength(3);
    expect(Math.max(...frames.map((f) => f.length))).toBeLessThan(100_000);
    let log: AiLog = { ...emptyLog(4), lines: [{ ...hit(1), runner: 0 }] };
    for (const f of frames) log = follow(log, openLedger(f)!);
    expect(log.turn).toBe(5);
    expect(log.lines).toStrictEqual(b.lines);
  });

  it('앞을 놓친 프레임은 버린다(다시 이으면 처음부터 받는다)', () => {
    const b = book(), log: AiLog = follow(emptyLog(), openLedger(b.take(0, [hit(1)], at(2)).news!)!);
    b.take(0, [hit(2)], at(3));
    const third = openLedger(b.take(0, [hit(3)], at(4)).news!)!;
    expect(follow(log, third).lines).toHaveLength(1);
  });
});
