import { CARS, DEG, DT, S, arc, carAt, f, go, spd, table, heading, wrap } from './lib';
import * as V from '/src/sim/vehicle/vehicle';
const KEY = (V as any).KEY;
/** 90° 꺾일 때까지 앞으로 나간 거리(m)와 그때 속도·걸린 시간. 처음 진행 방향 = +z */
function ninety(id: string, kmh: number, plan: (t: number) => any) {
  const v = carAt(id, kmh); const h0 = heading(v); const sx = Math.sin(h0), cz = Math.cos(h0), x0 = v.x, z0 = v.z; let prev = h0, tot = 0, far = 0, t = 0;
  while (Math.abs(tot) < Math.PI / 2 && t < 8) { go(v, DT, plan(t)); t += DT; const h = heading(v); tot += wrap(h - prev); prev = h; far = Math.max(far, (v.x - x0) * sx + (v.z - z0) * cz); }
  return { far, t, kmh: spd(v) * 3.6 };
}
export function main(args: string[]) {
  const ids = args[0] === 'all' ? CARS.map((c) => c.id) : ['lamborghini-aventador-svj', 'porsche-911-gt3-rs', 'mazda-rx7', 'nissan-gtr-nismo'];
  if (KEY) { for (const a of args.slice(1).flatMap((x) => x.split(' '))) { const [k, v] = a.split('='); KEY[k!] = +v!; } console.log(JSON.stringify(KEY)); }
  const rows: any[] = [];
  for (const id of ids) for (const kmh of [100, 150, 200]) {
    const g = ninety(id, kmh, () => ({ steer: S, throttle: 1 }));
    const tap = ninety(id, kmh, (t) => ({ steer: S, throttle: 1, handbrake: t >= 0.3 && t < 0.4 }));
    const h = ninety(id, kmh, (t) => ({ steer: S, throttle: 1, handbrake: t >= 0.3 }));
    const v = carAt(id, kmh); go(v, 0.3, { steer: S, throttle: 1 }); const ang: string[] = [];
    go(v, 3, { steer: S, throttle: 1, handbrake: true }, (t) => { for (const m of [0.3, 0.5, 1, 2, 3]) if (Math.abs(t - m) < DT / 2) ang.push(`${f(spd(v) * 3.6, 0)}/${f(-v.bodySlipAngle / DEG, 0)}°`); });
    const s = (r: any) => `${f(r.far, 0)}m ${f(r.t)}s ${f(r.kmh, 0)}`;
    rows.push({ id: id.slice(0, 14), kmh, 그립: s(g), 톡: s(tap), 톡배: f(tap.far / g.far), 누름: s(h), 누름배: f(h.far / g.far), '속도/각 .3 .5 1 2 3s': ang.join(' ') });
  }
  table(rows);
}
