import { TIMES_OF_DAY, WEATHERS } from '../../data/conditions';
import { trackById, TRACKS } from '../../data/tracks';
import type { RoomConfig, RunnerView } from '../../online/room/protocol';
import type { RaceSetup } from '../Game';
import type { ShowOptions } from '../showtime';

/** 방 레이스의 연출: 모두가 같은 순간에 출발하고 내가 들어온 뒤에도 달리는 사람이 있어 시네마틱도 결승 슬로모션도 없다. 결승의 회전 카메라는 레이스와 같다. */
export const ROOM_SHOW: Readonly<ShowOptions> = { intro: false, finish: 'live' };

/**
 * 방의 설정과 내 차를 게임의 레이스 설정으로. 방은 뜻을 모르고 나르기만 하므로 처음 보는 값은
 * 모두의 화면에서 같은 것(첫 트랙 · 낮 · 맑음)으로 바꾼다 — 저마다 다른 길을 달리지 않게.
 */
export function roomSetup(config: RoomConfig, { carId, paint }: Pick<RunnerView, 'carId' | 'paint'>, opponents: number): RaceSetup {
  return {
    trackId: (trackById(config.trackId) ?? TRACKS[0]!).id,
    timeOfDay: TIMES_OF_DAY.find((t) => t === config.timeOfDay) ?? 'day',
    weather: WEATHERS.find((w) => w === config.weather) ?? 'clear',
    laps: config.laps,
    carId,
    paint: paint ?? undefined,
    opponents,
  };
}
