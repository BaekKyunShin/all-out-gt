import { describe, expect, it, vi } from 'vitest';
import { STOCK_PAINT } from '../save/ghostStore';
import { SIM_STEP } from '../sim/step';
import { CHALLENGE_SHOW, FIRST_RUN_NOTE, challengeCountdown, challengeSetupOf, chimesRecord, ghostTimeMs, keepsChallengeInputs, overlapFade, safeFinishView, sameChallengeSetup } from './challengeMode';

const STEP_MS = SIM_STEP * 1000;

describe('기록 도전 한 판의 조건', () => {
  const base = { carId: 'mazda-rx7', paint: 0x2366c4, trackId: 'coast', timeOfDay: 'day', weather: 'clear', assists: 1 } as const;

  it('고른 값 그대로(기본 색이면 paint는 STOCK_PAINT — 기록에는 숫자만 남는다)', () => {
    expect(challengeSetupOf(base)).toEqual(base);
    expect(challengeSetupOf({ ...base, paint: undefined })).toEqual({ ...base, paint: STOCK_PAINT });
    expect(Number.isFinite(STOCK_PAINT)).toBe(true);
    // 진짜 색(0x000000~0xffffff)과 겹치지 않는다.
    expect(STOCK_PAINT < 0 || STOCK_PAINT > 0xffffff).toBe(true);
  });

  it('같은 조건인지(세션을 다시 쓸지): 칸 하나라도 다르면 다르다', () => {
    const a = challengeSetupOf(base);
    expect(sameChallengeSetup(a, { ...a })).toBe(true);
    for (const k of Object.keys(a) as (keyof typeof a)[]) {
      const b = { ...a, [k]: k === 'assists' ? 2 : k === 'paint' ? 1 : 'other' };
      expect(sameChallengeSetup(a, b), k).toBe(false);
    }
  });
});

describe('기록 도전 신호등', () => {
  it('처음 판은 4초, 다시 시작은 2초(무작위 대기는 세션이 따로 더한다)', () => {
    expect(challengeCountdown(false)).toBe(4);
    expect(challengeCountdown(true)).toBe(2);
  });

  it('연출: 시네마틱·결승 연출 없음', () => {
    expect(CHALLENGE_SHOW).toEqual({ intro: false, finish: false });
  });

  it('첫 판 타워 메모는 설계 2-3 문구', () => {
    expect(FIRST_RUN_NOTE).toBe('첫 기록');
  });
});

describe('반투명한 차를 놓을 시각', () => {
  // 화면의 내 차는 마지막 두 틱 사이(prev → 지금)를 alpha로 보간해 그린다: (ticks − 1 + alpha) 틱 시각.
  // 움직임 기록 motion[k]는 4k틱이 끝난 자세라, 같은 시각을 읽어야 같은 주행이 정확히 겹친다.
  it('보간된 내 차와 같은 시각: (ticks − 1 + alpha) × 틱', () => {
    expect(ghostTimeMs(120, 0)).toBeCloseTo(119 * STEP_MS, 9);
    expect(ghostTimeMs(120, 0.5)).toBeCloseTo(119.5 * STEP_MS, 9);
    expect(ghostTimeMs(1, 1)).toBeCloseTo(STEP_MS, 9);
  });

  it('출발 전(0틱)·첫 틱 앞은 0초 자세', () => {
    expect(ghostTimeMs(0, 0)).toBe(0);
    expect(ghostTimeMs(0, 0.7)).toBe(0);
    expect(ghostTimeMs(1, 0)).toBe(0);
  });
});

