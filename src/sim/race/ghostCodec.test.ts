import { describe, expect, it } from 'vitest';
import { decodeInputs, decodeMarks, decodeMotion, encodeInputs, encodeMarks, encodeMotion, inputsByteLength } from './ghostCodec';
import type { InputLog, MotionFrame } from './ghostTypes';

const frame = (k: number): MotionFrame => ({
  x: 1234.5678 + k,
  y: 12.345,
  z: -987.654 - k,
  yaw: 3.1 - k * 0.5,
  nx: 0.05,
  nz: -0.02,
  bodyPitch: -0.012,
  bodyRoll: 0.034,
  steer: 0.21,
  speed: 83.33,
  brake: k % 2 === 0,
  reverse: false,
});

describe('ghostCodec', () => {
  it('움직임: 위치 1mm, 각도 0.0001rad, 속도 0.01m/s 안으로 되돌아온다', () => {
    const frames = [frame(0), frame(1), frame(2)];
    const back = decodeMotion(encodeMotion(frames));
    expect(back.length).toBe(3);
    back.forEach((b, i) => {
      const a = frames[i]!;
      expect(Math.abs(b.x - a.x)).toBeLessThan(1e-3);
      expect(Math.abs(b.z - a.z)).toBeLessThan(1e-3);
      expect(Math.abs(b.yaw - a.yaw)).toBeLessThan(1e-4);
      expect(Math.abs(b.nx - a.nx)).toBeLessThan(1e-4);
      expect(Math.abs(b.bodyRoll - a.bodyRoll)).toBeLessThan(1e-4);
      expect(Math.abs(b.steer - a.steer)).toBeLessThan(1e-4);
      expect(Math.abs(b.speed - a.speed)).toBeLessThan(0.01);
      expect(b.brake).toBe(a.brake);
      expect(b.reverse).toBe(a.reverse);
    });
  });

  it('움직임: 방향은 직접 −π~π로 접어 넣는다(Int16 범위를 넘지 않게)', () => {
    const back = decodeMotion(encodeMotion([{ ...frame(0), yaw: 4 }, { ...frame(1), yaw: -10 }]));
    expect(Math.abs(back[0]!.yaw - (4 - 2 * Math.PI))).toBeLessThan(1e-4);
    expect(Math.abs(back[1]!.yaw - (-10 + 4 * Math.PI))).toBeLessThan(1e-4);
  });

  it('움직임: 저장된 바이트의 자리와 배율(바꾸면 이미 저장된 기록을 읽지 못한다)', () => {
    const f: MotionFrame = { x: 1, y: 2, z: -3, yaw: 0.5, nx: 0, nz: -1, bodyPitch: 0.01, bodyRoll: -0.01, steer: 0.1, speed: 50, brake: true, reverse: true };
    const bytes = encodeMotion([f]);
    expect(Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')).toBe(
      ['01000000', '0000803f', '00000040', '000040c0', '8813', '0000', '0180', '6400', '9cff', 'e803', '8813', '03'].join(''),
    );
    expect(decodeMotion(bytes)[0]!.nz).toBe(-1);
  });

  it('조작: 값이 비트 단위로 같다', () => {
    const log: InputLog = {
      changes: [
        { tick: 0, throttle: 1, brake: 0, steer: 0, handbrake: false, nitro: false, steerMode: 'keyboard' },
        { tick: 37, throttle: 0.123456789012345, brake: 0.5, steer: -0.987654321, handbrake: true, nitro: true, steerMode: 'direct' },
      ],
      recovers: [12, 4000],
      ticks: 9876,
    };
    expect(decodeInputs(encodeInputs(log))).toEqual(log);
  });

  it('inputsByteLength: encodeInputs가 내는 바이트 수 그대로(서버가 뒤에 붙은 군더더기를 거르는 데 쓴다)', () => {
    const change = { tick: 0, throttle: 1, brake: 0, steer: 0, handbrake: false, nitro: false, steerMode: 'keyboard' } as const;
    for (const log of [
      { changes: [], recovers: [], ticks: 1 },
      { changes: [change, { ...change, tick: 5 }], recovers: [3], ticks: 10 },
      { changes: [change], recovers: [1, 2, 3, 4], ticks: 10 },
    ] satisfies InputLog[]) {
      expect(inputsByteLength(log)).toBe(encodeInputs(log).length);
    }
  });

  it('표지: 0.01ms 안으로', () => {
    const marks = [612.5, 845.25, 90123.456];
    decodeMarks(encodeMarks(marks)).forEach((m, i) => expect(Math.abs(m - marks[i]!)).toBeLessThan(0.01));
  });

  it('잘린 데이터는 예외(저장소가 손상으로 본다)', () => {
    const bytes = encodeMotion([frame(0), frame(1)]);
    expect(() => decodeMotion(bytes.subarray(0, bytes.length - 5))).toThrow();
    expect(() => decodeInputs(new Uint8Array(3))).toThrow();
  });
});
