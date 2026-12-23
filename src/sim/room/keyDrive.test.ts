import { expect, it } from 'vitest';
import { COAST_CIRCUIT } from '../../data/tracks/coast';
import { emptyInput } from '../vehicle/types';
import { keyDrive } from './keyDrive';
import { keysOf } from './keys';
import type { RoomWorld } from './roomWorld';
import { turn, worldOn } from './worldTestKit';

/** 스스로 달리는 차. swap = 되감을 때처럼 판의 차를 같은 모습의 다른 물체로 바꿔 끼운다. */
function lap(ticks: number, swap: (tick: number) => boolean): RoomWorld {
  let world = worldOn(COAST_CIRCUIT, 1);
  const drive = keyDrive(world.rules.track, 1), input = emptyInput();
  while (world.tick < ticks) {
    if (swap(world.tick)) world = world.copy();
    drive(world.cars[0]!, world.tick, input);
    world.step([turn({ keys: keysOf(input) })]);
  }
  return world;
}

it('되감아 판의 차가 다른 물체로 바뀌어도 누르던 키를 잇는다', () => {
  const kept = lap(1800, () => false);
  expect(kept.cars[0]!.speed).toBeGreaterThan(20);
  expect(lap(300, (t) => t === 150).printAll()).toBe(lap(300, () => false).printAll());
  expect(lap(1800, (t) => t % 7 === 0).printAll()).toBe(kept.printAll());
});