describe('내 차와 겹치면 흐려진다(내 차 기준 앞뒤·옆 겹침)', () => {
  // 출발 그리드에서는 반투명한 차가 내 차와 똑같은 자리에 서고, 같은 줄을 달리면 겹친다: 그대로 그리면 흰 껍데기가 내 차를 덮고 면이 지글거린다.
  // 그러나 나란히 달리는 순간(겹치지 않음)은 대결이 가장 팽팽한 때라 다 보여야 한다 — 중심 거리가 아니라 내 차 기준 겹침으로 잰다.
  const REACH_ALONG = 4.5; // 두 차가 앞뒤로 맞닿는 중심 거리(두 차 길이의 평균)
  const REACH_LAT = 1.9; // 옆으로 맞닿는 중심 거리(두 차 너비의 평균)
  /** 내 차 진행 방향 yaw에서 앞으로 along, 옆으로 lat만큼 떨어진 반투명한 차의 월드 차이(dx, dz). 앞 = (sin, cos), 옆 = (cos, −sin). */
  const at = (yaw: number, along: number, lat: number): [number, number] => [along * Math.sin(yaw) + lat * Math.cos(yaw), along * Math.cos(yaw) - lat * Math.sin(yaw)];
  const fade = (yaw: number, along: number, lat: number): number => overlapFade(...at(yaw, along, lat), yaw, REACH_ALONG, REACH_LAT);

  it('같은 줄에서 겹치면 0(출발 그리드는 정확히 같은 자리)', () => {
    expect(fade(0, 0, 0)).toBe(0);
    expect(fade(0, 0.8, 0.2)).toBe(0);
    expect(fade(0, -1.2, -0.3)).toBe(0);
  });

  it('옆으로 맞닿게 나란히 달리면 1(겹치지 않으면 다 보인다)', () => {
    expect(fade(0, 0, REACH_LAT)).toBe(1);
    expect(fade(0, 0, -REACH_LAT)).toBe(1);
    // 예전(중심 거리) 방식이 0.07·0.26으로 지웠던 나란히 2.0m·2.5m
    expect(fade(0, 0, 2.0)).toBe(1);
    expect(fade(0, 0.5, 2.5)).toBe(1);
  });

  it('앞뒤로 1m 띄워 줄지어 달리면 거의 다 보인다', () => {
    expect(fade(0, REACH_ALONG + 1, 0)).toBeGreaterThanOrEqual(0.9);
    expect(fade(0, -(REACH_ALONG + 1), 0.3)).toBeGreaterThanOrEqual(0.9);
  });

  it('겹치는 정도가 줄수록 고르게 나타난다', () => {
    let prev = 0;
    for (let lat = 0; lat <= REACH_LAT; lat += 0.1) {
      const f = fade(0, 0, lat);
      expect(f).toBeGreaterThanOrEqual(prev);
      prev = f;
    }
    expect(fade(0, 0, REACH_LAT * 0.75)).toBeGreaterThan(0);
    expect(fade(0, 0, REACH_LAT * 0.75)).toBeLessThan(1);
  });

  it('내 차가 돌아 있으면 그 방향 기준: 같은 월드 차이도 옆이면 보이고 앞이면 숨는다', () => {
    for (const yaw of [0.7, Math.PI / 2, -2.4]) {
      expect(fade(yaw, 0, REACH_LAT), `옆 ${yaw}`).toBe(1);
      expect(fade(yaw, 0.6, 0.1), `겹침 ${yaw}`).toBe(0);
      expect(fade(yaw, REACH_ALONG + 1, 0), `앞 ${yaw}`).toBeGreaterThanOrEqual(0.9);
    }
    // 북쪽(+z)으로 2m: 북쪽을 보는 차에게는 앞 겹침(숨음), 동쪽(+x)을 보는 차에게는 옆(보임).
    expect(overlapFade(0, 2, 0, REACH_ALONG, REACH_LAT)).toBe(0);
    expect(overlapFade(0, 2, Math.PI / 2, REACH_ALONG, REACH_LAT)).toBe(1);
  });

  it('값을 모르면(NaN) 숨긴다', () => {
    expect(overlapFade(Number.NaN, 0, 0, REACH_ALONG, REACH_LAT)).toBe(0);
  });
});

describe('신기록 효과음을 낼 결과', () => {
  it('내 신기록(best) · 상대를 이김(rivalWin) · 상대에게 졌어도 내 신기록(mine best) — 첫 기록·못 깸·같음·모름은 아니다', () => {
    expect(chimesRecord({ kind: 'best' })).toBe(true);
    expect(chimesRecord({ kind: 'rivalWin' })).toBe(true);
    expect(chimesRecord({ kind: 'rivalWin', mine: 'first' })).toBe(true);
    for (const kind of ['rivalLose', 'rivalClose', 'rivalTie'] as const) expect(chimesRecord({ kind, mine: 'best' }), kind).toBe(true);
    for (const kind of ['first', 'carBest', 'close', 'slower', 'tie', 'unknown', 'unsaved', 'rivalLose', 'rivalClose', 'rivalTie'] as const) {
      expect(chimesRecord({ kind }), kind).toBe(false);
    }
    expect(chimesRecord({ kind: 'rivalLose', mine: 'first' })).toBe(false);
    expect(chimesRecord({ kind: 'rivalTie', mine: 'unknown' })).toBe(false);
  });
});

describe('결승 결과 내기가 실패해도 결과 화면으로', () => {
  // 결승 뒤에는 일시정지도 안 되므로(racing 거짓) 결과 판이 안 뜨면 플레이어가 갇힌다.
  it('잘 내면 그 결과 그대로', () => {
    const view = { kind: 'first' as const, title: '첫 기록', rows: [{ k: '이번', v: '1:32.410' }] };
    expect(safeFinishView(() => ({ view }), 92410)).toBe(view);
  });

  it('예외가 나면 console.error로 남기고 이번 시각 + 저장하지 못했다는 안내(저장 못 한 판과 같은 말·같은 종류)를 돌려준다', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const view = safeFinishView(() => {
        throw new Error('부서진 기록');
      }, 92410.7);
      expect(view).toEqual({ kind: 'unsaved', rows: [{ k: '이번', v: '1:32.410' }], note: '기록을 저장하지 못했습니다' });
      expect(error).toHaveBeenCalledTimes(1);
    } finally {
      error.mockRestore();
    }
  });
});

describe('조작 기록을 남기는 판', () => {
  it('사람이 몬 판은 늘 남긴다(빌드·스위치와 상관없이)', () => {
    for (const dev of [true, false]) for (const keepInputs of [true, false]) expect(keepsChallengeInputs({ autopilot: false, keepInputs }, dev)).toBe(true);
  });

  it('자동 주행 판은 남기지 않는다(매 틱 조작이 바뀌어 너무 크다)', () => {
    expect(keepsChallengeInputs({ autopilot: true, keepInputs: false }, true)).toBe(false);
    expect(keepsChallengeInputs({ autopilot: true, keepInputs: false }, false)).toBe(false);
  });

  it('시험 스위치(keepinputs=1)는 개발·시험 빌드에서만 자동 주행 판도 남기게 한다 — 배포 빌드는 무시', () => {
    expect(keepsChallengeInputs({ autopilot: true, keepInputs: true }, true)).toBe(true);
    expect(keepsChallengeInputs({ autopilot: true, keepInputs: true }, false)).toBe(false);
  });
});
