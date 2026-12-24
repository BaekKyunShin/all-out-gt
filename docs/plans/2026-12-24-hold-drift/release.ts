import { CARS, DEG, DT, S, arc, carAt, f, go, spd, table, heading } from './lib';
import * as V from '/src/sim/vehicle/vehicle';
const KEY = (V as any).KEY;
export function main(args: string[]) {
  const ids = args[0] === 'all' ? CARS.map((c) => c.id) : ['lamborghini-aventador-svj', 'porsche-911-gt3-rs', 'mazda-rx7', 'nissan-gtr-nismo'];
  for (const a of args.slice(1)) { const [k, v] = a.split('='); KEY[k!] = +v!; }
  console.log(JSON.stringify(KEY));
  const hold: any[] = [];
  for (const id of ids) for (const kmh of [100, 150, 200]) {
    const row: any = { id: id.slice(0, 14), kmh };
    { const v = carAt(id, kmh); go(v, 0.3, { steer: S, throttle: 1 }); const a = arc(v); go(v, 2, { steer: S, throttle: 1 }, a.tick); row.그립R = f(a.radius, 0); row.그립도 = f(Math.abs(a.turned) / DEG, 0); row.그립속도 = f(spd(v) * 3.6, 0); }
    { const v = carAt(id, kmh); go(v, 0.3, { steer: S, throttle: 1 }); const a = arc(v); let bmax = 0; const out: string[] = [];
      go(v, 3, { steer: S, throttle: 1, handbrake: true }, (t) => { if (t <= 2) a.tick(); bmax = Math.max(bmax, Math.abs(v.bodySlipAngle) / DEG); for (const m of [0.3, 0.5, 1, 2, 3]) if (Math.abs(t - m) < DT / 2) out.push(`${f(spd(v) * 3.6, 0)}/${f(Math.abs(v.bodySlipAngle) / DEG, 0)}°`); });
      row.홀드R = f(a.radius, 0); row.배 = f(a.radius / +row.그립R); row.홀드도 = f(Math.abs(a.turned) / DEG, 0); row['속도/각 .3 .5 1 2 3s'] = out.join(' '); row.max = f(bmax, 0); }
    for (const h of [0.1, 0.5, 1.5]) { const v = carAt(id, kmh); go(v, 0.3, { steer: S, throttle: 1 }); go(v, h, { steer: S, throttle: 1, handbrake: true });
      const b0 = -v.bodySlipAngle / DEG; let last = 0, d = 0, dl = 0, neg = 0, yr = v.yawRate, jerk = 0, peak = 0;
      go(v, 3, { steer: S, throttle: 1 }, (t) => { d += spd(v) * DT; const b = -v.bodySlipAngle / DEG; if (b > 8) { last = t; dl = d; } peak = Math.max(peak, b); if (t < 1.5) neg = Math.min(neg, b); jerk = Math.max(jerk, Math.abs(v.yawRate - yr) / DT); yr = v.yawRate; });
      row[`뗌${h}`] = `${f(b0, 0)}°→${f(last)}s ${f(dl, 0)}m min${f(neg, 0)}° 요가속${f(jerk, 0)}`; }
    hold.push(row);
  }
  table(hold);
}
