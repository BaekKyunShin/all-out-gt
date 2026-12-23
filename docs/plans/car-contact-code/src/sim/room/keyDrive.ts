import { keyboardDriver } from '../ai/keyboardDriver';
import type { Track } from '../track/track';
import type { DriverInput } from '../vehicle/types';
import type { Vehicle } from '../vehicle/vehicle';

/** 방에서 스스로 달리는 차(자동 주행 · 봇): 키보드로 누를 수 있는 조작만 만든다. 되감으면 판의 차가 다른 물체로 바뀌므로 그때마다 새로 붙는다. */
export function keyDrive(track: Track, gripScale: number, opts?: Parameters<typeof keyboardDriver>[3]): (me: Vehicle, tick: number, out: DriverInput) => void {
  let of: Vehicle | undefined, drive: ReturnType<typeof keyboardDriver>;
  return (me, tick, out) => {
    if (me !== of) drive = keyboardDriver(track, (of = me), gripScale, opts);
    drive(tick, out);
  };
}
