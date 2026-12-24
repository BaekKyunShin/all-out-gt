import { CARS, DEG, DT, S, arc, carAt, f, go, spd, table } from './lib';
export function main(args: string[]) {
  const ids = args[0] === 'all' ? CARS.map((c) => c.id) : ['lamborghini-aventador-svj', 'porsche-911-gt3-rs', 'mazda-rx7', 'nissan-gtr-nismo'];
  // 1) 떼고 나서 ↑+방향키 유지: 미끄럼각이 5° 아래로(다시 넘지 않는 마지막 시각), 거리
  const rel: any[] = [];
  for (const id of ids) for (const kmh of [100, 150, 200]) for (const hold of [0.1, 0.5, 1.5]) {
    const row: any = { id: id.slice(0, 14), kmh, hold };
    for (const [n, inp] of [['↑+방향키', { steer: S, throttle: 1 }], ['방향키만', { steer: S }], ['↑만', { throttle: 1 }], ['반대', { steer: -S, throttle: 1 }]] as const) {
      const v = carAt(id, kmh); go(v, 0.3, { steer: S, throttle: 1 }); go(v, hold, { steer: S, throttle: 1, handbrake: true });
      if (n === '↑+방향키') { row.b0 = f(Math.abs(v.bodySlipAngle) / DEG, 0); row.v0 = f(spd(v) * 3.6, 0); }
      let last = 0, d = 0, dl = 0, peak = 0, opp = 0;
      const sg = Math.sign(v.bodySlipAngle) || 1;
      go(v, 6, inp, (t) => { d += spd(v) * DT; const b = Math.abs(v.bodySlipAngle) / DEG; if (b > 5) { last = t; dl = d; } peak = Math.max(peak, b); });
      row[n] = last >= 5.99 ? '6초 내내' : `${f(last)}s ${f(dl, 0)}m`;
    }
    rel.push(row);
  }
  table(rel);
  // 2) Space 누르고 있는 동안
  const hold: any[] = [];
  for (const id of ids) for (const kmh of [100, 150, 200]) {
    const row: any = { id: id.slice(0, 14), kmh };
    { const v = carAt(id, kmh); go(v, 0.3, { steer: S, throttle: 1 }); const a = arc(v); go(v, 2, { steer: S, throttle: 1 }, a.tick); row.그립반경 = f(a.radius, 0); row.그립2초속도 = f(spd(v) * 3.6, 0); }
    for (const thr of [1, 0]) { const v = carAt(id, kmh); go(v, 0.3, { steer: S, throttle: 1 });
      const out: string[] = []; const a = arc(v); let bmax = 0, t2 = 0;
      go(v, 3, { steer: S, throttle: thr, handbrake: true }, (t) => { a.tick(); bmax = Math.max(bmax, Math.abs(v.bodySlipAngle) / DEG); for (const m of [0.5, 1, 2, 3]) if (Math.abs(t - m) < DT / 2) out.push(`${m}s ${f(spd(v) * 3.6, 0)}km/h ${f(Math.abs(v.bodySlipAngle) / DEG, 0)}°`); });
      row[thr ? 'Space+↑' : 'Space만'] = out.join(' / ') + ` R${f(a.radius, 0)} max${f(bmax, 0)}°`; }
    hold.push(row);
  }
  table(hold);
}
