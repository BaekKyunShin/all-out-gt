// 4절 합격 기준의 가장 나쁜 값: node docs/plans/2026-12-24-hold-drift/run.mjs accept.ts <소스 루트> [rows] [조율값=수…] — 재는 법은 src/sim/vehicle/driftMeasure.ts
import { CARS } from '/src/data/cars';
import { SURFACE_GRIP } from '/src/data/challenge';
import { gripSlideDeg, gripYawJolt, holdDrift, ninety, release, sliding, type DriftCase } from '/src/sim/vehicle/driftMeasure';
import * as V from '/src/sim/vehicle/vehicle';
import { f, table } from './lib';
export function main(args: string[]) {
  // 조율값을 잠깐 바꿔 본다: carve=0.9 push=0.5(유지) exit.kp=30(풀기)
  for (const a of args.filter((x) => x.includes('='))) { const [k, v] = a.split('='); if (k!.startsWith('exit.')) (V as any).DRIFT_EXIT[k!.slice(5)] = +v!; else (V as any).DRIFT_HOLD[k!] = +v!; }
  const rows: any[] = [];
  for (const [surface, grip] of Object.entries(SURFACE_GRIP)) for (const { id } of CARS) for (const kmh of [100, 150, 200]) {
    const c: DriftCase = { id, kmh, grip }; const ref = gripSlideDeg(c); const h = holdDrift(c); const g = ninety(c, false), n = ninety(c, true);
    const rel = [0.1, 0.5, 1.5].map((t) => release(sliding(c, t), c, ref + 3));
    const outs = [{ steer: -1 }, { throttle: 1 }, { steer: 1, throttle: 1 }].map((i) => release(sliding(c, 1.2), c, ref + 3, i, 2).settle);
    rows.push({ 노면: surface, id: id.slice(0, 14), kmh, 그립각: f(ref, 1), '풀림 .1/.5/1.5': rel.map((r) => f(r.settle)).join(' '), 다시: f(Math.max(...rel.map((r) => r.modeTime))), 반대: f(Math.max(...rel.map((r) => r.opposite)), 1), 요가속: f(Math.max(...rel.map((r) => r.yawJolt)), 0), 떼는틱: f(Math.max(...rel.map((r) => r.yawStep)), 0), 평소요가속: f(gripYawJolt(c), 0),
      유지: `${f(h.lo, 0)}~${f(h.hi, 0)}° ${f(h.modeTime, 1)}s ${f(h.kmh, 0)}`, 거리배: f(n.ahead / g.ahead), 속도차: f(g.kmh - n.kmh, 0), '방향키만/↑만/반대': outs.map((x) => f(x)).join(' ') });
  }
  if (args.includes('rows')) table(rows);
  for (const s of Object.keys(SURFACE_GRIP)) for (const k of ['거리배', '속도차']) { const x = rows.filter((r) => r.노면 === s); console.log(s, k, [100, 150, 200].map((q) => { const y = x.filter((r) => r.kmh === q).map((r) => +r[k]); return `${f(Math.min(...y))}~${f(Math.max(...y))}`; }).join('  ')); }
  const num = (k: string) => rows.flatMap((r) => String(r[k]).split(' ').map(Number)); const mm = (k: string) => `${f(Math.min(...num(k)))}~${f(Math.max(...num(k)))}`;
  for (const k of ['풀림 .1/.5/1.5', '다시', '반대', '요가속', '떼는틱', '평소요가속', '거리배', '속도차', '방향키만/↑만/반대']) console.log(k, mm(k));
  const lo = rows.map((r) => +r.유지.split('~')[0]), hi = rows.map((r) => +r.유지.split('~')[1].split('°')[0]), mt = rows.map((r) => +r.유지.split(' ')[1].replace('s', ''));
  console.log('유지각', Math.min(...lo), '~', Math.max(...hi), '모드', Math.min(...mt));
}
