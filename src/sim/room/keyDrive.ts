import { keyboardDriver } from '../ai/keyboardDriver';
import type { Track } from '../track/track';
import type { DriverInput } from '../vehicle/types';
import { Vehicle } from '../vehicle/vehicle';
import { copyState } from './copyState';

/**
 * 방에서 스스로 달리는 차(자동 주행 · 봇): 키보드로 누를 수 있는 조작만 만든다.
 * 되감으면 판의 차(me)가 다른 물체로 바뀌므로, 운전자는 제 사본을 보고 판의 모습은 틱마다 옮겨 온다 — 새로 붙이면 누르던 키를 잊는다.
 */
export function keyDrive(track: Track, gripScale: number, style?: Parameters<typeof keyboardDriver>[3]): (me: Vehicle, tick: number, out: DriverInput) => void {
  let seen: Vehicle | undefined, drive: ReturnType<typeof keyboardDriver>;
  return (me, tick, out) => {
    if (!seen) drive = keyboardDriver(track, (seen = new Vehicle(me.params)), gripScale, style);
    copyState(me, seen);
    drive(tick, out);
  };
}
