import { writeFileSync, readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { filletLoop } from '<저장소>/src/sim/track/fillet';
import { buildTrack, type Track, type TrackLayout } from '<저장소>/src/sim/track/track';
import { terrain, type Spec } from './core';
import { SPEC } from './spec';
export function plan(s: Spec): { t: Track; layout: TrackLayout } { const f = filletLoop(s.v, { straightStep: 25, arcStep: 5 }); const layout: TrackLayout = { points: f.points.map((p) => ({ ...p, y: 0 })), defaultWidth: s.width, defaultRunoff: s.runoff, defaultRunoffSurface: 'grass' }; return { t: buildTrack({ ...layout, spacing: 5 }), layout }; }
const HOME = structuredClone(SPEC.v);
function quick(t: Track, s: Spec): Float64Array { const n = t.count, sp = t.spacing; let y = new Float64Array(n); for (let i = 0; i < n; i++) y[i] = terrain(t.px[i]!, t.pz[i]!);
  for (let pass = 0; pass < 60; pass++) { const q = new Float64Array(n); for (let i = 0; i < n; i++) q[i] = 0.25 * y[(i + n - 1) % n]! + 0.5 * y[i]! + 0.25 * y[(i + 1) % n]!; y = q; }
  const a = Math.round((s.startS - 150) / sp), b = Math.round((s.startS + 90) / sp);
  for (let pass = 0; pass < 250; pass++) for (let k = 0; k < n; k++) { const i = pass & 1 ? n - 1 - k : k, j = (i + 1) % n; const lim = (i >= a && i < b ? 0.008 : 0.072) * sp; const d = y[j]! - y[i]!; if (Math.abs(d) > lim) { const e = (d - Math.sign(d) * lim) / 2; y[i]! += e; y[j]! -= e; } }
  return y; }
function cost(s: Spec): number {
  let t: Track; try { filletLoop(s.v.map((v) => ({ ...v, r: v.r * 1.07 })), { straightStep: 200, arcStep: 60 }); t = plan(s).t; } catch { return 1e9; } const y = quick(t, s), n = t.count, sp = t.spacing; let c = 0;
  for (let i = 0; i < n; i++) for (const o of [-t.wallRight[i]! - 3, 0, t.wallLeft[i]! + 3]) { const d = Math.abs(terrain(t.px[i]! + t.lx[i]! * o, t.pz[i]! + t.lz[i]! * o) - y[i]!); c += (Math.min(d, 4) ** 2 + Math.max(0, d - 4) * 15) / (3 * n); }
  for (let i = 0; i < n; i += 2) for (let j = i + 2; j < n; j += 2) { const sep = Math.min(j - i, n - (j - i)) * sp; if (sep < 150) continue; const d = Math.hypot(t.px[i]! - t.px[j]!, t.pz[i]! - t.pz[j]!); const need = 40 + Math.abs(y[i]! - y[j]!) * 1.8; if (d < need) c += (need - d) * 0.05; }
  c += Math.max(0, Math.abs(t.length - 3700) - 120) * 0.05;
  s.v.forEach((v, i) => { c += (Math.max(0, Math.hypot(v.x - HOME[i]!.x, v.z - HOME[i]!.z) - 50) / 40) ** 2; });
  return c;
}
export function run(arg: string[]) {
  const secs = Number(arg[0]), id = arg[1]!; let best: Spec = structuredClone(SPEC), bc = cost(best), cur = best, cc = bc; const t0 = Date.now(); let k = 0, seed = Number(id) * 7919; const R = () => ((seed = (seed * 16807) % 2147483647) / 2147483647); const c0 = bc;
  while (Date.now() - t0 < secs * 1000) { k++; const T = 1 - (Date.now() - t0) / (secs * 1000); const q = structuredClone(cur); const i = Math.floor(R() * q.v.length); const a = 3 + 40 * T * R(); q.v[i]!.x += (R() - 0.5) * 2 * a; q.v[i]!.z += (R() - 0.5) * 2 * a; if (R() < 0.35) { const j = (i + 1) % q.v.length; q.v[j]!.x += (R() - 0.5) * a; q.v[j]!.z += (R() - 0.5) * a; } if (q.v[i]!.r > 100 && R() < 0.3) q.v[i]!.r = Math.min(400, Math.max(110, q.v[i]!.r * (0.8 + 0.45 * R()))); const c = cost(q); if (c > 1e6) continue; if (c < cc + 0.3 * T * T * -Math.log(R() + 1e-9)) { cur = q; cc = c; } if (c < bc) { best = q; bc = c; } }
  best.v.forEach((v) => { v.x = +v.x.toFixed(1); v.z = +v.z.toFixed(1); v.r = Math.round(v.r); });
  console.log(id, k, c0.toFixed(1), '→', cost(best).toFixed(1)); writeFileSync(import.meta.dirname + `/best${id}.json`, JSON.stringify(best));
  finish(best, id);
}

import { buildRacingLine } from '<저장소>/src/sim/ai/racingLine';
import { testLap } from '<저장소>/src/sim/ai/testDriver';
import { aiLap } from './core';
export function finish(s: Spec, id: string, cars = ['porsche-911-gt3-rs', 'bugatti-chiron-super-sport', 'mazda-rx7'], out = true) {
  const D = import.meta.dirname + '/'; const { layout } = plan(s); const t0 = buildTrack(layout); const ln = (t: Track) => buildRacingLine(t, { margin: 1.5, lateralAccel: 10, brakeAccel: 9, topSpeed: 75 });
  const l0 = ln(t0); const st = 10, m = Math.round(t0.length / st), ix = Array.from({ length: m }, (_, k) => Math.round((k * t0.count) / m) % t0.count);
  writeFileSync(D + `pi${id}.json`, JSON.stringify({ px: ix.map((i) => t0.px[i]), pz: ix.map((i) => t0.pz[i]), lx: ix.map((i) => t0.lx[i]), lz: ix.map((i) => t0.lz[i]), v: ix.map((i) => l0.speed[i]), len: t0.length, startS: s.startS, G: s.maxGrade ?? 0.075, Gn: (s as { gn?: number }).gn ?? 0.05 }));
  console.log(id, execFileSync('python3', [D + 'prof.py', `pi${id}.json`, `po${id}.json`]).toString().trim());
  const y = (JSON.parse(readFileSync(D + `po${id}.json`, 'utf8')) as { y: number[] }).y; const at = (i: number) => { const q = (i / t0.count) * m, k = Math.floor(q), f = q - k; return y[k % m]! * (1 - f) + y[(k + 1) % m]! * f; };
  const pts = layout.points.map((p) => { let b = 0, bd = 1e9; for (let i = 0; i < t0.count; i++) { const d = (t0.px[i]! - p.x) ** 2 + (t0.pz[i]! - p.z) ** 2; if (d < bd) { bd = d; b = i; } } return { ...p, x: +p.x.toFixed(2), z: +p.z.toFixed(2), y: +at(b).toFixed(2) }; });
  const t = buildTrack({ ...layout, points: pts }); const line = ln(t), n = t.count, sp = t.spacing, w = Math.round(12 / sp);
  let g = 0, lift = 0, rm = 1e9, lo = 1e9, hi = -1e9, ov = 0, vm = 1e9; const dv: number[] = [];
  for (let i = 0; i < n; i++) { const a = t.py[i]!, b = t.py[(i + w) % n]!, c = t.py[(i - w + n) % n]!; g = Math.max(g, Math.abs(b - a) / (w * sp)); lift = Math.max(lift, (-((b - 2 * a + c) / (w * sp) ** 2) * line.speed[i]! ** 2) / 9.81); rm = Math.min(rm, 1 / Math.max(1e-6, Math.abs(t.curvature[i]!))); lo = Math.min(lo, a); hi = Math.max(hi, a); vm = Math.min(vm, line.speed[i]!); for (const o of [-t.wallRight[i]! - 2, t.wallLeft[i]! + 2]) dv.push(terrain(t.px[i]! + t.lx[i]! * o, t.pz[i]! + t.lz[i]! * o) - a); }
  for (let i = 0; i < n; i += 3) for (let j = i + 3; j < n; j += 3) { if (Math.min(j - i, n - (j - i)) * sp < 120) continue; if (Math.hypot(t.px[i]! - t.px[j]!, t.pz[i]! - t.pz[j]!) < Math.max(t.wallLeft[i]!, t.wallRight[i]!) + Math.max(t.wallLeft[j]!, t.wallRight[j]!) + 2) ov++; }
  const ab = dv.map(Math.abs).sort((a, b) => a - b); const mins: number[] = []; for (let i = 0; i < n; i++) { const q = line.speed[i]!; let ok = q < 45; for (let k = -40; k <= 40 && ok; k++) if (line.speed[(i + k + n) % n]! < q) ok = false; if (ok && (!mins.length || i - mins[mins.length - 1]! > 40)) mins.push(i); }
  console.log(id, `길이 ${t.length.toFixed(0)} 최소R ${rm.toFixed(1)} 라인최저 ${(vm * 3.6).toFixed(0)} 경사 ${(g * 100).toFixed(1)}% 고저 ${(hi - lo).toFixed(0)} 뜸비 ${lift.toFixed(2)} 옆땅차 중앙 ${ab[ab.length >> 1]!.toFixed(1)} 90% ${ab[Math.floor(ab.length * 0.9)]!.toFixed(1)} 최대 ${ab[ab.length - 1]!.toFixed(1)} 겹침 ${ov} 느린코너 ${mins.map((i) => `${Math.round(i * sp)}m:${(line.speed[i]! * 3.6).toFixed(0)}`).join(' ')}`);
  for (const c of cars) { const r = testLap(t, s.startS, c), a = aiLap(t, c, s.startS, buildRacingLine(t, { margin: 1.5, lateralAccel: 10, brakeAccel: 9, topSpeed: 90 })); console.log(id, c, `시험 ${r.time.toFixed(1)}s 벽${r.wallHits} | AI ${a.time.toFixed(1)}s 벽${a.hits} 뜬틱${a.air} @${a.at.join(',')}`); }
  if (out) writeFileSync(D + `track${id}.json`, JSON.stringify({ px: [...t.px], py: [...t.py], pz: [...t.pz], lx: [...t.lx], lz: [...t.lz], wl: [...t.wallLeft], wr: [...t.wallRight], hw: [...t.halfWidth], sp, startS: s.startS, points: pts, line: [...line.speed] }));
}
export const runDummy = 0;
