import { readFileSync } from 'node:fs';
import { filletLoop, type FilletVertex } from '<저장소>/src/sim/track/fillet';
import { buildTrack, type Track, type TrackLayout } from '<저장소>/src/sim/track/track';
import { buildRacingLine } from '<저장소>/src/sim/ai/racingLine';
import { testLap } from '<저장소>/src/sim/ai/testDriver';
import { CARS } from '<저장소>/src/data/cars';
import { createContact, resolveWalls } from '<저장소>/src/sim/collision/collision';
import { calibrate } from '<저장소>/src/sim/vehicle/calibrate';
import { FULL_ASSISTS, emptyInput } from '<저장소>/src/sim/vehicle/types';
import { Vehicle } from '<저장소>/src/sim/vehicle/vehicle';
import { AiDriver } from '<저장소>/src/sim/ai/driver';

const D = import.meta.dirname + '/';
export const meta = JSON.parse(readFileSync(D + 'crop.json', 'utf8')) as { n: number; mpp: number; x0: number; z0: number };
const buf = readFileSync(D + 'smooth.f32');
const H = new Float32Array(buf.buffer, buf.byteOffset, buf.length / 4);
/** 세계 좌표: 원점 = 중심(crop.json), +x 동, +z 남. */
export function terrain(x: number, z: number): number {
  const u = Math.min(meta.n - 1.001, Math.max(0, (x - meta.x0) / meta.mpp));
  const v = Math.min(meta.n - 1.001, Math.max(0, (z - meta.z0) / meta.mpp));
  const i = Math.floor(u), j = Math.floor(v), f = u - i, g = v - j, n = meta.n;
  return (H[j * n + i]! * (1 - f) + H[j * n + i + 1]! * f) * (1 - g) + (H[(j + 1) * n + i]! * (1 - f) + H[(j + 1) * n + i + 1]! * f) * g;
}
export interface Spec { name: string; v: FilletVertex[]; startS: number; width: number; runoff: number; flat?: [number, number]; lambda?: number; maxGrade?: number }
/** 길이 방향 고도: 땅에 붙되 완만하게(경사·세로 굽이 상한). 주기 함수, 1/4 점 간격 반복 완화. */
export function profile(px: ArrayLike<number>, pz: ArrayLike<number>, n: number, ds: number, spec: Spec): Float64Array {
  const step = 10, m = Math.round((n * ds) / step), h = (n * ds) / m;
  const g = new Float64Array(m), w = new Float64Array(m).fill(1);
  for (let k = 0; k < m; k++) { const i = Math.round((k * n) / m) % n; g[k] = terrain(px[i]!, pz[i]!); }
  let y = Float64Array.from(g);
  const lam = spec.lambda ?? 6000, G = spec.maxGrade ?? 0.075;
  // 4차 평활(이중 라플라시안) 경사 하강 대신 CG
  const A = (q: Float64Array, flatW: Float64Array): Float64Array => { const r = new Float64Array(m), d = new Float64Array(m);
    for (let k = 0; k < m; k++) d[k] = q[(k + 1) % m]! - 2 * q[k]! + q[(k - 1 + m) % m]!;
    for (let k = 0; k < m; k++) r[k] = w[k]! * q[k]! + (lam / h ** 2) * 0.1 * (d[(k + 1) % m]! - 2 * d[k]! + d[(k - 1 + m) % m]!) + flatW[k]! * (q[k]! - q[(k - 1 + m) % m]!) - flatW[(k + 1) % m]! * (q[(k + 1) % m]! - q[k]!);
    return r; };
  const fw = new Float64Array(m); const tgt = new Float64Array(m);
  for (let it = 0; it < 60; it++) {
    const b = new Float64Array(m); for (let k = 0; k < m; k++) { b[k] = w[k]! * g[k]! + fw[k]! * tgt[k]! - fw[(k + 1) % m]! * tgt[(k + 1) % m]!; }
    let r = A(y, fw).map((v, k) => b[k]! - v); let p = Float64Array.from(r); let rs = r.reduce((a, v) => a + v * v, 0);
    for (let c = 0; c < 300 && rs > 1e-8; c++) { const Ap = A(p, fw); const al = rs / p.reduce((a, v, k) => a + v * Ap[k]!, 0); y = y.map((v, k) => v + al * p[k]!); r = r.map((v, k) => v - al * Ap[k]!); const n2 = r.reduce((a, v) => a + v * v, 0); p = p.map((v, k) => r[k]! + (n2 / rs) * v); rs = n2; }
    let bad = 0;
    for (let k = 0; k < m; k++) { const s = (k + 0.5) * h, dy = (y[k]! - y[(k - 1 + m) % m]!) / h; const inFlat = spec.flat && ((s - spec.flat[0] + n * ds) % (n * ds)) < ((spec.flat[1] - spec.flat[0] + n * ds) % (n * ds)); const lim = inFlat ? 0.008 : G;
      if (Math.abs(dy) > lim * 1.01) { fw[k] = Math.min(4000, (fw[k]! || 5) * 1.6); tgt[k] = Math.sign(dy) * lim * h; bad++; } }
    if (!bad) break;
  }
  const out = new Float64Array(n); for (let i = 0; i < n; i++) { const t = (i / n) * m, k = Math.floor(t), f = t - k; const a = y[(k - 1 + m) % m]!, b0 = y[k % m]!, c = y[(k + 1) % m]!, d = y[(k + 2) % m]!; out[i] = b0 + 0.5 * f * (c - a + f * (2 * a - 5 * b0 + 4 * c - d + f * (3 * (b0 - c) + d - a))); }
  return out;
}
export function make(spec: Spec): { layout: TrackLayout; track: Track } {
  const f = filletLoop(spec.v, { straightStep: 25, arcStep: 8 });
  const flat: TrackLayout = { points: f.points.map((p) => ({ ...p, y: 0 })), defaultWidth: spec.width, defaultRunoff: spec.runoff, defaultRunoffSurface: 'grass' };
  const t0 = buildTrack(flat); const y = profile(t0.px, t0.pz, t0.count, t0.spacing, spec);
  // 제어점 → 가장 가까운 표본의 고도
  const pts = f.points.map((p) => { let best = 0, bd = Infinity; for (let i = 0; i < t0.count; i++) { const d = (t0.px[i]! - p.x) ** 2 + (t0.pz[i]! - p.z) ** 2; if (d < bd) { bd = d; best = i; } } return { ...p, y: y[best]! }; });
  const layout = { ...flat, points: pts }; return { layout, track: buildTrack(layout) };
}
export function report(spec: Spec, laps: string[] | 'all' = []) {
  const { track: t, layout } = make(spec); const n = t.count, sp = t.spacing;
  let rmin = Infinity; for (let i = 0; i < n; i++) rmin = Math.min(rmin, 1 / Math.max(1e-6, Math.abs(t.curvature[i]!)));
  const w = Math.round(20 / sp); let gmax = 0, rv = Infinity, lo = Infinity, hi = -Infinity, cut = 0, fill = 0; const devs: number[] = [];
  for (let i = 0; i < n; i++) { const a = t.py[i]!, b = t.py[(i + w) % n]!, c = t.py[(i - w + n) % n]!; gmax = Math.max(gmax, Math.abs(b - a) / (w * sp)); const k2 = (b - 2 * a + c) / (w * sp) ** 2; if (k2 < 0) rv = Math.min(rv, -1 / k2); lo = Math.min(lo, a); hi = Math.max(hi, a);
    for (const side of [-1, 1]) { const o = side * ((side > 0 ? t.wallLeft[i]! : t.wallRight[i]!)); const g = terrain(t.px[i]! + t.lx[i]! * o, t.pz[i]! + t.lz[i]! * o) - a; devs.push(g); cut = Math.max(cut, g); fill = Math.max(fill, -g); } }
  let overlap = 0; for (let i = 0; i < n; i += 3) for (let j = i + 3; j < n; j += 3) { const sep = Math.min(j - i, n - (j - i)) * sp; if (sep < 120) continue; if (Math.hypot(t.px[i]! - t.px[j]!, t.pz[i]! - t.pz[j]!) < Math.max(t.wallLeft[i]!, t.wallRight[i]!) + Math.max(t.wallLeft[j]!, t.wallRight[j]!) + 2) overlap++; }
  const line = buildRacingLine(t, { margin: 1.5, lateralAccel: 10, brakeAccel: 9, topSpeed: 90 }); const vmin = line.speed.reduce((a, b) => Math.min(a, b), Infinity), vmax = line.speed.reduce((a, b) => Math.max(a, b), 0);
  // 고비(crest)에서 뜨는지: 라인 속도² × 세로 곡률 / g
  let lift = 0; for (let i = 0; i < n; i++) { const k2 = (t.py[(i + w) % n]! - 2 * t.py[i]! + t.py[(i - w + n) % n]!) / (w * sp) ** 2; if (k2 < 0) lift = Math.max(lift, (-k2 * line.speed[i]! ** 2) / 9.81); }
  devs.sort((a, b) => Math.abs(a) - Math.abs(b));
  const res: Record<string, unknown> = { 길이: +t.length.toFixed(0), 최소반경: +rmin.toFixed(1), 라인최저kmh: +(vmin * 3.6).toFixed(0), 라인최고kmh: +(vmax * 3.6).toFixed(0), 최대경사: +(gmax * 100).toFixed(1), 고저차: +(hi - lo).toFixed(0), 최소세로반경: +rv.toFixed(0), 뜸비: +lift.toFixed(2), 벽자리절토최대: +cut.toFixed(1), 성토최대: +fill.toFixed(1), 벽자리차90: +Math.abs(devs[Math.floor(devs.length * 0.9)]!).toFixed(1), 겹침: overlap };
  const ids = laps === 'all' ? CARS.map((c) => c.id) : laps; const L: string[] = [];
  for (const id of ids) { const r = testLap(t, spec.startS, id); const a = aiLap(t, id, spec.startS, line); L.push(`${id}: 시험 ${r.time.toFixed(1)}/${r.wallHits} AI ${a.time.toFixed(1)}/${a.hits}/뜸${a.air}`); }
  return { res, L, t, layout, line };
}
export function aiLap(track: Track, id: string, startS: number, line: ReturnType<typeof buildRacingLine>, grip = 1, pace = 1) {
  const DT = 1 / 120, v = new Vehicle(calibrate(CARS.find((c) => c.id === id)!)); v.placeAt(track, startS); const ai = new AiDriver(track, line, v, { pace, seed: 1, gripScale: grip }); const contact = createContact(), input = emptyInput(); let tr = 0, prev = v.q.s, hits = 0, air = 0; const at: number[] = [];
  for (let t = 0; t < 240; t += DT) { ai.update(DT, [v], input); v.step(DT, input, { track, gripScale: grip, assists: FULL_ASSISTS }); if (resolveWalls(v, track, contact) > 0) { hits++; const q = Math.round(v.q.s / 20) * 20; if (!at.includes(q)) at.push(q); } if ((v as unknown as { airborne?: boolean }).airborne) air++; const ds = (v.q.s - prev + track.length) % track.length; if (ds < track.length / 2) tr += ds; prev = v.q.s; if (tr >= track.length) return { time: t, hits, air, at }; }
  return { time: Infinity, hits, air, at };
}
