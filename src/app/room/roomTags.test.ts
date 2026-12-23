import { describe, expect, it } from 'vitest';
import { CARS } from '../../data/cars';
import { roomGrid } from '../../sim/race/roomGrid';
import { layoutTags, tagged, type TagSlot } from '../../ui/online/carTagLayout';
import { stageCar } from '../menuStage';
import { BOX_FRONT, BOX_WIDTH } from './roomSpots';
import { listEdge, newEye, projectFrom, rowsBehind, solveParty, type PartyCar } from './roomShot';

/** 실제 구도에 이름표를 얹어 본다(사람 넷까지 — 그때 모두에게 단다). */
const WINDOWS = [[1920, 1080], [1280, 720], [1024, 768], [2560, 1080]] as const;
const PARTIES = [1, 2, 3, 4].flatMap((h) => Array.from({ length: 9 - h }, (_, a) => [h, a] as const));
const hits = (a: TagSlot, b: TagSlot): boolean => a.left < b.left + b.w && b.left < a.left + a.w && a.top < b.top + b.h && b.top < a.top + a.h;

function tagsOf(h: number, a: number, [width, height]: readonly [number, number], first: number) {
  const g = roomGrid(h, a, 1000, 4000), unit = Math.min(2, Math.max(0.75, Math.min(0.000521 * width, 0.000926 * height)));
  const cars = [...g.humans, ...g.ai].map(({ s, lateral }, i): PartyCar => ({ ...stageCar(CARS[(first + i * 5) % CARS.length]!), ahead: s - 974, left: lateral, ai: i >= h }));
  const eye = solveParty(cars, width, height, 0, newEye());
  const slots = cars.map((c): TagSlot & { ai: boolean } => {
    const box = [0, 1, 2, 3, 4, 5, 6, 7].map((k) => ({ ...projectFrom(eye, width / height, c.ahead + c.centerAhead + ((k & 1 ? 1 : -1) * c.length) / 2, c.left + ((k & 2 ? 1 : -1) * c.width) / 2, k & 4 ? c.height : 0) }));
    const xs = box.map((p) => p.x), ys = box.map((p) => p.y);
    const line = [-1, 1].map((side) => projectFrom(eye, width / height, c.ahead + BOX_FRONT, c.left + (side * BOX_WIDTH) / 2, 0).y);
    const { under } = tagged({ human: !c.ai, mine: false, ahead: c.ahead, shown: true, arrived: true, changedAt: 0 }, { humans: h, rows: rowsBehind(cars), now: 0 });
    return {
      ai: c.ai, x: ((Math.min(...xs) + Math.max(...xs)) / 2) * width, half: ((Math.max(...xs) - Math.min(...xs)) / 2) * width, roof: Math.min(...ys) * height, floor: Math.max(...line) * height,
      depth: projectFrom(eye, width / height, c.ahead, c.left, 0).depth, under, w: (c.ai ? 126 : 112) * unit, h: (c.ai ? 19 : 22) * unit, left: 0, top: 0, on: false,
    };
  });
  layoutTags(slots, { left: listEdge(width, height) * width, right: width, unit });
  return { slots, unit };
}

describe('실제 구도의 이름표', () => {
  it.each(WINDOWS.map((w) => [w] as const))('%j: 사람과 AI가 몇이든 모두 달리고 서로 겹치지 않으며 제 차에서 멀어지지 않는다', (win) => {
    for (const [h, a] of PARTIES) for (const first of [0, 3, 7]) {
      const { slots, unit } = tagsOf(h, a, win, first), label = `사람 ${h} · AI ${a}`;
      expect(slots.every((s) => s.on), label).toBe(true);
      for (const [i, s] of slots.entries()) {
        for (const o of slots.slice(i + 1)) expect(hits(s, o), label).toBe(false);
        expect(s.left, label).toBeLessThanOrEqual(s.x);
        expect(s.left + s.w, label).toBeGreaterThanOrEqual(s.x);
        if (!s.under) expect(s.roof - (s.top + s.h), `${label}: 지붕에서 떨어진 만큼`).toBeLessThan((win[0] === 1024 ? 76 : 54) * unit);
      }
    }
  });

  it('AI의 이름이 바로 뒤의 두 줄에 선 차를 덮는 넓이는 이름의 3분의 1이 안 된다(1920, 더 먼 차는 작고 흐리다)', () => {
    for (const [h, a] of PARTIES) for (const first of [0, 3, 7]) {
      const { slots } = tagsOf(h, a, [1920, 1080], first);
      for (const s of slots.filter((o) => o.ai)) for (const o of slots.filter((c) => c.depth > s.depth + 4 && c.depth < s.depth + 20)) {
        const wide = Math.min(s.left + s.w, o.x + o.half) - Math.max(s.left, o.x - o.half), tall = Math.min(s.top + s.h, o.floor) - Math.max(s.top, o.roof);
        if (wide > 0 && tall > 0) expect((wide * tall) / (s.w * s.h), `사람 ${h} · AI ${a} · ${s.depth.toFixed()}m → ${o.depth.toFixed()}m`).toBeLessThan(0.34);
      }
    }
  });

  it('AI가 있으면 앞줄 사람의 이름은 AI의 이름과 위아래로 갈린다', () => {
    for (const [h, a] of PARTIES.filter(([, a]) => a > 0)) {
      const { slots } = tagsOf(h, a, [1920, 1080], 0);
      for (const me of slots.filter((s) => !s.ai)) expect(me.top, `사람 ${h} · AI ${a}`).toBeGreaterThan(me.floor);
    }
  });
});
