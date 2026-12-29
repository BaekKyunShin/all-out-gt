import { describe, expect, it } from 'vitest';
import { CARS } from '../../data/cars';
import { CITY_CIRCUIT } from '../../data/tracks/city';
import { createContact, resolveCarPair, resolveWalls } from '../collision/collision';
import { buildTrack } from '../track/track';
import { calibrate } from '../vehicle/calibrate';
import { FULL_ASSISTS, emptyInput, type DriverInput } from '../vehicle/types';
import { Vehicle } from '../vehicle/vehicle';
import { AiDriver } from './driver';
import { buildRacingLine } from './racingLine';

const DT = 1 / 120;
const track = buildTrack(CITY_CIRCUIT.layout);
const line = buildRacingLine(track, { margin: 1.5, lateralAccel: 10, brakeAccel: 9, topSpeed: 90 });
/** 도심 서킷에서 가장 긴 직선(약 760m)의 시작. */
const STRAIGHT = 60;

const car = (id: string): Vehicle => new Vehicle(calibrate(CARS.find((c) => c.id === id)!));
const lineAt = (s: number): number => line.offset[Math.round(s / track.spacing) % track.count]!;

/** 앞뒤 진행 거리(m, 트랙 한 바퀴를 넘는 경우를 펴서). */
function progress(v: Vehicle, from: number): number {
  let d = v.q.s - from;
  if (d < -track.length / 2) d += track.length;
  if (d > track.length / 2) d -= track.length;
  return d;
}

/** 트랙 진행 방향과 차 방향의 차이(rad). */
function headingError(v: Vehicle): number {
  const d = v.yaw - Math.atan2(v.q.tx, v.q.tz);
  return Math.atan2(Math.sin(d), Math.cos(d));
}

interface Other {
  v: Vehicle;
  input: DriverInput;
}

/** AI 한 대와 다른 차들(고정 입력)을 충돌까지 함께 돌린다. 차끼리 가장 큰 충격량을 돌려준다. */
function run(me: Vehicle, ai: AiDriver, others: Other[], seconds: number, until?: () => boolean): number {
  const contact = createContact();
  const input = emptyInput();
  const all = [me, ...others.map((o) => o.v)];
  let maxImpulse = 0;
  for (let t = 0; t < seconds; t += DT) {
    ai.update(DT, all, input);
    me.step(DT, input, { track, gripScale: 1, assists: FULL_ASSISTS });
    for (const o of others) o.v.step(DT, o.input, { track, gripScale: 1, assists: FULL_ASSISTS });
    for (let a = 0; a < all.length; a++)
      for (let b = a + 1; b < all.length; b++) maxImpulse = Math.max(maxImpulse, resolveCarPair(all[a]!, all[b]!, contact));
    for (const v of all) resolveWalls(v, track, contact);
    if (until?.()) break;
  }
  return maxImpulse;
}

const parked = (): DriverInput => ({ ...emptyInput(), handbrake: true });

// 같은 쪽으로 달리는 앞차의 속도를 방향 성분으로 재면 코너에 먼저 들어가 꺾인 앞차가 각도만큼 느려 보여
// 뒤차가 괜히 브레이크를 밟고 물러나 앞지르지 못했다.
describe('AiDriver: 앞차 따라가기', () => {
  it('먼저 꺾여 들어간 앞차를 같은 속도로 따라갈 때 브레이크를 밟지 않는다', () => {
    const s0 = STRAIGHT + 200;
    const me = car('audi-r8-v10');
    me.placeAt(track, s0, 0);
    me.setSpeed(40);
    const ahead = car('nissan-gtr-nismo');
    ahead.placeAt(track, s0 + 12, 0);
    ahead.yaw += (20 * Math.PI) / 180;
    ahead.setSpeed(40);
    const ai = new AiDriver(track, line, me, { pace: 0.95 });
    const input = emptyInput();
    ai.update(DT, [me, ahead], input);
    expect(input.brake).toBe(0);
  });
});

