import { runDurableObjectAlarm, runInDurableObject } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { SEC } from '../../src/online/room/roomTestKit';
import { Budget, type Used } from '../src/budget';
import { Room } from '../src/room';
import { keysAt, newCode, pass, roomAt, startClock, startRace, until } from './kit';

/** 한 판이 하루 무료 한도를 얼마나 쓰나. 방이 스스로 센 것이 아니라 런타임이 방을 부른 횟수와 저장소에 쓴 횟수를 바깥에서 센다. */

beforeEach(startClock);
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const RACE_S = 180;
const LAP_MS = 88_000;
/** 여덟 명이 붙어 달릴 때 한 사람이 보내는 박자(틱): 1초에 8.5개쯤(설계 3-9절). */
const GAP = 14, GAP_MS = GAP / 0.12;

it('8명이 모여 2랩을 달리고 대기실로 돌아오기까지 요청 700 · 저장 40줄 안이고, 예산은 그보다 적게 세지 않는다', { timeout: 60_000 }, async () => {
  const calls = {
    one: [vi.spyOn(Room.prototype, 'fetch'), vi.spyOn(Room.prototype, 'alarm'), vi.spyOn(Budget.prototype, 'report')],
    twentieth: [vi.spyOn(Room.prototype, 'webSocketMessage'), vi.spyOn(Room.prototype, 'webSocketClose')],
  };
  const writes = await runInDurableObject(roomAt('저장소'), (_, { storage }) => {
    const kv = Object.getPrototypeOf(storage.kv) as SyncKvStorage, all = Object.getPrototypeOf(storage) as DurableObjectStorage;
    return [vi.spyOn(kv, 'put'), vi.spyOn(all, 'setAlarm'), vi.spyOn(all, 'deleteAlarm')];
  });
  const count = (spies: readonly { mock: { calls: unknown[] } }[]) => spies.reduce((n, s) => n + s.mock.calls.length, 0);
  const told = () => runInDurableObject(env.BUDGET.getByName('all'), (_, state) => state.storage.kv.get<Used>('day') ?? { requests: 0, rows: 0 });
  const before = await told();

  const code = newCode();
  const all = await startRace(code, 8);
  const [host] = all;
  for (const p of all) p.client.send({ t: 'away', what: null });
  // 저마다 0.3초씩 늦게 들어온다
  for (let k = 1, t = 0; t < RACE_S * SEC; k++) {
    const was = t;
    t = Math.ceil(k * GAP_MS);
    await pass(t - was);
    for (const [i, p] of all.entries()) {
      const lapMs = LAP_MS + i * 150;
      p.client.sendKeys(keysAt((k - 1) * GAP, k * GAP));
      if (was < lapMs && lapMs <= t) p.client.send({ t: 'lap', laps: 1, distance: 3500 });
      if (was < 2 * lapMs && 2 * lapMs <= t) p.client.send({ t: 'finish', ms: 2 * lapMs, bestLapMs: lapMs - 100 });
    }
    if (host.phase === 'race') await until(() => all.every((p) => p.sheets.length >= k * 8) || host.phase !== 'race');
  }
  await until(() => all.every((p) => p.phase === 'results'));
  expect(host.room.results!.map((r) => r.id)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  await pass(9 * SEC);
  await runDurableObjectAlarm(roomAt(code));
  await until(() => all.every((p) => p.phase === 'lobby'));
  expect(all.every((p) => p.link === 'on')).toBe(true);

  const requests = count(calls.one) + count(calls.twentieth) / 20, rows = count(writes);
  // 마지막 알림 뒤에 쓴 것은 방이 쥐고 있다
  const after = await told();
  const { unsaid } = await runInDurableObject(roomAt(code), (room) => room.tally.state);
  const counted = { requests: after.requests - before.requests + unsaid.requests, rows: after.rows - before.rows + unsaid.rows };
  console.info(`8명 2랩: 요청 ${requests.toFixed(1)}(메시지 ${count(calls.twentieth)} · 예산 알림 ${count(calls.one.slice(2))}) · 저장 ${rows}줄, 예산이 센 것: 요청 ${counted.requests.toFixed(1)} · ${counted.rows}줄`);
  expect(requests).toBeLessThanOrEqual(700);
  expect(rows).toBeLessThanOrEqual(40);
  expect(count(calls.twentieth)).toBeGreaterThan(RACE_S * 8 * 8); // 정말 달렸다
  expect(counted.requests).toBeGreaterThanOrEqual(requests - 0.01);
  expect(counted.rows).toBeGreaterThanOrEqual(rows);
  expect(counted.rows).toBeLessThan(rows * 2);
});
