import { describe, expect, it } from 'vitest';
import { smoothstep } from '../core/math';
import { comfortFromQuery, SPEED_FEEL, SpeedFeel, STILL_COMFORT } from './speedFeel';

const KMH = 1 / 3.6;

function run(feel: SpeedFeel, seconds: number, speed: number, nitro: boolean, dt = 1 / 60): void {
  for (let t = 0; t < seconds; t += dt) feel.update(dt, speed, nitro);
}

describe('SpeedFeel 속도별 세기', () => {
  it('서 있으면 모든 효과가 0이다', () => {
    const s = new SpeedFeel().update(1 / 60, 0, false);
    expect(s.radial).toBe(0);
    expect(s.aberration).toBe(0);
    expect(s.lines).toBe(0);
    expect(s.motionBlur).toBe(0);
    expect(s.vignette).toBe(0);
    expect(s.desaturate).toBe(0);
    expect(s.air).toBe(0);
    expect(s.burst).toBe(0);
    expect(s.boostStarted).toBe(false);
  });

  it('기존 방사형 블러·색수차·속도선 공식을 그대로 쓴다(니트로 포함)', () => {
    const feel = new SpeedFeel();
    run(feel, 3, 50, true);
    const s = feel.update(1 / 60, 50, true);
    expect(s.radial).toBeCloseTo(smoothstep(20, 75, 50) * 0.65 + 0.35, 2);
    expect(s.aberration).toBeCloseTo(smoothstep(30, 80, 50) * 0.5 + 0.45, 2);
    expect(s.lines).toBeCloseTo(smoothstep(38, 80, 50) * 0.6 + 0.6, 2);
  });

  it('카메라 모션 블러는 시속 70km 아래에서는 0, 그 위로 빨라질수록 세지고 상한을 넘지 않는다', () => {
    const at = (kmh: number): number => new SpeedFeel().update(1 / 60, kmh * KMH, false).motionBlur;
    expect(at(60)).toBe(0);
    expect(at(69)).toBe(0);
    expect(at(100)).toBeGreaterThan(0);
    expect(at(160)).toBeGreaterThan(at(100));
    expect(at(240)).toBeGreaterThan(at(160));
    expect(at(400)).toBeLessThanOrEqual(SPEED_FEEL.motionBlur.max + 1e-9);
  });

  it('비네트·가장자리 채도 빼기는 속도와 함께 0에서 1까지 오른다', () => {
    const at = (kmh: number) => new SpeedFeel().update(1 / 60, kmh * KMH, false);
    expect(at(40).vignette).toBe(0);
    expect(at(150).vignette).toBeGreaterThan(0);
    expect(at(150).desaturate).toBeGreaterThan(0);
    expect(at(320).vignette).toBeLessThanOrEqual(1);
    expect(at(320).desaturate).toBeLessThanOrEqual(1);
    expect(at(250).vignette).toBeGreaterThan(at(150).vignette);
  });

  it('공기 흐름 줄무늬는 시속 100km 아래에서 보이지 않는다', () => {
    expect(new SpeedFeel().update(1 / 60, 95 * KMH, false).air).toBe(0);
    expect(new SpeedFeel().update(1 / 60, 200 * KMH, false).air).toBeGreaterThan(0.3);
  });

  it('후진도 속도의 크기로 본다', () => {
    const f = new SpeedFeel().update(1 / 60, -40, false);
    const b = new SpeedFeel().update(1 / 60, 40, false);
    expect(f.motionBlur).toBeCloseTo(b.motionBlur, 9);
    expect(f.radial).toBeCloseTo(b.radial, 9);
  });
});