describe('AiDriver: 길을 막은 차', () => {
  it('주행선 위에 멈춘 차 뒤에서 기다리지 않고 돌아서 지나간다', () => {
    const s0 = STRAIGHT + 100;
    const blocker = car('porsche-911-gt3-rs');
    blocker.placeAt(track, s0 + 12, lineAt(s0 + 12));
    const me = car('audi-r8-v10');
    me.placeAt(track, s0, lineAt(s0));
    const ai = new AiDriver(track, line, me, { pace: 0.95 });
    run(me, ai, [{ v: blocker, input: parked() }], 12);
    expect(progress(me, s0)).toBeGreaterThan(40);
  });

  // 범퍼가 맞닿은 채로는 앞으로 기어가며 미는 것 말고 할 게 없다 → 후진해서 틈을 만든 뒤 돌아간다.
  it('가로로 선 차에 코가 닿아 있어도 후진해서 돌아 지나간다', () => {
    const s0 = STRAIGHT + 100;
    const me = car('audi-r8-v10');
    me.placeAt(track, s0, lineAt(s0));
    const blocker = car('porsche-911-gt3-rs');
    const at = s0 + me.params.halfLength + blocker.params.halfWidth + 0.1;
    blocker.placeAt(track, at, lineAt(at));
    blocker.yaw += Math.PI / 2;
    const ai = new AiDriver(track, line, me, { pace: 0.95 });
    run(me, ai, [{ v: blocker, input: parked() }], 10);
    expect(progress(me, s0)).toBeGreaterThan(30);
  });

  it('가로로 선 차는 차 길이만큼 넓게 비켜 부딪히지 않는다', () => {
    const s0 = STRAIGHT + 50;
    const at = s0 + 220;
    const blocker = car('porsche-911-gt3-rs');
    blocker.placeAt(track, at, lineAt(at));
    blocker.yaw += Math.PI / 2;
    const me = car('audi-r8-v10');
    me.placeAt(track, s0, lineAt(s0));
    me.setSpeed(30);
    const ai = new AiDriver(track, line, me, { pace: 0.95 });
    const hit = run(me, ai, [{ v: blocker, input: parked() }], 20, () => progress(me, s0) > 260);
    expect(progress(me, s0)).toBeGreaterThan(260);
    expect(hit).toBe(0);
  });

  // 비킬 거리를 내 자리의 주행선에서 재서, 급커브 앞뒤에서는 코를 맞댄 채 후진과 전진만 되풀이했다.
  it.each([750, 2000, 2250])('주행선이 옆으로 빠르게 옮겨 가는 곳(출발선에서 %im)에 선 차도 비켜 간다', (d) => {
    for (const across of [0, Math.PI / 2]) {
      const at = (CITY_CIRCUIT.startS + d) % track.length, s0 = at - 120;
      const blocker = car('porsche-911-gt3-rs');
      blocker.placeAt(track, at, lineAt(at));
      blocker.yaw += across;
      const me = car('audi-r8-v10');
      me.placeAt(track, s0, lineAt(s0));
      me.setSpeed(12);
      const ai = new AiDriver(track, line, me, { pace: 0.8 });
      run(me, ai, [{ v: blocker, input: parked() }], 25, () => progress(me, s0) > 160);
      expect(progress(me, s0), across ? '가로로 섰다' : '나란히 섰다').toBeGreaterThan(160);
    }
  });

  it('역주행해 오는 차를 피한다', () => {
    const s0 = STRAIGHT + 50;
    const at = s0 + 330;
    const wrong = car('nissan-gtr-nismo');
    wrong.placeAt(track, at, lineAt(at));
    wrong.yaw += Math.PI;
    wrong.setSpeed(30);
    const me = car('audi-r8-v10');
    me.placeAt(track, s0, lineAt(s0));
    me.setSpeed(30);
    const ai = new AiDriver(track, line, me, { pace: 0.95 });
    const hit = run(me, ai, [{ v: wrong, input: { ...emptyInput(), throttle: 0.4 } }], 12, () => progress(me, s0) > progress(wrong, s0) + 20);
    expect(progress(me, s0)).toBeGreaterThan(progress(wrong, s0) + 20);
    expect(hit).toBe(0);
  });

  // 부딪혀 돌아간 차: 코가 벽 쪽으로 120°·150°, 또는 완전히 거꾸로(180°). 앞으로만 밀면 벽에 박힌 채 멈춰 있었다.
  for (const [side, deg] of [[-1, 120], [-1, 150], [1, 180]] as const) {
    it(`${side < 0 ? '오른' : '왼'}쪽 벽을 보고 ${deg}° 돌아가 있으면 후진해서 빠져나와 다시 달린다`, () => {
      const s0 = STRAIGHT + 150;
      const me = car('audi-r8-v10');
      const hw = track.halfWidth[Math.round(s0 / track.spacing)]!;
      me.placeAt(track, s0, side * (hw - 2.4));
      const fwd = Math.atan2(me.q.tx, me.q.tz);
      const toWall = Math.atan2(side * me.q.lx, side * me.q.lz) - fwd;
      me.yaw = fwd + Math.sign(Math.atan2(Math.sin(toWall), Math.cos(toWall))) * ((deg * Math.PI) / 180);
      const ai = new AiDriver(track, line, me, { pace: 0.95 });
      run(me, ai, [], 12);
      expect(progress(me, s0)).toBeGreaterThan(60);
      expect(Math.abs(headingError(me))).toBeLessThan(0.5);
    });
  }
});
