import { describe, expect, it, vi } from 'vitest';
import { CARS } from '../../data/cars';
import type { RoomView } from '../../online/room/protocol';
import { lobbyAi } from './lobbyAi';
import { RoomTune } from './roomTune';

const room = (cars: readonly string[], ai: readonly number[] = []): RoomView => ({
  code: '482913', hostId: 1, config: { trackId: 'coast', laps: 2, timeOfDay: 'day', weather: 'clear', classes: null }, ai,
  seats: cars.map((carId, i) => ({ id: i + 1, carId, carClass: 'S' })),
}) as unknown as RoomView;

describe('RoomTune — 달릴 차들의 물리값을 대기실에서 미리 맞춘다', () => {
  function bench() {
    const tune = vi.fn(), t = new RoomTune(tune);
    /** 초마다 60프레임. 맞춘 차와 그 프레임 번호. */
    const run = (seconds: number, idle = true): [number, string][] => {
      const at: [number, string][] = [];
      for (let k = 0; k < seconds * 60; k++) {
        const n = tune.mock.calls.length;
        t.frame(1 / 60, idle);
        expect(tune.mock.calls.length - n, '한 프레임에 한 대').toBeLessThanOrEqual(1);
        if (tune.mock.calls.length > n) at.push([k, tune.mock.lastCall![0].id]);
      }
      return at;
    };
    return { t, run };
  }

  it('사람과 AI의 차를 한 번씩, 사이를 두고 맞춘다. 같은 차는 한 번이다', () => {
    const { t, run } = bench(), r = room([CARS[0]!.id, CARS[3]!.id, CARS[0]!.id], [0, 2]);
    t.setRoom(r);
    const done = run(3);
    expect(new Set(done.map(([, id]) => id))).toEqual(new Set([CARS[0]!.id, CARS[3]!.id, ...lobbyAi(r).map((e) => e.spec.id)]));
    expect(done).toHaveLength(new Set(done.map(([, id]) => id)).size);
    for (let i = 1; i < done.length; i++) expect(done[i]![0] - done[i - 1]![0]).toBeGreaterThanOrEqual(14);
  });

  it('바쁜 프레임에는 쉬고, 방이 바뀌면 새로 온 차만 맞춘다. 나간 차는 맞추지 않는다', () => {
    const { t, run } = bench();
    t.setRoom(room([CARS[0]!.id, CARS[1]!.id]));
    expect(run(1, false)).toEqual([]);
    expect(run(1)).toHaveLength(2);
    t.setRoom(room([CARS[0]!.id, CARS[2]!.id]));
    t.setRoom(room([CARS[0]!.id, CARS[4]!.id]));
    expect(run(1).map(([, id]) => id)).toEqual([CARS[4]!.id]);
    t.setRoom(room([CARS[5]!.id]));
    t.setRoom(null);
    expect(run(1)).toEqual([]);
  });

  it('모르는 차는 달릴 때처럼 첫 차로 본다', () => {
    const { t, run } = bench();
    t.setRoom(room(['없는 차']));
    expect(run(1).map(([, id]) => id)).toEqual([CARS[0]!.id]);
  });
});
