import { CARS } from '../../data/cars';
import type { TrackDef } from '../../data/tracks/types';
import { createRng } from '../../core/rng';
import { AiDriver } from '../../sim/ai/driver';
import { buildRacingLine } from '../../sim/ai/racingLine';
import { roomGrid } from '../../sim/race/roomGrid';
import { digest } from '../../sim/fingerprint';
import { buildTrack } from '../../sim/track/track';
import { calibrate } from '../../sim/vehicle/calibrate';
import { emptyInput } from '../../sim/vehicle/types';
import { Vehicle } from '../../sim/vehicle/vehicle';
import { AiRun } from './aiRun';

/** 시험 도구: 그 트랙의 출발 자리(사람 둘 뒤)에 선 AI count대. Rivals.spawn과 같은 법으로 세우되 화면 모델은 없다(엔진 간 시험이 브라우저마다 돈다). */
export function aiField({ layout, startS }: TrackDef, count: number, { seed = 5, grip = 1, laps = 1 } = {}): { track: ReturnType<typeof buildTrack>; line: ReturnType<typeof buildRacingLine>; run: AiRun } {
  const track = buildTrack(layout), line = buildRacingLine(track, { margin: 1.5, lateralAccel: 10, brakeAccel: 9, topSpeed: 90 });
  const rng = createRng(seed + 17);
  const cars = roomGrid(2, count, startS, track.length).ai.map(({ s, lateral }, i) => {
    const vehicle = new Vehicle(calibrate(CARS[(i * 5 + seed) % CARS.length]!));
    vehicle.placeAt(track, s, lateral);
    return { vehicle, ai: new AiDriver(track, line, vehicle, { pace: 0.82 + rng.next() * 0.1, seed: i, gripScale: grip }), input: emptyInput() };
  });
  return { track, line, run: new AiRun(cars, track, startS, laps, grip) };
}

/** 두 판이 비트까지 같은지 견줄 지문. */
export const aiState = ({ cars, progress, ms }: AiRun): string => digest([cars.map(({ params: _, ...rest }) => rest), progress.map((p) => [p.distance, p.lapsDone, p.lapTimeMs]), ms]);
