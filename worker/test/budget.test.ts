import { evictDurableObject, runInDurableObject } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BUDGET } from '../../src/online/room/roomHost';
import { type Budget, dayOf, ROOM_LIMIT, Tally } from '../src/budget';

/** 하루 예산: 방들이 알린 몫을 모아 단계를 낸다. 시험마다 다른 객체라 서로 섞이지 않는다. */

const DAY = 86_400_000;
let n = 0;
const fresh = () => env.BUDGET.getByName(`시험 ${++n}`);
const saved = (stub: DurableObjectStub<Budget>) => runInDurableObject(stub, (_, state) => state.storage.kv.get('day'));

beforeEach(() => void vi.useFakeTimers({ toFake: ['Date'], now: Date.UTC(2027, 0, 5, 12) }));
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('단계', () => {
  it('요청이 7만 · 8.5만 · 9.5만에 닿으면 차례로 새 방 · 새 레이스 · 입장을 막는다', async () => {
    const budget = fresh();
    expect(await budget.report({ requests: 69_998, rows: 0 })).toBe(BUDGET.open); // 알림도 요청 하나다
    expect(await budget.report({ requests: 0, rows: 0 })).toBe(BUDGET.noRooms);
    expect(await budget.report({ requests: 14_998, rows: 0 })).toBe(BUDGET.noRooms);
    expect(await budget.report({ requests: 0, rows: 0 })).toBe(BUDGET.noRaces);
    expect(await budget.report({ requests: 9_998, rows: 0 })).toBe(BUDGET.noRaces);
    expect(await budget.report({ requests: 0, rows: 0 })).toBe(BUDGET.noEntry);
  });

  it('저장한 줄도 같은 비율로 막는다', async () => {
    const budget = fresh();
    expect(await budget.report({ requests: 0, rows: 69_998 })).toBe(BUDGET.open); // 알림을 적는 것도 한 줄이다
    expect(await budget.report({ requests: 0, rows: 0 })).toBe(BUDGET.noRooms);
    expect(await budget.report({ requests: 0, rows: 14_999 })).toBe(BUDGET.noRaces);
    expect(await budget.report({ requests: 0, rows: 9_999 })).toBe(BUDGET.noEntry);
  });

  it('단계만 물으면 요청 하나로 세고 저장하지 않는다', async () => {
    const budget = fresh();
    expect(await budget.stage()).toBe(BUDGET.open);
    expect(await saved(budget)).toBeUndefined();
    await budget.report({ requests: 0, rows: 0 });
    expect(await saved(budget)).toMatchObject({ requests: 2, rows: 1 });
  });
});

describe('하루', () => {
  it('UTC 0시에 비운다', async () => {
    const budget = fresh();
    vi.setSystemTime(Date.UTC(2027, 0, 5, 23, 59, 59, 999));
    expect(await budget.report({ requests: 95_000, rows: 10 })).toBe(BUDGET.noEntry);
    vi.setSystemTime(Date.UTC(2027, 0, 6));
    expect(await budget.stage()).toBe(BUDGET.open);
    await budget.report({ requests: 3, rows: 4 });
    expect(await saved(budget)).toEqual({ day: dayOf(Date.UTC(2027, 0, 6)), requests: 5, rows: 5 });
  });

  it('객체가 내려갔다 다시 떠도 센 것이 남는다', async () => {
    const budget = fresh();
    await budget.report({ requests: 85_000, rows: 0 });
    await evictDurableObject(budget);
    expect(await budget.stage()).toBe(BUDGET.noRaces);
  });

  it('저장하지 못하면 한도를 다 쓴 것으로 친다', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const budget = fresh();
    await budget.report({ requests: 0, rows: 0 });
    await runInDurableObject(budget, (_, state) => {
      vi.spyOn(state.storage.kv, 'put').mockImplementation(() => { throw new Error('Exceeded allowed rows written'); });
    });
    expect(await budget.report({ requests: 0, rows: 0 })).toBe(BUDGET.noEntry);
    expect(await budget.stage()).toBe(BUDGET.noEntry);
    expect(log).toHaveBeenCalledOnce();
  });
});

