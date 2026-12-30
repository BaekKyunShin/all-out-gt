import { describe, expect, it } from 'vitest';
import { keyboardDriver } from '../sim/ai/keyboardDriver';
import { SURFACE_GRIP, type Surface } from '../data/challenge';
import type { SoloRun } from '../sim/race/soloRun';
import { soloStart, startSoloRun } from '../sim/race/soloStart';
import { SIM_STEP } from '../sim/step';
import { emptyInput, type DriverInput } from '../sim/vehicle/types';
import { type Lost, LostWatch } from './lostWatch';

const UP: Partial<DriverInput> = { throttle: 1 }, DOWN: Partial<DriverInput> = { brake: 1 };
function start(surface: Surface = 'dry', trackId = 'city', carId = 'porsche-911-gt3-rs') {
  const from = soloStart({ trackId, carId, surface, assists: 0 });
  return { run: startSoloRun(from), env: from.env };
}

/** seconds초 동안 누른 채 달리며(진짜 물리) 프레임마다 알림을 묻는다. 알림이 바뀐 때만 [초, 알림]으로. */
function hold(run: SoloRun, watch: LostWatch, seconds: number, keys: Partial<DriverInput>): [number, Lost | undefined][] {
  const input = { ...emptyInput(), steerMode: 'keyboard' as const, ...keys }, said: [number, Lost | undefined][] = [];
  let was: Lost | undefined | null = null;
  for (let k = 1; k <= Math.round(seconds / SIM_STEP); k++) {
    run.tick(input);
    if (k % 2) continue; // 60fps
    const now = watch.update(SIM_STEP * 2, run.vehicle, input, run.progress.wrongWay);
    if (now !== was) said.push([k * SIM_STEP, (was = now)]);
  }
  return said;
}
/** 벽을 정면으로 보고 들이받아 선 차. */
function atWall(): { run: SoloRun; watch: LostWatch } {
  const { run, env } = start(), watch = new LostWatch(), v = run.vehicle;
  v.placeAt(env.track, env.startS + 200, 0);
  v.yaw += Math.PI / 2;
  hold(run, new LostWatch(), 2.5, UP);
  expect(Math.abs(v.speed)).toBeLessThan(1.4);
  return { run, watch };
}

describe('아직 한 번도 ↑를 누르지 않았나(idle)', () => {
  it('다른 키만 누르는 동안은 그대로이고, ↑를 누르면 끝난다. 새 판에서는 다시 센다', () => {
    const { run } = start(), watch = new LostWatch();
    hold(run, watch, 1, {});
    hold(run, watch, 1, { steer: 1 });
    hold(run, watch, 1, DOWN);
    expect(watch.idle).toBe(true);
    hold(run, watch, 0.1, UP);
    expect(watch.idle).toBe(false);
    hold(run, watch, 1, {});
    expect(watch.idle).toBe(false);
    watch.reset();
    expect(watch.idle).toBe(true);
  });
});

describe('막혔을 때', () => {
  it.each([['↑', UP], ['↑+←', { ...UP, steer: -1 }], ['↑+→', { ...UP, steer: 1 }]])('벽을 보고 서서 %s만 누르면 2.5초 뒤에 알리고, ↓로 물러나면 바로 거둔다', (_name, keys) => {
    const { run, watch } = atWall();
    const said = hold(run, watch, 4, keys);
    expect(said.map(([, what]) => what)).toEqual([undefined, 'stuck']);
    expect(said[1]![0]).toBeGreaterThan(2.4);
    expect(said[1]![0]).toBeLessThan(3);
    const back = hold(run, watch, 3, DOWN);
    expect(back.map(([, what]) => what)).toEqual(['stuck', undefined]);
    expect(back[1]![0]).toBeLessThan(1);
  });

  it('키를 놓고 읽는 동안에도 남아 있고, R로 복귀해 움직이면 거둔다', () => {
    const { run, watch } = atWall();
    hold(run, watch, 3, UP);
    expect(hold(run, watch, 5, {})).toEqual([[expect.any(Number), 'stuck']]);
    run.requestRecover();
    const said = hold(run, watch, 1, UP);
    expect(said.at(-1)![1]).toBeUndefined();
    expect(said.at(-1)![0]).toBeLessThan(0.6);
  });

  it('스스로 서 있는 차에는 뜨지 않는다: 아무 키도 안 누름 · 브레이크를 밟고 ↑ · Space를 누른 채 ↑', () => {
    for (const keys of [{}, { throttle: 1, brake: 1 }, { throttle: 1, handbrake: true }]) {
      const { run, watch } = atWall();
      expect(hold(run, watch, 6, keys), JSON.stringify(keys)).toEqual([[expect.any(Number), undefined]]);
    }
  });

  it('새 판이면 처음부터 다시 센다', () => {
    const { run, watch } = atWall();
    hold(run, watch, 3, UP);
    watch.reset();
    expect(hold(run, watch, 1, UP)).toEqual([[expect.any(Number), undefined]]);
  });
});

describe('거꾸로 달릴 때', () => {
  it('거꾸로 달리는 동안 내내 알리고, 돌아서면 바로 거둔다', () => {
    const { run, env } = start(), watch = new LostWatch(), v = run.vehicle;
    v.placeAt(env.track, env.startS + 600, 0);
    v.yaw += Math.PI;
    const said = hold(run, watch, 6, UP);
    expect(said.map(([, what]) => what)).toEqual([undefined, 'wrong']);
    expect(said[1]![0]).toBeLessThan(4);
    v.yaw += Math.PI;
    v.setSpeed(5);
    expect(hold(run, watch, 1, UP)[0]).toEqual([expect.any(Number), undefined]);
  });

  it('R로 복귀하면 그 자리에서 거둔다(앞으로 다시 달릴 때까지 남지 않는다)', () => {
    const { run, env } = start(), watch = new LostWatch(), v = run.vehicle;
    v.placeAt(env.track, env.startS + 600, 0);
    v.yaw += Math.PI;
    hold(run, watch, 6, UP);
    run.requestRecover();
    expect(hold(run, watch, 0.2, {})).toEqual([[expect.any(Number), undefined]]);
  });

  it('↓를 누른 채 계속 뒤로 달려도 알린다', () => {
    const { run, env } = start(), watch = new LostWatch();
    run.vehicle.placeAt(env.track, env.startS + 600, 0);
    expect(hold(run, watch, 6, DOWN).map(([, what]) => what)).toEqual([undefined, 'wrong']);
  });
});

describe('잘 달리는 사람에게는 뜨지 않는다', () => {
  it.each([['도심', 'city', 'dry'], ['도심 눈길', 'city', 'snow'], ['알프스 빗길', 'alpine', 'wet'], ['협곡', 'canyon', 'dry']] as const)('키보드로 한 바퀴(%s): 출발부터 결승까지 한 번도', (_name, track, surface) => {
    const { run, env } = start(surface, track, 'mazda-rx7'), watch = new LostWatch(), input = emptyInput();
    const drive = keyboardDriver(env.track, run.vehicle, SURFACE_GRIP[surface]);
    for (let k = 0; k < 240 / SIM_STEP && !run.finished; k++) {
      drive(k, input);
      run.tick(input);
      if (k % 2) expect(watch.update(SIM_STEP * 2, run.vehicle, input, run.progress.wrongWay)).toBeUndefined();
    }
    expect(run.finished).toBe(true);
  });
});
