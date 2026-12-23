import { describe, expect, it } from 'vitest';
import { DEG } from '../../core/math';
import { CARS } from '../../data/cars';
import { TRACKS } from '../../data/tracks';
import { roomGrid } from '../../sim/race/roomGrid';
import { buildTrack } from '../../sim/track/track';
import { stageCar } from '../menuStage';
import { listEdge, newEye, partyFar, projectFrom, rowsBehind, solveParty, type Eye, type PartyCar } from './roomShot';

const FRONT = 26;
/** 사람 h · AI a의 출발 자리에 선 차들(차는 열두 종을 돌려 가며). 원점은 앞줄의 도로 가운데. */
function party(h: number, a: number, first = 0): PartyCar[] {
  const g = roomGrid(h, a, 1000, 4000);
  return [...g.humans, ...g.ai].map(({ s, lateral }, i) => ({ ...stageCar(CARS[(first + i * 5) % CARS.length]!), ahead: s - (1000 - FRONT), left: lateral, ai: i >= h }));
}
const PARTIES = Array.from({ length: 8 }, (_, i) => i + 1).flatMap((h) => Array.from({ length: 9 - h }, (_, a) => [h, a] as const));
const WINDOWS = [[1920, 1080], [1280, 720], [1024, 768], [1366, 650], [2560, 1080]] as const;
const ONE_ROW = PARTIES.filter(([h, a]) => h <= 4 && a === 0);

interface Seen { x0: number; x1: number; y0: number; y1: number; depth: number; hull: [number, number][] }
function seen(eye: Eye, car: PartyCar, aspect: number, pad: number): Seen {
  const pts: [number, number][] = [];
  let depth = Infinity;
  for (const a of [-1, 1]) for (const l of [-1, 1]) for (const u of [0, car.height]) {
    const p = projectFrom(eye, aspect, car.ahead + car.centerAhead + a * (car.length / 2 + pad), car.left + l * (car.width / 2 + pad), u);
    pts.push([p.x, p.y]);
    depth = Math.min(depth, p.depth);
  }
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  return { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys), depth, hull: hullOf(pts) };
}
function hullOf(points: [number, number][]): [number, number][] {
  const sorted = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const half = (list: [number, number][]): [number, number][] => {
    const out: [number, number][] = [];
    for (const c of list) {
      while (out.length > 1) {
        const [o, a] = [out.at(-2)!, out.at(-1)!];
        if ((a[0] - o[0]) * (c[1] - o[1]) - (a[1] - o[1]) * (c[0] - o[0]) > 0) break;
        out.pop();
      }
      out.push(c);
    }
    return out.slice(0, -1);
  };
  return [...half(sorted), ...half(sorted.reverse())];
}
const inHull = (h: [number, number][], x: number, y: number): boolean =>
  h.every((a, i) => {
    const b = h[(i + 1) % h.length]!;
    return (b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0]) >= 0;
  });
/** 차마다 화면에 보이는 몫: 상자의 윤곽에서 더 가까운 차의 윤곽에 가린 곳과 화면 밖을 뺀다. */
function shares(all: Seen[]): number[] {
  const N = 24;
  return all.map((me) => {
    const near = all.filter((o) => o !== me && o.depth < me.depth);
    let area = 0, open = 0;
    for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
      const x = me.x0 + ((me.x1 - me.x0) * (i + 0.5)) / N, y = me.y0 + ((me.y1 - me.y0) * (j + 0.5)) / N;
      if (!inHull(me.hull, x, y)) continue;
      area++;
      if (x > 0 && x < 1 && y > 0 && y < 1 && !near.some((o) => inHull(o.hull, x, y))) open++;
    }
    return open / area;
  });
}
const solve = (cars: PartyCar[], [w, h]: readonly [number, number], time = 0): Eye => solveParty(cars, w, h, time, newEye());