describe('방 하나의 셈', () => {
  it('쓴 것을 모았다가 한 번에 넘기고, 넘긴 것은 다시 넘기지 않는다', () => {
    const tally = new Tally();
    tally.spend(2, 1);
    tally.spend(0.05, 0);
    const used = tally.take();
    expect(used.requests).toBeCloseTo(2.05);
    expect(used.rows).toBe(1);
    expect(tally.take()).toEqual({ requests: 0, rows: 0 });
    tally.giveBack(used); // 예산이 답하지 않았다
    expect(tally.take()).toEqual(used);
  });

  it('들은 단계는 그날만 쓴다 — 밤새 이어진 방이 어제의 금지에 묶이지 않게', () => {
    const tally = new Tally();
    expect([tally.heard, tally.budget()]).toEqual([false, BUDGET.open]);
    tally.learn(BUDGET.noRaces);
    expect([tally.heard, tally.budget()]).toEqual([true, BUDGET.noRaces]);
    vi.setSystemTime(Date.now() + DAY);
    expect([tally.heard, tally.fresh, tally.budget()]).toEqual([false, false, BUDGET.open]);
  });

  it('들은 지 1분까지는 새 답이다(여럿이 몰려 들어올 때 저마다 묻지 않게)', () => {
    const tally = new Tally();
    expect(tally.fresh).toBe(false);
    tally.learn(BUDGET.open);
    vi.setSystemTime(Date.now() + 59_000);
    expect(tally.fresh).toBe(true);
    vi.setSystemTime(Date.now() + 1000);
    expect([tally.fresh, tally.heard]).toEqual([false, true]);
  });

  it('방 하나가 하루 1.5만 요청을 쓰면 그 방만 막힌다', () => {
    const tally = new Tally();
    tally.spend(ROOM_LIMIT - 1, 0);
    tally.take(); // 알려도 방의 하루 셈은 이어진다
    expect(tally.budget()).toBe(BUDGET.open);
    tally.spend(1, 0);
    expect(tally.budget()).toBe(BUDGET.noEntry);
    vi.setSystemTime(Date.now() + DAY);
    expect(tally.budget()).toBe(BUDGET.open);
  });

  it('문만 두드린 것은 하루 전체에 알리되 방의 몫에서는 빼고, 앉으면 방의 몫에도 센다', () => {
    const tally = new Tally();
    tally.spend(ROOM_LIMIT - 1, 0);
    tally.take();
    for (let k = 0; k < 100; k++) tally.knock();
    expect([tally.budget(), tally.take().requests]).toEqual([BUDGET.open, 100]);
    tally.knock();
    tally.seat();
    expect([tally.budget(), tally.take().requests]).toEqual([BUDGET.noEntry, 1]);
  });

  it('저장했다 되살려도 이어지고, 알리지 못한 몫은 날이 바뀌어도 남는다', () => {
    const before = new Tally();
    before.spend(10, 2);
    before.learn(BUDGET.noRooms);
    const tally = new Tally(structuredClone(before.state));
    expect(tally.budget()).toBe(BUDGET.noRooms);
    vi.setSystemTime(Date.now() + DAY);
    expect(tally.take()).toEqual({ requests: 10, rows: 2 });
  });

  it('많이 쌓였으면 알릴 때다(들어오지도 달리지도 않으면서 저장만 되풀이하는 방)', () => {
    const tally = new Tally();
    tally.spend(499, 499);
    expect(tally.due).toBe(false);
    tally.spend(0, 1);
    expect(tally.due).toBe(true);
    tally.giveBack(tally.take()); // 예산이 죽어 있으면 메시지마다 다시 부르지 않는다
    expect(tally.due).toBe(false);
    tally.spend(0, 500);
    expect(tally.due).toBe(true);
  });
});
