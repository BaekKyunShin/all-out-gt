import { describe, expect, it } from 'vitest';
import { createRng } from '../../core/rng';
import { encodeMotion } from '../../sim/race/ghostCodec';
import type { MotionFrame } from '../../sim/race/ghostTypes';
import { decodePoses, encodePoses, isPoseBatch, openRelay, POSE_MAX, POSE_RECOVERED, relayFrame, type PoseSample } from './poseCodec';
import { ROOM_MAX } from './protocol';

/** 자세 묶음의 바이트. 받는 쪽은 낯선 바이트를 읽는다(방 서버는 내용을 풀지 않고 넘긴다). */

const HEAD = 2;
const SAMPLE = 36;
/** 표본 안의 자리: 틱 0 · x 4 · y 8 · z 12 · … · 달린 거리 31 · 표시 35. */
const AT = { tick: 0, x: 4, y: 8, z: 12, distance: 31, flags: 35 } as const;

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
  reverse: k % 3 === 0,
});
const sample = (k: number): PoseSample => ({ tick: 800 + k * 8, frame: frame(k), distance: 512.25 + k * 5.5, flags: k === 1 ? POSE_RECOVERED : 0 });
const samples = (n: number): PoseSample[] => Array.from({ length: n }, (_, k) => sample(k));

const hex = (bytes: Uint8Array): string => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
/** 맞는 묶음(표본 n개)을 만들어 바이트를 고친다. */
function broken(n: number, edit: (d: DataView) => void): Uint8Array {
  const bytes = encodePoses(samples(n));
  edit(new DataView(bytes.buffer));
  return bytes;
}
/** 큰 버퍼 한가운데에 놓인 같은 바이트(WebSocket · Node Buffer가 이렇게 줄 수 있다). */
function inside(bytes: Uint8Array): Uint8Array {
  const big = new Uint8Array(bytes.length + 24).fill(0xff);
  big.set(bytes, 13);
  return big.subarray(13, 13 + bytes.length);
}

