import { describe, expect, it } from 'vitest';
import type { RoomView, SeatView } from '../../online/room/protocol';
import { lobbyAi } from './lobbyAi';
import { roomAi } from './roomAi';

const seat = (id: number, carClass: string): SeatView =>
  ({ id, nick: `p${id}`, slot: id, carId: 'x', paint: null, carClass, wins: 0, ready: false, away: null, pct: null, lost: false, build: '2.1' });
const room = (more: Partial<RoomView> = {}, classes: string[] | null = null): RoomView => ({
  code: '482913', hostId: 2, phase: 'lobby', raceNo: 0, config: { trackId: 'coast', laps: 2, timeOfDay: 'day', weather: 'clear', classes, bump: true },
  seats: [seat(1, 'B'), seat(2, 'S')], grid: [1, 2], ai: [0, 2], race: null, results: null, resultsUntil: null, ...more,
});
const classes = (r: RoomView): string[] => lobbyAi(r).map((a) => a.spec.carClass);

describe('대기실의 AI', () => {
  it('방의 번호 차례대로, 방장 차의 등급에서 뽑는다', () => {
    expect(lobbyAi(room())).toEqual([roomAi('482913', 0, 'S'), roomAi('482913', 2, 'S')]);
    expect(classes(room({ hostId: 1 }))).toEqual(['B', 'B']);
    expect(lobbyAi(room({ ai: [] }))).toEqual([]);
  });

  it('방장이 제한에 걸리는 차를 타고 있으면 고를 수 있는 가장 높은 등급이다', () => {
    expect(classes(room({}, ['A', 'B']))).toEqual(['A', 'A']);
  });
});
