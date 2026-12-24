import { describe, expect, it } from 'vitest';
import { TRACKS } from '../../data/tracks';
import type { RoomConfig } from '../../online/room/protocol';
import { roomSetup } from './roomSetup';

const CONFIG: RoomConfig = { trackId: 'city', laps: 3, timeOfDay: 'night', weather: 'rain', classes: null, bump: true };

describe('roomSetup — 방 설정을 게임의 레이스 설정으로', () => {
  it('방의 트랙 · 랩 · 시간대 · 날씨와 그 사람의 차 · 색을 싣는다', () => {
    expect(roomSetup(CONFIG, { carId: 'mazda-rx7', paint: 0x2366c4 }, 2)).toEqual({
      trackId: 'city', laps: 3, timeOfDay: 'night', weather: 'rain', carId: 'mazda-rx7', paint: 0x2366c4, opponents: 2,
    });
    expect(roomSetup(CONFIG, { carId: 'mazda-rx7', paint: null }, 0).paint).toBeUndefined();
  });

  it('방은 뜻을 모르고 나르기만 하므로 처음 보는 값이 올 수 있다: 모두의 화면에서 같은 것으로 바꾼다', () => {
    const odd = roomSetup({ ...CONFIG, trackId: 'constructor', timeOfDay: 'toString', weather: 'hail' }, { carId: 'mazda-rx7', paint: null }, 0);
    expect(odd).toMatchObject({ trackId: TRACKS[0]!.id, timeOfDay: 'day', weather: 'clear' });
  });
});
