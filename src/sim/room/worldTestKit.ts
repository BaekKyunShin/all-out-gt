import { createRng } from '../../core/rng';
import { CARS } from '../../data/cars';
import type { TrackDef } from '../../data/tracks/types';
import { AiDriver, rivalPace } from '../ai/driver';
import { buildRacingLine, RIVAL_LINE } from '../ai/racingLine';
import { DMath } from '../math/detMath';
import { roomGrid } from '../race/roomGrid';
import { buildTrack } from '../track/track';
import { calibrate } from '../vehicle/calibrate';
import { emptyInput, FULL_ASSISTS } from '../vehicle/types';
import { Vehicle } from '../vehicle/vehicle';
import { RoomWorld, type Turn } from './roomWorld';

/** 시험 도구: 그 트랙의 출발 자리에 선 사람 humans명과 AI ai대. 화면 모델은 없다(엔진 간 시험이 브라우저마다 돈다). */
export function worldOn({ layout, startS }: TrackDef, humans: number, ai = 0, { seed = 5, gripScale = 1, laps = 1, bump = true } = {}): RoomWorld {
  const track = buildTrack(layout), grid = roomGrid(humans, ai, startS, track.length), rng = createRng(seed + 17);
  const stand = ({ s, lateral }: { s: number; lateral: number }, i: number): Vehicle => {
    const v = new Vehicle(calibrate(CARS[(i * 5 + seed) % CARS.length]!));
    v.placeAt(track, s, lateral);
    v.nitro = 1;
    return v;
  };
  const line = ai > 0 ? buildRacingLine(track, RIVAL_LINE) : undefined;
  const field = grid.ai.map((slot, i) => {
    const vehicle = stand(slot, humans + i);
    return { vehicle, ai: new AiDriver(track, line!, vehicle, { pace: rivalPace(rng.next()), seed: i, gripScale }), input: emptyInput() };
  });
  return new RoomWorld(grid.humans.map(stand), field, { track, startS, laps, gripScale, bump });
}

/** 아무것도 하지 않는 한 틱. */
export const turn = (change: Partial<Turn> = {}): Turn => ({ keys: 0, boost: 0, recover: false, end: false, late: false, lost: false, assists: FULL_ASSISTS, ...change });

/** car를 other의 뒤 behind(m) · 옆 side(m)에 같은 방향으로, 그 빠르기(m/s)로 둔다. */
export function putBehind(world: RoomWorld, car: number, other: number, behind: number, side = 0, speed = 0): void {
  const a = world.cars[car]!, b = world.cars[other]!, { track } = world.rules;
  a.placeAt(track, b.q.s - behind, b.q.lateral + side);
  roll(a, speed);
}

export function roll(v: Vehicle, speed: number): void {
  const { sin, cos } = DMath.sincos(v.yaw, { sin: 0, cos: 0 });
  v.vx = sin * speed;
  v.vz = cos * speed;
  v.refreshSpeed();
}
