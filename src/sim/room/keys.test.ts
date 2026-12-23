import { describe, expect, it } from 'vitest';
import { emptyInput } from '../vehicle/types';
import { KEY, keysOf, press } from './keys';

describe('키 여섯 비트', () => {
  it('어떤 조합이든 조작으로 바꿨다가 되돌리면 같다', () => {
    const input = emptyInput();
    for (let keys = 0; keys < 64; keys++) {
      if ((keys & (KEY.left | KEY.right)) === (KEY.left | KEY.right)) continue; // 양쪽을 함께 누르면 가운데다
      press(keys, input);
      expect(keysOf(input)).toBe(keys);
    }
  });

  it('왼쪽과 오른쪽을 함께 누르면 조향이 없다', () => {
    const input = emptyInput();
    press(KEY.left | KEY.right, input);
    expect(input.steer).toBe(0);
  });

  it('앞서 쓰던 조작의 흔적을 남기지 않는다', () => {
    const input = { ...emptyInput(), steerMode: 'direct' as const, shiftUp: true, steer: 0.4, throttle: 0.3 };
    press(0, input);
    expect(input).toEqual({ ...emptyInput(), steerMode: 'keyboard' });
  });
});
