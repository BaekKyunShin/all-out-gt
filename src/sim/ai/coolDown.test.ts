import { describe, expect, it } from 'vitest';
import { CARS } from '../../data/cars';
import { COAST_CIRCUIT } from '../../data/tracks/coast';
import { createContact, resolveWalls } from '../collision/collision';
import { SIM_STEP } from '../step';
import { buildTrack } from '../track/track';
import { calibrate } from '../vehicle/calibrate';
import { FULL_ASSISTS, emptyInput } from '../vehicle/types';
import { Vehicle } from '../vehicle/vehicle';
import { coolDown, cooldownPedals } from './coolDown';

const track = buildTrack(COAST_CIRCUIT.layout);

describe('coolDown — 결승 뒤 자동 운전', () => {
  it('누르던 키와 상관없이 왼쪽으로 비켜 서며 벽에 닿지 않고 멈춘 채로 있는다', () => {
    const v = new Vehicle(calibrate(CARS[0]!));
    v.placeAt(track, COAST_CIRCUIT.startS, -3);
    v.setSpeed(60);
    const input = { ...emptyInput(), throttle: 1, nitro: true, steer: 1 };
    const contact = createContact();
    let wall = 0;
    for (let i = 0; i < 12 * 120; i++) {
      coolDown(v, track, input);
      v.step(SIM_STEP, input, { track, gripScale: 1, assists: FULL_ASSISTS });
      wall += resolveWalls(v, track, contact);
    }
    expect(input).toMatchObject({ steerMode: 'direct', throttle: 0, nitro: false, handbrake: true });
    expect(Math.abs(v.speed)).toBeLessThan(0.3);
    expect(v.q.lateral).toBeGreaterThan(2);
    expect(wall).toBe(0);
  });
});

describe('결승 뒤 차 세우기 페달', () => {
  it('빠를 때는 가속 없이 꾹 제동', () => {
    const p = cooldownPedals(50);
    expect(p.throttle).toBe(0);
    expect(p.brake).toBeGreaterThan(0.55);
    expect(p.handbrake).toBe(false);
  });

  it('거의 서면 후진이 걸리지 않게(브레이크 0.5 미만) 손브레이크로 붙잡는다', () => {
    for (const sp of [3, 1, 0.3, 0]) {
      const p = cooldownPedals(sp);
      expect(p.throttle).toBe(0);
      expect(p.brake).toBeLessThan(0.5);
      expect(p.handbrake).toBe(true);
    }
  });
});
