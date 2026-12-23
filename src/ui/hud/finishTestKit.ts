import type { RoomFinisher, RoomFinishState } from './types';

/** 결승 · 결과 시험의 판(시험 전용). 사람은 주지 않은 값이면 결승선 1km 앞을 달리고 있고, 방금까지 소식이 있었다. 내가 맨 앞이다. */
const NAMES = ['나', '새벽질주', '민수_02', '달리는거북이'];

export function finishRace(over: readonly Partial<RoomFinisher>[], s: Partial<RoomFinishState> = {}): RoomFinishState {
  const nowMs = s.nowMs ?? 151_000;
  const racers = over.map((o, i): RoomFinisher => ({
    id: i, name: NAMES[i]!, car: '911 GT3 RS', color: '#2366c4', ms: null, bestLapMs: 75_000 + i, laps: 1, leftM: 1000, heardMs: nowMs, state: undefined, ...o,
  }));
  return { racers, me: 0, laps: 2, nowMs, deadlineMs: null, course: '크레센트 베이 서킷 · 2랩 · 낮 · 맑음', ...s };
}

/** 그 기록으로 들어온 사람. */
export const inAt = (ms: number): Partial<RoomFinisher> => ({ ms, laps: 2, leftM: 0 });
