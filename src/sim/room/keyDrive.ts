import { keyboardDriver } from '../ai/keyboardDriver';
import { SIM_HZ } from '../step';
import type { Track } from '../track/track';
import type { DriverInput } from '../vehicle/types';
import { Vehicle } from '../vehicle/vehicle';
import { copyState } from './copyState';

/** 이만큼(틱, 2초) 서 있으면 갇힌 것이다. */
const STUCK = 2 * SIM_HZ;

/**
 * 방에서 스스로 달리는 차(자동 주행 · 봇): 키보드로 누를 수 있는 조작만 만든다.
 * 되감으면 판의 차(me)가 다른 물체로 바뀌므로, 운전자는 제 사본을 보고 판의 모습은 틱마다 옮겨 온다 — 새로 붙이면 누르던 키를 잊는다.
 * 후진할 줄은 모른다: 2초 동안 꼼짝 못 하면 stuck을 부른다(부르는 쪽이 R을 누른다).
 */
export function keyDrive(track: Track, gripScale: number, style?: Parameters<typeof keyboardDriver>[3], stuck?: () => void): (me: Vehicle, tick: number, out: DriverInput) => void {
  let seen: Vehicle | undefined, drive: ReturnType<typeof keyboardDriver>, still = 0;
  return (me, tick, out) => {
    if (!seen) drive = keyboardDriver(track, (seen = new Vehicle(me.params)), gripScale, style);
    copyState(me, seen);
    drive(tick, out);
    still = me.speed < 1 ? still + 1 : 0;
    if (still < STUCK) return;
    still = 0;
    stuck?.();
  };
}
