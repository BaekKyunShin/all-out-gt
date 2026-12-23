import type { RoomConfig, RunnerView } from '../../online/room/protocol';
import { sceneOf } from '../../ui/online/setupDesk';
import type { RaceSetup } from '../Game';
import type { ShowOptions } from '../showtime';

/** 방 레이스의 연출: 모두가 같은 순간에 출발하고 내가 들어온 뒤에도 달리는 사람이 있어 시네마틱도 결승 슬로모션도 없다. 결승의 회전 카메라는 레이스와 같다. */
export const ROOM_SHOW: Readonly<ShowOptions> = { intro: false, finish: 'live' };

/** 방의 설정과 내 차를 게임의 레이스 설정으로. */
export function roomSetup(config: RoomConfig, { carId, paint }: Pick<RunnerView, 'carId' | 'paint'>, opponents: number): RaceSetup {
  return { ...sceneOf(config), laps: config.laps, carId, paint: paint ?? undefined, opponents };
}
