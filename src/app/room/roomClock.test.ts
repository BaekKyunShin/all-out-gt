import { describe, expect, it } from 'vitest';
import { clockStep } from './roomClock';

const GO = 1_800_000_000_000;
/** 출발 신호부터 ticks번째 틱이 막 끝난 서버 시각(0.001ms = 큰 수에 더하며 잘리는 몫). */
const at = (ticks: number): number => GO + (ticks * 1000) / 120 + 0.001;
/** 프레임마다 시각을 읽어 달린다. 돈 틱과, 화면이 그린 순간(틱 — 마지막 두 틱 사이를 alpha로 잇는다)의 줄. */
function drive(times: readonly number[]) {
  let done = 0;
  const drawn = times.map((now) => {
    const { steps, alpha } = clockStep(now, GO, done);
    done += steps;
    return done - 1 + alpha;
  });
  return { done, drawn };
}
const frames = (fps: number, seconds: number): number[] => Array.from({ length: fps * seconds }, (_, k) => GO + ((k + 1) * 1000) / fps);

describe('서버 시각에 묶은 틱', () => {
  it.each([20, 60, 144])('%ifps로 60초를 달리면 7,200틱이다', (fps) => {
    expect(drive(frames(fps, 60)).done).toBe(7200);
  });

  it('프레임이 들쭉날쭉해도 돈 틱은 시각만 따른다', () => {
    const jumpy = frames(144, 60).filter((_, k) => k % 7 < 3 || k % 50 === 0);
    expect(drive([...jumpy, GO + 60_000]).done).toBe(7200);
  });

  it('남은 몫은 두 틱 사이의 어디를 그릴지 알려 준다', () => {
    const { steps, alpha } = clockStep(at(12.25), GO, 10);
    expect(steps).toBe(2);
    expect(alpha).toBeCloseTo(0.25, 2);
  });

  it('출발 전과 서버 시각을 아직 모를 때는 돌지 않는다', () => {
    for (const now of [-Infinity, GO - 7000, GO - 1, GO]) {
      expect(clockStep(now, GO, 0), `${now - GO}ms`).toEqual({ steps: 0, alpha: 0, idle: false, lost: false });
    }
    expect(clockStep(at(1), GO, 0).steps).toBe(1);
  });
});

describe('밀린 틱', () => {
  it('0.25초까지는 누르던 조작 그대로, 넘으면 조작 없이 따라잡는다', () => {
    expect(clockStep(at(1030), GO, 1000)).toMatchObject({ steps: 30, idle: false, lost: false });
    expect(clockStep(at(1031), GO, 1000)).toMatchObject({ steps: 31, idle: true, lost: false });
  });

  it('30초까지는 한 번에 따라잡고, 넘으면 돌지 않고 그 판을 그친다', () => {
    expect(clockStep(at(4600), GO, 1000)).toMatchObject({ steps: 3600, idle: true, lost: false });
    expect(clockStep(at(4601), GO, 1000)).toMatchObject({ steps: 0, idle: true, lost: true });
  });
});

describe('서버 시각이 뒤로 가도', () => {
  it('돈 틱은 그대로이고, 그 시각이 다시 올 때까지 기다린다', () => {
    const now = at(500.2);
    expect(drive([at(250), now, now - 5, now - 2, now]).done).toBe(500);
    expect(clockStep(now - 5, GO, 500)).toMatchObject({ steps: 0, idle: false, lost: false });
  });

  it('차가 앞으로 튀었다 돌아오지 않는다', () => {
    const times = [498, 499.1, 500.2, 499.6, 499.9, 500.3, 501.1].map(at);
    const { drawn } = drive(times);
    // 물러난 두 프레임은 그릴 수 있는 가장 옛 순간(499틱이 끝난 때)에 머문다
    [497, 498.1, 499.2, 499, 499, 499.3, 500.1].forEach((t, k) => expect(drawn[k], `${k}번째 프레임`).toBeCloseTo(t, 2));
  });
});
