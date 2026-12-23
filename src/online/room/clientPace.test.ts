import { describe, expect, it } from 'vitest';
import type { RoomClient } from './client';
import { roomWorld } from './clientWorld';
import { CONFIG, SEC } from './roomTestKit';

/** 방 클라이언트를 진짜 방 운전기에 붙여, 사람이 빠르게 눌러도 방의 한도에 걸리지 않고 마지막 값으로 맞춰지는지 본다. */

const HOST = 1, GUEST = 2;
const carAt = (k: number) => ({ t: 'car', carId: `car-${k}`, paint: null, carClass: 'S' }) as const;

describe('빠르게 눌러도', () => {
  it('차고에서 차 30대를 6초에 넘기고 나와 준비하면, 방에는 마지막 차와 준비가 남는다', async () => {
    const w = roomWorld();
    await w.enter(HOST);
    const guest = await w.enter(GUEST);
    guest.client.send({ t: 'away', what: 'garage' });
    for (let k = 1; k <= 30; k++) {
      guest.client.send(carAt(k));
      await w.pass(200);
    }
    guest.client.send({ t: 'away', what: null });
    guest.client.send({ t: 'ready', on: true });
    await w.pass(5 * SEC);
    expect(guest.room().seats.find((s) => s.id === GUEST)).toMatchObject({ carId: 'car-30', away: null, ready: true });
    expect(w.codes()).toEqual([null, null]);
  });

  it('방장이 설정을 초당 30번씩 10초 동안 바꿔도 쫓겨나지 않고 마지막 설정이 남는다', async () => {
    const w = roomWorld();
    const host = await w.enter(HOST);
    const guest = await w.enter(GUEST);
    for (let k = 0; k < 300; k++) {
      host.client.send({ t: 'config', config: { ...CONFIG, laps: 1 + (k % 5) } });
      await w.pass(SEC / 30);
    }
    expect(host.client.send({ t: 'config', config: { ...CONFIG, laps: 4, weather: 'rain' } })).toBe(true);
    await w.pass(2 * SEC);
    expect(guest.room().config).toEqual({ ...CONFIG, laps: 4, weather: 'rain' });
    expect(w.codes()).toEqual([null, null]);
  });

  it('트랙을 받으며 퍼센트를 초마다 보내는 방장도 설정 · AI · 채팅 · 출발이 첫 번에 되고, 다 받으면 자리에 있다', async () => {
    const w = roomWorld();
    const host = await w.enter(HOST);
    const guest = await w.enter(GUEST);
    const press: Parameters<RoomClient['send']>[0][] = [
      ...[1, 2, 3, 4, 5, 1, 2, 3].map((laps) => ({ t: 'config', config: { ...CONFIG, laps } }) as const),
      ...Array.from({ length: 4 }, () => ({ t: 'ai', add: true }) as const), { t: 'chat', text: '간다' }, { t: 'start', without: [] },
    ];
    for (const [k, msg] of press.entries()) {
      if (msg.t === 'chat') guest.client.send({ t: 'ready', on: true });
      expect(host.client.send({ t: 'away', what: 'loading', pct: k })).toBe(true);
      expect(host.client.send(msg), msg.t).toBe(true);
      await w.pass(1000);
    }
    expect(guest.room()).toMatchObject({ phase: 'race', ai: [0, 1, 2, 3], config: { laps: 3 } });
    host.client.send({ t: 'away', what: null });
    await w.pass(1000);
    expect(guest.room().seats.find((s) => s.id === HOST)).toMatchObject({ away: null, pct: null });
    expect(w.codes()).toEqual([null, null]);
  });

  it('망이 10초 멎었다가 한꺼번에 닿아도 방이 받아 주는 20개를 넘지 않는다', async () => {
    const w = roomWorld();
    await w.enter(HOST);
    const guest = await w.enter(GUEST);
    await w.pass(15 * SEC); // 이어진 직후의 시각 묻기가 끝나고 통이 다시 찬다
    const freed = w.stick(10 * SEC);
    for (let k = 1; k <= 100; k++) {
      guest.client.send(carAt(k));
      await w.pass(100);
    }
    guest.client.send({ t: 'ready', on: true });
    await w.pass(5 * SEC);
    expect(w.landed.filter((at) => at === freed).length).toBeLessThanOrEqual(20);
    expect(guest.room().seats.find((s) => s.id === GUEST)).toMatchObject({ carId: 'car-100', ready: true });
    expect(w.codes()).toEqual([null, null]);
  });
});