describe('자세 묶음', () => {
  it('되돌리면 같은 표본이다(위치 1mm, 각도 0.0001rad, 속도 0.01m/s 안)', () => {
    const sent = samples(3);
    const back = decodePoses(encodePoses(sent))!;
    expect(back.length).toBe(3);
    back.forEach((b, k) => {
      const a = sent[k]!;
      expect(b.tick).toBe(a.tick);
      expect(b.distance).toBe(a.distance);
      expect(b.flags).toBe(a.flags);
      expect(Math.abs(b.frame.x - a.frame.x)).toBeLessThan(1e-3);
      expect(Math.abs(b.frame.y - a.frame.y)).toBeLessThan(1e-3);
      expect(Math.abs(b.frame.z - a.frame.z)).toBeLessThan(1e-3);
      for (const key of ['yaw', 'nx', 'nz', 'bodyPitch', 'bodyRoll', 'steer'] as const) expect(Math.abs(b.frame[key] - a.frame[key])).toBeLessThan(1e-4);
      expect(Math.abs(b.frame.speed - a.frame.speed)).toBeLessThan(0.01);
      expect(b.frame.brake).toBe(a.frame.brake);
      expect(b.frame.reverse).toBe(a.frame.reverse);
    });
  });

  it('출발선 뒤의 음수 거리 · 32비트를 채운 틱도 그대로, 방향은 −π~π로 접힌다', () => {
    const back = decodePoses(
      encodePoses([
        { ...sample(0), tick: 0, distance: -24.5, frame: { ...frame(0), yaw: 4 } },
        { ...sample(1), tick: 0xffff_ffff, frame: { ...frame(1), yaw: -10 } },
      ]),
    )!;
    expect(back.map((s) => s.tick)).toEqual([0, 0xffff_ffff]);
    expect(back[0]!.distance).toBe(-24.5);
    expect(Math.abs(back[0]!.frame.yaw - (4 - 2 * Math.PI))).toBeLessThan(1e-4);
    expect(Math.abs(back[1]!.frame.yaw - (-10 + 4 * Math.PI))).toBeLessThan(1e-4);
  });

  it('바이트 자리(바꾸면 ROOM_PROTOCOL을 올린다): 종류 · 개수 · [틱 · 움직임 · 거리 · 표시], 리틀 엔디언', () => {
    const f: MotionFrame = { x: 1, y: 2, z: -3, yaw: 0.5, nx: 0, nz: -1, bodyPitch: 0.01, bodyRoll: -0.01, steer: 0.1, speed: 50, brake: true, reverse: true };
    expect(hex(encodePoses([{ tick: 8, frame: f, distance: 10, flags: POSE_RECOVERED }]))).toBe(
      ['01', '01', '08000000', '0000803f', '00000040', '000040c0', '8813', '0000', '0180', '6400', '9cff', 'e803', '8813', '03', '00002041', '01'].join(''),
    );
  });

  it('움직임은 저장된 기록과 같은 바이트다', () => {
    const sent = samples(POSE_MAX);
    const bytes = encodePoses(sent);
    const saved = encodeMotion(sent.map((s) => s.frame)).subarray(4);
    sent.forEach((_, k) => {
      const o = HEAD + k * SAMPLE + 4;
      expect(hex(bytes.subarray(o, o + 27))).toBe(hex(saved.subarray(k * 27, (k + 1) * 27)));
    });
  });

  it('가장 큰 묶음이 254바이트다(방의 상한 256 안)', () => {
    const bytes = encodePoses(samples(POSE_MAX));
    expect(bytes.length).toBe(254);
    expect(decodePoses(bytes)?.length).toBe(POSE_MAX);
  });

  it('빈 묶음과 너무 큰 묶음은 부르는 쪽의 잘못이라 던진다', () => {
    expect(() => encodePoses([])).toThrow();
    expect(() => encodePoses(samples(POSE_MAX + 1))).toThrow();
  });

  it('큰 버퍼의 일부여도 바르게 읽는다', () => {
    const bytes = encodePoses(samples(2));
    expect(isPoseBatch(inside(bytes))).toBe(true);
    expect(decodePoses(inside(bytes))).toEqual(decodePoses(bytes));
    const relayed = relayFrame(3, inside(bytes));
    expect(hex(relayed)).toBe(`03${hex(bytes)}`);
    expect(openRelay(inside(relayed))).toEqual({ runner: 3, samples: decodePoses(bytes) });
  });
});

/** 종류 · 개수 · 길이가 틀린 것: 방 서버도 풀지 않고 거른다. */
const BAD_SHAPE: [string, Uint8Array][] = [
  ['빈 바이트', new Uint8Array(0)],
  ['머리가 잘림', encodePoses(samples(1)).subarray(0, 1)],
  ['모르는 종류', broken(2, (d) => d.setUint8(0, 2))],
  ['개수 0', new Uint8Array([1, 0])],
  ['개수가 상한을 넘음', (() => {
    const bytes = new Uint8Array(HEAD + (POSE_MAX + 1) * SAMPLE);
    bytes.set([1, POSE_MAX + 1]);
    return bytes;
  })()],
  ['개수가 실제보다 많음', broken(2, (d) => d.setUint8(1, 3))],
  ['개수가 실제보다 적음', broken(2, (d) => d.setUint8(1, 1))],
  ['끝이 잘림', encodePoses(samples(2)).subarray(0, HEAD + 2 * SAMPLE - 1)],
  ['뒤에 군더더기', (() => {
    const bytes = new Uint8Array(HEAD + SAMPLE + 1);
    bytes.set(encodePoses(samples(1)));
    return bytes;
  })()],
];

