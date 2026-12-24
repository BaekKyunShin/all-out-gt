import { CARS, DEG, DT, S, carAt, f, go, spd, table } from './lib';
import { SURFACE_GRIP } from '/src/data/challenge';
import { assistsFor } from '/src/sim/vehicle/assistLevels';
import * as V from '/src/sim/vehicle/vehicle';
const KEY = (V as any).KEY;
export function main(args: string[]) {
  if (KEY) for (const a of args.flatMap((x) => x.split(' '))) { const [k, v] = a.split('='); KEY[k!] = +v!; }
  const rows: any[] = [];
  for (const c of CARS) {
    const row: any = { id: c.id.slice(0, 16) };
    for (const [n, lvl, grip] of [['마름', 0, 1], ['젖음', 0, SURFACE_GRIP.wet], ['눈', 0, SURFACE_GRIP.snow], ['드리프트만', 1, 1], ['끔', 2, 1]] as const) for (const kmh of [150]) for (const h of [0.5, 1.5]) {
      const as = assistsFor(lvl as any); const v = carAt(c.id, kmh);
      go(v, 0.3, { steer: S, throttle: 1 }, undefined, as, grip); go(v, h, { steer: S, throttle: 1, handbrake: true }, undefined, as, grip);
      const b0 = -v.bodySlipAngle / DEG; let last = 0, d = 0, dl = 0, neg = 0, pk = 0;
      go(v, 4, { steer: S, throttle: 1 }, (t) => { d += spd(v) * DT; const b = -v.bodySlipAngle / DEG; if (b > 8) { last = t; dl = d; } if (t < 1.5) neg = Math.min(neg, b); pk = Math.max(pk, Math.abs(b)); }, as, grip);
      row[`${n}${h}`] = `${f(b0, 0)}°→${f(last)}s ${f(dl, 0)}m` + (pk > 60 ? ' 스핀' : '');
    }
    // S자: 왼 1.2초 → 오른 1.5초(Space 계속)
    { const v = carAt(c.id, 150); go(v, 0.3, { steer: S, throttle: 1 }); go(v, 1.2, { steer: S, throttle: 1, handbrake: true }); let t0 = 0, mx = 0; go(v, 1.5, { steer: -S, throttle: 1, handbrake: true }, (t) => { if (!t0 && v.bodySlipAngle / DEG > 12) t0 = t; mx = Math.max(mx, v.bodySlipAngle / DEG); }); row.S자 = `${f(t0)}s ${f(v.bodySlipAngle / DEG, 0)}° max${f(mx, 0)} ${f(spd(v) * 3.6, 0)}`; }
    // 드리프트 중 방향키만 놓기(Space 계속)
    { const v = carAt(c.id, 150); go(v, 0.3, { steer: S, throttle: 1 }); go(v, 1.2, { steer: S, throttle: 1, handbrake: true }); const s0 = spd(v) * 3.6; go(v, 1, { throttle: 1, handbrake: true }); row.방향놓음 = `${f(s0, 0)}→${f(spd(v) * 3.6, 0)}km/h ${f(-v.bodySlipAngle / DEG, 0)}°`; }
    rows.push(row);
  }
  table(rows);
}
