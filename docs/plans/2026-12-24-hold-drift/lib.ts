import { CARS } from '/src/data/cars';
import { calibrate } from '/src/sim/vehicle/calibrate';
import { flatTrack } from '/src/sim/vehicle/testTracks';
import { FULL_ASSISTS, emptyInput, type Assists, type DriverInput } from '/src/sim/vehicle/types';
import { Vehicle } from '/src/sim/vehicle/vehicle';
export { CARS, FULL_ASSISTS };
export const DT = 1 / 120, DEG = Math.PI / 180, S = -1;
export const track = flatTrack();
const cache = new Map<string, any>();
export function carAt(id: string, kmh: number): Vehicle {
  if (!cache.has(id)) cache.set(id, calibrate(CARS.find((c) => c.id === id)!));
  const v = new Vehicle(cache.get(id)); v.placeAt(track, 0); v.setSpeed(kmh / 3.6); return v;
}
export function go(v: Vehicle, sec: number, i: Partial<DriverInput>, each?: (t: number) => void, assists: Assists = FULL_ASSISTS, gripScale = 1) {
  const inp = { ...emptyInput(), ...i };
  for (let k = 0; k < Math.round(sec / DT); k++) { v.step(DT, inp, { track, gripScale, assists }); each?.((k + 1) * DT); }
}
export const heading = (v: Vehicle) => Math.atan2(v.vx, v.vz);
export const wrap = (d: number) => (d > Math.PI ? d - 2 * Math.PI : d < -Math.PI ? d + 2 * Math.PI : d);
export const spd = (v: Vehicle) => Math.hypot(v.vx, v.vz);
/** 한 구간의 진행 방향 회전·거리·반경 */
export function arc(v: Vehicle) {
  let prev = heading(v); const a = { turned: 0, dist: 0, get radius() { return this.dist / Math.abs(this.turned); }, tick() { const h = heading(v); a.turned += wrap(h - prev); prev = h; a.dist += spd(v) * DT; } };
  return a;
}
export function table(rows: Record<string, unknown>[]) {
  const keys = Object.keys(rows[0]!); console.log(keys.join(' | ')); for (const r of rows) console.log(keys.map((k) => r[k]).join(' | ')); console.log();
}
export const f = (x: number, d = 2) => (Number.isFinite(x) ? x.toFixed(d) : '—');
