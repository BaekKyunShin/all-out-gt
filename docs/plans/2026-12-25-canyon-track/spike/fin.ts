import { filletLoop } from '<작업 폴더>/game/src/sim/track/fillet';
import { buildTrack } from '<작업 폴더>/game/src/sim/track/track';
import { buildRacingLine } from '<작업 폴더>/game/src/sim/ai/racingLine';
import { testLap } from '<작업 폴더>/game/src/sim/ai/testDriver';
import { CARS } from '<작업 폴더>/game/src/data/cars';
import { aiLap } from './core'; import { SPECS, fit } from './spec'; import { readFileSync, writeFileSync } from 'node:fs';
const D = import.meta.dirname + '/';
export async function run(a: string[]) { const spec = fit(SPECS['F']!), f = filletLoop(spec.v, { straightStep: 10, arcStep: 8 }); const lay = (y?: number[]) => { const p = f.points.map((q) => ({ ...q, y: 0 })); if (y) { const t0 = buildTrack({ points: p, defaultWidth: 14, defaultRunoff: 6, defaultRunoffSurface: 'dirt' }); p.forEach((q) => { let b = 0, bd = 1e9; for (let i = 0; i < t0.count; i++) { const d = (t0.px[i]! - q.x) ** 2 + (t0.pz[i]! - q.z) ** 2; if (d < bd) { bd = d; b = i; } } q.y = +y[b]!.toFixed(2); }); } return { points: p.map((q) => ({ ...q, x: +q.x.toFixed(2), z: +q.z.toFixed(2) })), defaultWidth: 14, defaultRunoff: 6, defaultRunoffSurface: 'dirt' as const }; };
  const y = a[0] === 'lap' ? (JSON.parse(readFileSync(D + 'poF.json', 'utf8')) as { y: number[] }).y : undefined; const L = lay(y), t = buildTrack(L), line = buildRacingLine(t, { margin: 1.5, lateralAccel: 10, brakeAccel: 9, topSpeed: 90 });
  writeFileSync(D + 'piF.json', JSON.stringify({ px: [...t.px], pz: [...t.pz], lx: [...t.lx], lz: [...t.lz], py: [...t.py], v: [...line.speed], len: t.length, startS: spec.startS, G: 0.075, Gn: 0.055 }));
  if (!y) return; writeFileSync(D + 'course.json', JSON.stringify({ startS: spec.startS, vertices: spec.v, points: L.points }));
  const n = t.count, sp = t.spacing, w = Math.round(20 / sp); let g = 0, lift = 0, lo = 1e9, hi = -1e9; for (let i = 0; i < n; i++) { const p = t.py[(i + w) % n]!, m = t.py[(i - w + n) % n]!, c = t.py[i]!; g = Math.max(g, Math.abs(p - c) / (w * sp)); const k = (p - 2 * c + m) / (w * sp) ** 2; if (k < 0) lift = Math.max(lift, -k * line.speed[i]! ** 2 / 9.81); lo = Math.min(lo, c); hi = Math.max(hi, c); }
  console.log('길이', t.length.toFixed(0), '최대경사', (g * 100).toFixed(1), '고저차', (hi - lo).toFixed(0), '뜸비', lift.toFixed(2), '점', L.points.length);
  for (const c of CARS.filter((_, i) => i % +a[1]! === +a[2]!)) { const q = testLap(t, spec.startS, c.id), r = aiLap(t, c.id, spec.startS, line), r2 = aiLap(t, c.id, spec.startS, line, 1, 0.92); console.log(c.id.padEnd(30), '시험', q.time.toFixed(1), '벽', q.wallHits, '| AI', r.time.toFixed(1), '벽', r.hits, '뜸', r.air, '| AI .92', r2.time.toFixed(1), '벽', r2.hits, r2.at.join(',')); } }
