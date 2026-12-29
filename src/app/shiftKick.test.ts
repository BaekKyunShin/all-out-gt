import { describe, expect, it } from 'vitest';
import { ShiftKick } from './shiftKick';

const DT = 1 / 60;

function run(k: ShiftKick, seconds: number): { fov: number; shake: number } {
  let s = { fov: 0, shake: 0 };
  for (let t = 0; t < seconds - 1e-9; t += DT) s = k.update(DT, 0);
  return { ...s };
}

describe('ShiftKick: 올려 변속 순간 카메라 킥', () => {
  it('변속이 없으면 아무것도 더하지 않는다', () => {
    expect(run(new ShiftKick(), 1)).toEqual({ fov: 0, shake: 0 });
  });

  it('변속 순간 시야각이 재빨리(0.06초 안) 부풀고 흔들린 뒤 0.6초 안에 가라앉는다', () => {
    const k = new ShiftKick();
    k.update(DT, 0.97);
    const peak = run(k, 0.05);
    expect(peak.fov).toBeGreaterThan(1.2);
    expect(peak.fov).toBeLessThan(4);
    expect(peak.shake).toBeGreaterThan(0.1);
    expect(run(k, 0.6).fov).toBeLessThan(0.1);
  });

  it('높은 rpm에서 변속할수록 세다', () => {
    const lo = new ShiftKick();
    const hi = new ShiftKick();
    lo.update(DT, 0.5);
    hi.update(DT, 1);
    expect(run(hi, 0.05).fov).toBeGreaterThan(run(lo, 0.05).fov);
  });

  it('멀미 방지 배수(comfort)를 따른다', () => {
    const k = new ShiftKick(0);
    k.update(DT, 1);
    expect(run(k, 0.05)).toEqual({ fov: 0, shake: 0 });
    // 달리는 중에 바꿔도 따른다
    k.comfort = 1;
    k.update(DT, 1);
    expect(run(k, 0.05).shake).toBeGreaterThan(0.1);
  });
});