describe('대기실의 구도', () => {
  it('목록은 화면 폭 37% 안에서 끝나고(1920), 좁은 창일수록 넓게 덮는다', () => {
    expect(listEdge(1920, 1080)).toBeCloseTo(0.3625, 3);
    expect(listEdge(1280, 720)).toBeCloseTo((72 + 450) / 1280, 3);
    expect(listEdge(1024, 768)).toBeCloseTo((72 + 440) / 1024, 2);
  });

  it.each(WINDOWS.map((w) => [w] as const))('%j: 몇 명이든 차는 목록 뒤로 들어가지 않고, 오른쪽 끝을 3퍼센트 비우고, 위아래로도 잘리지 않는다', (win) => {
    const from = win[0] / win[1] < 1.4 ? 0.52 : 0.44;
    for (const [h, a] of PARTIES) for (const time of [0, 9, 17]) {
      const cars = party(h, a, h), eye = solve(cars, win, time);
      const all = cars.map((c) => seen(eye, c, win[0] / win[1], 0));
      const label = `사람 ${h} · AI ${a} · ${time}초`;
      expect(Math.min(...all.map((s) => s.x0)), label).toBeGreaterThan(from);
      expect(Math.min(...all.map((s) => s.x0)), label).toBeGreaterThan(listEdge(win[0], win[1]));
      expect(Math.max(...all.map((s) => s.x1)), label).toBeLessThan(0.97);
      expect(Math.min(...all.map((s) => s.y0)), label).toBeGreaterThan(0.25);
      expect(Math.max(...all.map((s) => s.y1)), label).toBeLessThan(0.86);
    }
  });

  /**
   * 차마다 상자의 이만큼은 보여야 한다. 사용자가 낮은 카메라를 골랐다(2026-12-23): 뒷줄은 앞차에 많이 가려도 어떤 차인지만 알아보면 된다.
   * 뒷줄의 값은 확정한 사진의 구도에서 잰 것이다 — 다섯 0.15 · 여섯 0.21 · 여덟 0.26. 차는 상자보다 작아 실제로는 이보다 많이 보인다.
   */
  const least = (h: number, a: number): number => (h === 5 && a === 0 ? 0.14 : h > 4 || a > 0 ? 0.2 : h === 4 ? 0.6 : 0.7);

  it.each(WINDOWS.map((w) => [w] as const))('%j: 어떤 차가 서도 뒷줄 차까지 알아볼 만큼 보인다', (win) => {
    for (const [h, a] of PARTIES) for (const [first, time] of [[0, 0], [h + 3, 8.5], [h + 7, 25.5]] as const) {
      const cars = party(h, a, first), eye = solve(cars, win, time);
      const got = shares(cars.map((c) => seen(eye, c, win[0] / win[1], 0)));
      expect(Math.min(...got), `사람 ${h} · AI ${a}: ${got.map((v) => v.toFixed(2))}`).toBeGreaterThanOrEqual(least(h, a));
    }
  });

  it('혼자면 크게 본다', () => {
    const width = (h: number, a: number): number => {
      const cars = party(h, a), eye = solve(cars, [1920, 1080]);
      const s = cars.map((c) => seen(eye, c, 16 / 9, 0));
      return s[0]!.x1 - s[0]!.x0;
    };
    expect(width(1, 0)).toBeGreaterThan(0.45);
    expect(width(2, 0)).toBeGreaterThan(0.2);
    expect(width(3, 0)).toBeGreaterThan(0.15);
  });

  it('사용자가 사진으로 고른 구도 그대로다: 비켜선 각 · 높이 · 렌즈(4:3의 세로 화각)', () => {
    const shot = (h: number, a = 0): number[] => {
      const cars = party(h, a), eye = solve(cars, [1920, 1080]), mid = (of: (c: PartyCar) => number): number => (Math.min(...cars.map(of)) + Math.max(...cars.map(of))) / 2;
      const azimuth = -Math.atan2(eye.left - mid((c) => c.left), eye.ahead - mid((c) => c.ahead)) / DEG;
      const lens = (2 * Math.atan((Math.tan((eye.fov * DEG) / 2) * (16 / 9)) / (4 / 3))) / DEG;
      return [azimuth, eye.up, lens].map((v) => Number(v.toFixed(2)));
    };
    expect([1, 2, 3, 4, 5, 6, 7, 8].map((h) => shot(h))).toEqual([
      [36, 1.25, 36], [25, 1.25, 42], [22, 1.25, 42],
      [20, 1.25, 47.73], // 출발 갠트리에 닿아 42에서 넓힌 값
      [16, 1.9, 50], [16, 2.6, 50], [20, 3.6, 50], [20, 3.6, 50],
    ]);
    const withAi: [humans: number, ai: number, shot: number[]][] = [
      [1, 1, [23, 1.25, 50]], [1, 3, [17, 1.9, 50]], [1, 7, [12, 1.9, 50]],
      [2, 1, [23, 1.25, 50]], [2, 2, [20, 2.2, 50]], [2, 6, [12, 2.2, 50]],
      [3, 1, [12, 2.4, 50]], [3, 5, [12, 3, 50]], [4, 1, [12, 2.4, 50]], [4, 4, [12, 2.85, 50]],
      [5, 1, [12, 2.7, 50]], [5, 3, [12, 2.7, 50]], [6, 1, [12, 2.7, 50]], [6, 2, [12, 2.7, 50]], [7, 1, [20, 3.6, 50]],
    ];
    for (const [h, a, want] of withAi) expect(shot(h, a), `사람 ${h} · AI ${a}`).toEqual(want);
  });

  it('카메라는 되도록 낮게: 넷까지 차 높이, 다섯부터 사용자가 고른 높이(1.9 · 2.6 · 3.6m)', () => {
    const up = (h: number, a = 0): number => solve(party(h, a), [1920, 1080]).up;
    for (const [h] of ONE_ROW) expect(up(h), `${h}명`).toBeLessThan(1.4);
    expect([5, 6, 7, 8].map((h) => up(h))).toEqual([1.9, 2.6, 3.6, 3.6]);
    expect([up(1, 1), up(2, 1)], 'AI 한 대는 가려지지 않는다').toEqual([up(1), up(2)]);
    for (const [h, a] of PARTIES) expect(up(h, a), `사람 ${h} · AI ${a}`).toBeLessThanOrEqual(h > 6 ? 3.6 : 3);
    for (const [h, a] of PARTIES.filter(([h, a]) => h + a < 8)) expect(up(h, a + 1), `사람 ${h}에 AI가 ${a + 1}대째`).toBeGreaterThanOrEqual(up(h, a));
  });

  it('뒤에 줄이 있어도 내려다보지 않는다(장난감처럼 보인다): 렌즈가 좁은 만큼 시선도 눕는다', () => {
    for (const [h, a] of PARTIES.filter(([h, a]) => h > 4 || a > 0)) {
      const cars = party(h, a), eye = solve(cars, [1920, 1080]), label = `사람 ${h} · AI ${a}`;
      const near = Math.min(...cars.map((c) => Math.hypot(eye.ahead - c.ahead, eye.left - c.left)));
      expect(eye.fov, label).toBeGreaterThan(38);
      expect(near, label).toBeLessThan(22);
      expect(Math.atan2(eye.up, near) / DEG, `${label}: 앞줄을 내려다보는 각`).toBeLessThan(12);
    }
  });

  it('뒤에 줄이 있는지는 둘째 줄의 사람과 AI로 가른다', () => {
    expect([[1, 0], [4, 0], [1, 1], [5, 0]].map(([h, a]) => rowsBehind(party(h!, a!)))).toEqual([false, false, true, true]);
  });

  it('카메라는 어느 트랙에서나 벽에서 떨어져 선다(3m 안으로 붙으면 관중석 그물이 화면을 덮는다, 낮은 가드레일은 1m)', () => {
    for (const def of TRACKS.filter((t) => t.id !== 'proving')) {
      const track = buildTrack(def.layout), at = Math.round((def.startS - FRONT) / track.spacing);
      const wall = Math.min(...Array.from({ length: 50 }, (_, i) => track.wallRight[(at + i + track.count) % track.count]!));
      for (const win of WINDOWS) for (const [h, a] of PARTIES) for (const time of [0, 9]) {
        const eye = solve(party(h, a, h), win, time);
        expect(-eye.left, `${def.id} ${win} 사람 ${h} · AI ${a}`).toBeLessThan(wall - (def.theme === 'alpine' ? 1 : 3));
        expect(eye.ahead, '출발 갠트리는 카메라 뒤에 있다').toBeLessThan(FRONT - 1);
      }
    }
  });

  it('초점은 사람 차의 끝까지 또렷하다', () => {
    const cars = party(5, 2), eye = solve(cars, [1920, 1080]);
    const far = Math.max(...cars.filter((c) => !c.ai).map((c) => projectFrom(eye, 16 / 9, c.ahead - c.length / 2, c.left, 0).depth));
    expect(partyFar(eye, cars)).toBeGreaterThan(far);
    expect(partyFar(eye, cars)).toBeLessThan(far + 3);
  });

  it('숨 쉬듯 천천히만 움직인다(1초에 25cm 안쪽)', () => {
    for (const [h, a] of [[1, 0], [3, 0], [2, 5]] as const)
      for (let t = 0; t < 40; t += 5) {
        const p = { ...solve(party(h, a), [1920, 1080], t) }, q = solve(party(h, a), [1920, 1080], t + 1);
        expect(Math.hypot(p.ahead - q.ahead, p.left - q.left, p.up - q.up)).toBeLessThan(0.25);
      }
  });
});
