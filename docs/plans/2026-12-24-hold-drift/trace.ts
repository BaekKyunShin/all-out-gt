import { DEG, DT, S, arc, carAt, f, go, spd, table } from './lib';
import { CARS } from '/src/data/cars';
export function main() {
  for (const [id, kmh] of [['porsche-911-gt3-rs', 150], ['lamborghini-aventador-svj', 150]] as const) for (const inp of [{ steer: S }, { steer: S, throttle: 1 }]) {
    const v = carAt(id, kmh); go(v, 0.3, { steer: S, throttle: 1 }); go(v, 0.1, { steer: S, throttle: 1, handbrake: true });
    const rows: any[] = []; let n = 0; const a: any = v;
    go(v, 6, inp, (t) => { if (n++ % 40 === 39) rows.push({ t: f(t), kmh: f(spd(v) * 3.6, 0), slide: f(-v.bodySlipAngle / DEG, 1), yawRate: f(v.yawRate, 2), latG: f(v.accelLat / 9.81, 2), mode: v.driftMode, intent: f(a.driftIntent), steer: f(v.steerAngle / DEG, 1), rearSlip: f(v.rearSlipAngle / DEG, 1), front: f(v.frontSlipAngle / DEG, 1) }); });
    console.log(id, kmh, JSON.stringify(inp)); table(rows);
  }
  // 그립으로만 도는 정상 선회의 자연스러운 미끄럼각(보조 켬)
  const rows: any[] = [];
  for (const c of CARS) { const r: any = { id: c.id }; for (const kmh of [60, 80, 100, 120, 150, 200]) { const v = carAt(c.id, kmh); let hi = -99; go(v, 1.5, { steer: S, throttle: 0 }, (t) => { if (t > 0.3) hi = Math.max(hi, -v.bodySlipAngle / DEG); }); let hi2 = -99; const w = carAt(c.id, kmh); go(w, 1.5, { steer: S, throttle: 1 }, (t) => { if (t > 0.3) hi2 = Math.max(hi2, -w.bodySlipAngle / DEG); }); r[kmh] = `${f(hi, 1)}/${f(hi2, 1)}`; } rows.push(r); }
  console.log('그립 선회 중 바깥 미끄럼각 최대(가속 뗌/밟음)'); table(rows);
}
