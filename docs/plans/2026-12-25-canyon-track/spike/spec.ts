import type { Spec } from './core';
type V = [number, number, number, number?];
const w = (v: V[]) => v.map(([X, Y, r, ro]) => ({ x: X - 1750, z: Y - 2200, r, ...(ro ? { runoffLeft: ro, runoffRight: ro } : {}) }));
const canyon: V[] = [[1640, 2895, 75, 8], [1585, 2735, 110], [1612, 2590, 300], [1548, 2400, 300], [1512, 2230, 330], [1500, 2060, 300], [1552, 1880, 300], [1548, 1690, 260]];
const gorge: V[] = [[1650, 2885, 62, 8], [1588, 2745, 90], [1625, 2600, 150], [1532, 2435, 150], [1545, 2275, 150], [1472, 2115, 150], [1552, 1955, 150], [1492, 1790, 150], [1538, 1650, 120]];
const turn: V[] = [[1562, 1592, 46, 8], [1652, 1612, 46, 8]];
export const SPECS: Record<string, Spec> = {
  F: { name: 'F', width: 14, runoff: 6, startS: 330, maxGrade: 0.075, v: w([[2290, 2712, 60, 8], ...gorge, ...turn, [1735, 1800, 180], [1880, 1925, 150], [2060, 1890, 140], [2215, 2030, 150], [2445, 2060, 80, 8], [2468, 2330, 80, 8], [2300, 2420, 120], [2262, 2560, 120]]) },
};
import { filletLoop } from '<작업 폴더>/game/src/sim/track/fillet';
/** 겹치는 코너의 반지름을 줄여 가며 맞춘다. */
export function fit(s: Spec): Spec { for (let k = 0; k < 400; k++) { try { filletLoop(s.v, { straightStep: 25, arcStep: 8 }); return s; } catch (e) { const m = /꼭짓점 (\d+)와 (\d+)/.exec(String(e)); if (!m) throw e; for (const i of [+m[1]!, +m[2]!]) s.v[i]!.r *= 0.95; } } throw new Error('못 맞춤'); }