/** 꼴은 맞지만 값이 틀린 것(둘째 표본을 고친다 — 첫 표본만 보는 검사를 잡는다). */
const second = HEAD + SAMPLE;
const BAD_VALUE: [string, Uint8Array][] = [
  ['틱이 같음', broken(2, (d) => d.setUint32(second + AT.tick, 800, true))],
  ['틱이 거꾸로', broken(2, (d) => d.setUint32(second + AT.tick, 792, true))],
  ...(['x', 'y', 'z', 'distance'] as const).flatMap((key): [string, Uint8Array][] => [
    [`${key}가 NaN`, broken(2, (d) => d.setFloat32(second + AT[key], NaN, true))],
    [`${key}가 무한대`, broken(2, (d) => d.setFloat32(second + AT[key], -Infinity, true))],
    [`${key}가 100km 밖`, broken(2, (d) => d.setFloat32(second + AT[key], 100_001, true))],
    [`${key}가 −100km 밖`, broken(2, (d) => d.setFloat32(second + AT[key], -100_001, true))],
  ]),
];

describe('틀린 자세 묶음', () => {
  it.each(BAD_SHAPE)('꼴이 틀리면 풀지 않고도 거른다: %s', (_, bytes) => {
    expect(isPoseBatch(bytes)).toBe(false);
    expect(decodePoses(bytes)).toBeUndefined();
    expect(openRelay(relayFrame(0, bytes))).toBeUndefined();
  });

  it.each(BAD_VALUE)('값이 틀리면 묶음째 버린다: %s', (_, bytes) => {
    expect(isPoseBatch(bytes)).toBe(true);
    expect(decodePoses(bytes)).toBeUndefined();
    expect(openRelay(relayFrame(0, bytes))).toBeUndefined();
  });

  it('100km까지는 받는다', () => {
    const bytes = broken(2, (d) => d.setFloat32(second + AT.x, -100_000, true));
    expect(decodePoses(bytes)?.[1]?.frame.x).toBe(-100_000);
  });

  it('무작위 바이트에 던지지 않고, 받아들인 것은 모두 쓸 수 있는 값이다', () => {
    const rng = createRng(20261222);
    let taken = 0;
    for (let i = 0; i < 6000; i++) {
      const n = rng.int(1, POSE_MAX);
      // 셋 중 하나는 길이까지 아무렇게나, 나머지는 머리와 길이만 맞춘다(값 검사까지 가게)
      const shaped = i % 3 !== 0;
      const bytes = Uint8Array.from({ length: shaped ? HEAD + n * SAMPLE : rng.int(0, 300) }, () => rng.int(0, 255));
      if (shaped) bytes.set([1, n]);
      const got = decodePoses(bytes);
      expect(() => openRelay(bytes)).not.toThrow();
      if (!got) continue;
      taken++;
      got.forEach((s, k) => {
        const numbers = [s.tick, s.distance, s.flags, ...Object.values(s.frame).filter((v) => typeof v === 'number')];
        if (!numbers.every(Number.isFinite) || Math.abs(s.distance) > 100_000) throw new Error(`쓸 수 없는 값: ${JSON.stringify(s)}`);
        if (k > 0 && s.tick <= got[k - 1]!.tick) throw new Error('틱이 오르지 않는다');
      });
    }
    // 하나도 받아들이지 않았으면 위의 확인이 돈 적이 없는 것이다
    expect(taken).toBeGreaterThan(0);
  });
});

describe('중계', () => {
  it('앞에 순번 한 바이트만 붙이고, 받는 쪽이 누구의 표본인지 안다', () => {
    const bytes = encodePoses(samples(3));
    for (const runner of [0, ROOM_MAX - 1]) {
      const relayed = relayFrame(runner, bytes);
      expect(relayed.length).toBe(bytes.length + 1);
      expect(openRelay(relayed)).toEqual({ runner, samples: decodePoses(bytes) });
    }
  });

  it('방 인원을 넘는 순번 · 빈 바이트는 버린다', () => {
    expect(openRelay(relayFrame(ROOM_MAX, encodePoses(samples(1))))).toBeUndefined();
    expect(openRelay(new Uint8Array(0))).toBeUndefined();
    expect(openRelay(new Uint8Array([0]))).toBeUndefined();
  });
});
