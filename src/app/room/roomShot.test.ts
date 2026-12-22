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

  // 넷이 한 줄이면 옆모습이 보이게 조금 더 비켜선다: 한 대는 상자의 64%만 보이지만, 차는 상자보다 작아 실제로는 거의 다 보인다(사진으로 확인)
  it.each(WINDOWS.map((w) => [w] as const))('%j: 차마다 70퍼센트 이상 보인다(넷이 한 줄이면 60퍼센트)', (win) => {
    for (const [h, a] of PARTIES) for (const [first, time] of [[0, 0], [h + 3, 8.5], [h + 7, 25.5]] as const) {
      const cars = party(h, a, first), eye = solve(cars, win, time);
      const got = shares(cars.map((c) => seen(eye, c, win[0] / win[1], 0)));
      expect(Math.min(...got), `사람 ${h} · AI ${a}: ${got.map((v) => v.toFixed(2))}`).toBeGreaterThanOrEqual(h === 4 && a === 0 ? 0.6 : 0.7);
    }
  });

  it('혼자면 크게, 한 줄이면 차 높이에서, 뒤에 줄이 있으면 높은 데서 본다', () => {
    const width = (h: number, a: number): number => {
      const cars = party(h, a), eye = solve(cars, [1920, 1080]);
      const s = cars.map((c) => seen(eye, c, 16 / 9, 0));
      return s[0]!.x1 - s[0]!.x0;
    };
    expect(width(1, 0)).toBeGreaterThan(0.45);
    expect(width(2, 0)).toBeGreaterThan(0.2);
    expect(width(3, 0)).toBeGreaterThan(0.15);
    for (const [h, a] of ONE_ROW) expect(solve(party(h, a), [1920, 1080]).up, `${h}명`).toBeLessThan(1.4);
    expect(solve(party(5, 0), [1920, 1080]).up).toBeGreaterThan(4);
    expect(solve(party(2, 5), [1920, 1080]).up).toBeGreaterThan(2.5);
  });

  it('뒤에 줄이 있어도 멀리서 좁게 내려다보지 않는다(장난감처럼 보인다): 넓은 렌즈로 앞줄에 다가선다', () => {
    for (const [h, a] of PARTIES.filter(([h, a]) => h > 4 || a > 0)) {
      const cars = party(h, a), eye = solve(cars, [1920, 1080]), label = `사람 ${h} · AI ${a}`;
      const near = Math.min(...cars.map((c) => Math.hypot(eye.ahead - c.ahead, eye.left - c.left)));
      expect(eye.fov, label).toBeGreaterThan(50);
      if (a === 0) expect(near, label).toBeLessThan(15);
      expect(Math.atan2(eye.up, near) / DEG, `${label}: 앞줄을 내려다보는 각`).toBeLessThan(38);
      expect(eye.up, label).toBeLessThan(6.3);
    }
  });

  it('뒤에 줄이 있는지는 둘째 줄의 사람과 AI로 가른다', () => {
    expect([[1, 0], [4, 0], [1, 1], [5, 0]].map(([h, a]) => rowsBehind(party(h!, a!)))).toEqual([false, false, true, true]);
  });

  it('카메라는 두 트랙 모두 벽 안쪽에 선다', () => {
    for (const def of TRACKS.filter((t) => t.id !== 'proving')) {
      const track = buildTrack(def.layout), at = Math.round((def.startS - FRONT) / track.spacing);
      const wall = Math.min(...Array.from({ length: 50 }, (_, i) => track.wallRight[(at + i + track.count) % track.count]!));
      for (const win of WINDOWS) for (const [h, a] of PARTIES) for (const time of [0, 9]) {
        const eye = solve(party(h, a, h), win, time);
        expect(-eye.left, `${def.id} ${win} 사람 ${h} · AI ${a}`).toBeLessThan(wall - 1);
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
