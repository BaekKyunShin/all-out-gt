import { describe, expect, it } from 'vitest';
import { CARS } from '../../data/cars';
import { trackById } from '../../data/tracks';
import { buildTrack, createTrackQuery } from '../track/track';
import { calibrate } from '../vehicle/calibrate';
import { Vehicle } from '../vehicle/vehicle';
import { roomGrid } from './roomGrid';
import { gridSlots } from './session';

const START = 100;
const LEN = 1000;
const lanes = (humans: number): number[] => roomGrid(humans, 0, START, LEN).humans.map((h) => h.lateral);
const behind = (slots: readonly { s: number }[]): number[] => slots.map((g) => START - g.s);

describe('사람의 출발 자리', () => {
  it('네 명까지 출발선 26m 뒤 한 줄에 3.2m 간격으로 나란히, 차례대로 가운데 둘부터', () => {
    expect(lanes(4)).toEqual([-1.6, 1.6, -4.8, 4.8]);
    expect(behind(roomGrid(4, 0, START, LEN).humans)).toEqual([26, 26, 26, 26]);
  });

  it('다섯째부터는 8m 뒤 둘째 줄의 같은 자리', () => {
    expect(lanes(8)).toEqual([...lanes(4), ...lanes(4)]);
    expect(behind(roomGrid(8, 0, START, LEN).humans)).toEqual([26, 26, 26, 26, 34, 34, 34, 34]);
  });

  it('맨 뒤에 한 명이 더 와도 서 있던 사람은 움직이지 않는다', () => {
    const full = roomGrid(8, 0, START, LEN).humans;
    for (let n = 0; n < 8; n++) expect(roomGrid(n, 0, START, LEN).humans, `${n}명`).toEqual(full.slice(0, n));
  });
});

describe('AI의 출발 자리', () => {
  it('마지막 사람 줄 8m 뒤부터 레이스의 엇갈린 줄 그대로', () => {
    for (const [humans, rows] of [[1, 1], [2, 1], [4, 1], [5, 2], [7, 2]] as const) {
      const { ai } = roomGrid(humans, 8 - humans, START, LEN);
      expect(ai, `사람 ${humans}`).toEqual(gridSlots(8 - humans, START - 20 - rows * 8, LEN));
      expect(START - ai[0]!.s, `사람 ${humans}`).toBe(26 + rows * 8);
    }
  });

  it('AI를 더해도 사람과 앞의 AI는 그대로다', () => {
    const full = roomGrid(2, 6, START, LEN);
    for (let n = 0; n < 6; n++) expect(roomGrid(2, n, START, LEN), `AI ${n}`).toEqual({ humans: full.humans, ai: full.ai.slice(0, n) });
  });
});

it('출발선이 트랙 처음 가까이면 뒤쪽 자리는 트랙 끝으로 감긴다', () => {
  const { humans, ai } = roomGrid(5, 1, 30, LEN);
  expect(humans.map((h) => h.s)).toEqual([4, 4, 4, 4, LEN - 4]);
  expect(ai.map((a) => a.s)).toEqual([LEN - 12]);
});

/** [사람, AI]: 사람만 1~8명과 섞인 방. */
const ROSTERS = [[1, 0], [2, 0], [3, 0], [4, 0], [5, 0], [6, 0], [8, 0], [2, 5], [7, 1], [1, 7]] as const;
/** 어느 자리에 어느 차가 설지 모르니 가장 긴 차의 길이와 가장 넓은 차의 폭으로 본다. */
const LONG = Math.max(...CARS.map((c) => c.dims.length));
const WIDE = Math.max(...CARS.map((c) => c.dims.width));

describe.each(['coast', 'canyon', 'alpine', 'city'])('실제 트랙에 세우기: %s', (id) => {
  const def = trackById(id)!;
  const track = buildTrack(def.layout);
  const params = calibrate(CARS[0]!);
  const place = (humans: number, ai: number) => {
    const grid = roomGrid(humans, ai, def.startS, track.length);
    return [...grid.humans, ...grid.ai].map(({ s, lateral }) => {
      const v = new Vehicle(params);
      v.placeAt(track, s, lateral);
      return v;
    });
  };
  /** 차의 네 모서리: 도로 가운데에서의 거리 · 출발선까지 남은 거리 · 그 자리의 도로 반폭. */
  const corners = (v: Vehicle) => [1, -1].flatMap((end) => [1, -1].map((side) => {
    const [ahead, left] = [(end * LONG) / 2, (side * WIDE) / 2];
    const [sin, cos] = [Math.sin(v.yaw), Math.cos(v.yaw)];
    const q = track.query(v.x + sin * ahead + cos * left, v.y, v.z + cos * ahead - sin * left, createTrackQuery());
    return { lateral: q.lateral, toLine: def.startS - q.s, halfWidth: q.halfWidth };
  }));

  it.each(ROSTERS)('사람 %i · AI %i: 차 전체가 도로 안이고 출발선을 넘지 않는다', (humans, ai) => {
    const cars = place(humans, ai);
    expect(cars).toHaveLength(humans + ai);
    for (const c of cars.flatMap(corners)) {
      // 가장자리 실선(도로 끝에서 0.65m까지)도 밟지 않는다
      expect(c.halfWidth - Math.abs(c.lateral)).toBeGreaterThan(1);
      expect(c.toLine).toBeGreaterThan(23);
    }
  });

  it.each(ROSTERS)('사람 %i · AI %i: 어떤 두 차도 옆으로 1m 또는 앞뒤로 3m 넘게 떨어져 있다', (humans, ai) => {
    const cars = place(humans, ai);
    cars.forEach((a, i) => cars.slice(i + 1).forEach((b, k) => {
      const side = Math.abs(a.q.lateral - b.q.lateral) - WIDE;
      const along = Math.abs(a.q.s - b.q.s) - LONG;
      expect(side > 1 || along > 3, `${i}번과 ${i + 1 + k}번: 옆 ${side.toFixed(2)}m · 앞뒤 ${along.toFixed(2)}m`).toBe(true);
    }));
  });

  it('맨 뒤 차(사람 1 · AI 7) 뒤까지 길이 곧고 폭이 그대로다', () => {
    const last = roomGrid(1, 7, def.startS, track.length).ai.at(-1)!;
    const at = (s: number) => Math.round(s / track.spacing);
    for (let i = at(last.s - LONG); i <= at(def.startS); i++) {
      // 반지름 3km보다 완만하다(가장 휜 알프스 약 4.7km — 60m를 가는 동안 옆으로 0.4m)
      expect(Math.abs(track.curvature[i]!), `출발선 ${at(def.startS) - i}m 뒤`).toBeLessThan(1 / 3000);
      expect(track.halfWidth[i], `출발선 ${at(def.startS) - i}m 뒤`).toBe(track.halfWidth[at(def.startS)]);
    }
  });
});
