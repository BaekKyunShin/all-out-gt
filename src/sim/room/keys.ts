import type { DriverInput } from '../vehicle/types';

/** 키보드 조작은 여섯 비트면 된다(변속은 언제나 자동). */
export const KEY = { left: 1, right: 2, gas: 4, brake: 8, handbrake: 16, boost: 32 } as const;

export const keysOf = ({ steer, throttle, brake, handbrake, nitro }: DriverInput): number =>
  (steer < 0 ? KEY.left : 0) | (steer > 0 ? KEY.right : 0) | (throttle > 0 ? KEY.gas : 0) |
  (brake > 0 ? KEY.brake : 0) | (handbrake ? KEY.handbrake : 0) | (nitro ? KEY.boost : 0);

/** 그 키를 누르고 있는 조작. out을 고쳐 쓴다. */
export function press(keys: number, out: DriverInput): void {
  const on = (key: number): number => ((keys & key) > 0 ? 1 : 0);
  out.steer = on(KEY.right) - on(KEY.left);
  out.throttle = on(KEY.gas);
  out.brake = on(KEY.brake);
  out.handbrake = on(KEY.handbrake) > 0;
  out.nitro = on(KEY.boost) > 0;
  out.shiftUp = out.shiftDown = false;
  out.steerMode = 'keyboard';
}