describe('SpeedFeel 니트로 순간 폭발', () => {
  it('니트로를 켜는 순간에만 boostStarted, 폭발값은 1에서 1초 안에 거의 0으로 준다', () => {
    const feel = new SpeedFeel();
    run(feel, 1, 40, false);
    const first = feel.update(1 / 60, 40, true);
    expect(first.boostStarted).toBe(true);
    expect(first.burst).toBeGreaterThan(0.9);
    const second = feel.update(1 / 60, 40, true);
    expect(second.boostStarted).toBe(false);
    run(feel, 1, 40, true);
    expect(feel.update(1 / 60, 40, true).burst).toBeLessThan(0.05);
  });

  it('니트로를 껐다가 잠시 뒤 다시 켜면 또 터진다', () => {
    const feel = new SpeedFeel();
    feel.update(1 / 60, 40, true);
    run(feel, 1.5, 40, false);
    expect(feel.update(1 / 60, 40, true).boostStarted).toBe(true);
  });

  it('짧게 여러 번 눌러도 쿨다운(약 1초) 안에서는 한 번만 터진다', () => {
    const feel = new SpeedFeel();
    let count = 0;
    for (let k = 0; k < 4; k++) {
      for (let t = 0; t < 0.15; t += 1 / 60) count += feel.update(1 / 60, 40, true).boostStarted ? 1 : 0;
      for (let t = 0; t < 0.1; t += 1 / 60) count += feel.update(1 / 60, 40, false).boostStarted ? 1 : 0;
    }
    expect(count).toBe(1);
  });

  it('시야각 반동은 튀지 않고 0.1초 안에 대부분 올랐다가 1.5초 뒤 거의 0으로 돌아온다', () => {
    const feel = new SpeedFeel();
    run(feel, 1, 40, false);
    const first = feel.update(1 / 60, 40, true).fov;
    expect(first).toBeLessThan(SPEED_FEEL.burst.fov * 0.5);
    let peak = 0;
    for (let t = 0; t < 0.12; t += 1 / 60) peak = Math.max(peak, feel.update(1 / 60, 40, true).fov);
    expect(peak).toBeGreaterThan(SPEED_FEEL.burst.fov * 0.6);
    expect(peak).toBeLessThanOrEqual(SPEED_FEEL.burst.fov);
    run(feel, 1.5, 40, true);
    expect(feel.update(1 / 60, 40, true).fov).toBeLessThan(0.1);
  });

  it('폭발 순간 방사형 블러·색수차가 니트로를 계속 누를 때보다 세다', () => {
    const feel = new SpeedFeel();
    run(feel, 1, 50, false);
    const burst = { ...feel.update(1 / 60, 50, true) };
    run(feel, 2, 50, true);
    const steady = feel.update(1 / 60, 50, true);
    expect(burst.radial).toBeGreaterThan(steady.radial + 0.2);
    expect(burst.aberration).toBeGreaterThan(steady.aberration + 0.2);
  });
});

describe('SpeedFeel 멀미 방지 배수', () => {
  it('comfort 0이면 모션 블러·방사형 블러·폭발 흔들림이 사라지고, 색수차·속도선은 남는다', () => {
    const feel = new SpeedFeel(SPEED_FEEL, 0);
    run(feel, 0.2, 60, false);
    const s = feel.update(1 / 60, 60, true);
    expect(s.motionBlur).toBe(0);
    expect(s.radial).toBe(0);
    expect(s.shake).toBe(0);
    expect(s.aberration).toBeGreaterThan(0);
    expect(s.lines).toBeGreaterThan(0);
  });

  it('comfort 0.5면 모션 블러가 절반이다', () => {
    const full = new SpeedFeel().update(1 / 60, 60, false).motionBlur;
    const half = new SpeedFeel(SPEED_FEEL, 0.5).update(1 / 60, 60, false).motionBlur;
    expect(half).toBeCloseTo(full * 0.5, 9);
  });

  it('달리는 중에 배수를 바꾸면 다음 프레임부터 따른다', () => {
    const feel = new SpeedFeel(), full = feel.update(1 / 60, 60, false).motionBlur;
    feel.comfort = STILL_COMFORT;
    expect(feel.update(1 / 60, 60, false).motionBlur).toBeCloseTo(full * STILL_COMFORT, 9);
  });
});

describe('comfortFromQuery', () => {
  it('?comfort=0~1을 읽고, 없거나 잘못되면 1, 범위 밖은 자른다', () => {
    expect(comfortFromQuery('')).toBe(1);
    expect(comfortFromQuery('?comfort=0')).toBe(0);
    expect(comfortFromQuery('?quality=low&comfort=0.5')).toBe(0.5);
    expect(comfortFromQuery('?comfort=7')).toBe(1);
    expect(comfortFromQuery('?comfort=-2')).toBe(0);
    expect(comfortFromQuery('?comfort=abc')).toBe(1);
    expect(comfortFromQuery('?comfort=')).toBe(1);
  });

  it('컴퓨터에서 「움직임 줄이기」를 켰으면 크게 낮추되 없애지는 않고, 주소의 값이 있으면 그것이 먼저다', () => {
    expect(comfortFromQuery('', true)).toBe(STILL_COMFORT);
    expect(comfortFromQuery('?comfort=abc', true)).toBe(STILL_COMFORT);
    expect(STILL_COMFORT).toBeGreaterThan(0);
    expect(STILL_COMFORT).toBeLessThan(0.4);
    for (const asked of [0, 0.5, 1]) expect(comfortFromQuery(`?comfort=${asked}`, true)).toBe(asked);
  });
});
