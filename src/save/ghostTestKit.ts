import { toBase64 } from '../core/base64';
import { encodeMotion } from '../sim/race/ghostCodec';

/** 시험용: 풀리는 가장 작은 움직임(멈춘 한 프레임). 저장소는 풀리지 않는(반투명한 차로 재생할 수 없는) 최고 기록을 받지 않는다. */
export const STILL_MOTION = toBase64(
  encodeMotion([{ x: 0, y: 0, z: 0, yaw: 0, nx: 0, nz: 0, bodyPitch: 0, bodyRoll: 0, steer: 0, speed: 0, brake: false, reverse: false }]),
);
