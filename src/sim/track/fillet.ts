import { DMath } from '../math/detMath';
import type { ControlPoint } from './track';

/** 다각형 꼭짓점 + 그 코너의 반지름. 나머지 속성은 제어점으로 그대로 옮긴다. */
export interface FilletVertex {
  x: number;
  z: number;
  /** 코너 반지름(m). 0이면 꺾지 않고 점만 둔다. */
  r: number;
  y?: number;
  width?: number;
  bank?: number;
  runoffLeft?: number;
  runoffRight?: number;
}

export interface FilletResult {
  points: ControlPoint[];
  /** 꼭짓점마다 코너 한가운데(정점) 제어점 index. */
  apex: number[];
  /** 꼭짓점마다 코너 시작 제어점 index(구간 지정용). */
  start: number[];
}

interface Corner {
  p1x: number;
  p1z: number;
  p2x: number;
  p2z: number;
  cx: number;
  cz: number;
  a0: number;
  sweep: number;
  r: number;
  tangent: number;
}

const lerp = (a: number | undefined, b: number | undefined, t: number): number | undefined =>
  a === undefined || b === undefined ? (a ?? b) : a + (b - a) * t;

/**
 * 닫힌 다각형의 모서리를 원호로 깎아 트랙 제어점을 만든다(직각 코너·헤어핀을 정확한 반지름으로).
 * 직선은 straightStep 간격, 원호는 arcStep 간격으로 점을 둔다.
 */
export function filletLoop(vs: readonly FilletVertex[], opts: { straightStep?: number; arcStep?: number } = {}): FilletResult {
  const straightStep = opts.straightStep ?? 40;
  const arcStep = opts.arcStep ?? 6;
  const n = vs.length;
  const corners: Corner[] = vs.map((v, i) => {
    const a = vs[(i - 1 + n) % n]!;
    const b = vs[(i + 1) % n]!;
    let ix = v.x - a.x;
    let iz = v.z - a.z;
    let ox = b.x - v.x;
    let oz = b.z - v.z;
    const li = DMath.hypot2(ix, iz);
    const lo = DMath.hypot2(ox, oz);
    ix /= li;
    iz /= li;
    ox /= lo;
    oz /= lo;
    const cross = ix * oz - iz * ox;
    const theta = DMath.acos(Math.max(-1, Math.min(1, ix * ox + iz * oz)));
    const r = theta < 1e-4 ? 0 : v.r;
    const tangent = r * DMath.tan(theta / 2);
    const p1x = v.x - ix * tangent;
    const p1z = v.z - iz * tangent;
    // 안쪽 법선: 진행 방향을 회전 방향 쪽으로 90°.
    const side = cross > 0 ? 1 : -1;
    const nx = -iz * side;
    const nz = ix * side;
    const cx = p1x + nx * r;
    const cz = p1z + nz * r;
    return {
      p1x,
      p1z,
      p2x: v.x + ox * tangent,
      p2z: v.z + oz * tangent,
      cx,
      cz,
      a0: DMath.atan2(p1z - cz, p1x - cx),
      sweep: side * theta,
      r,
      tangent,
    };
  });
  for (let i = 0; i < n; i++) {
    const a = vs[i]!;
    const b = vs[(i + 1) % n]!;
    const len = DMath.hypot2(b.x - a.x, b.z - a.z);
    if (corners[i]!.tangent + corners[(i + 1) % n]!.tangent > len + 1e-6) {
      throw new Error(`filletLoop: 꼭짓점 ${i}와 ${(i + 1) % n}의 코너가 겹친다(반지름을 줄일 것)`);
    }
  }
  const points: ControlPoint[] = [];
  const apex: number[] = [];
  const start: number[] = [];
  const props = (v: FilletVertex): Omit<ControlPoint, 'x' | 'z'> => {
    const p: Omit<ControlPoint, 'x' | 'z'> = {};
    if (v.y !== undefined) p.y = v.y;
    if (v.width !== undefined) p.width = v.width;
    if (v.bank !== undefined) p.bank = v.bank;
    if (v.runoffLeft !== undefined) p.runoffLeft = v.runoffLeft;
    if (v.runoffRight !== undefined) p.runoffRight = v.runoffRight;
    return p;
  };
  for (let i = 0; i < n; i++) {
    const v = vs[i]!;
    const c = corners[i]!;
    start.push(points.length);
    if (c.r === 0) {
      apex.push(points.length);
      points.push({ x: v.x, z: v.z, ...props(v) });
    } else {
      const steps = Math.max(2, Math.ceil((Math.abs(c.sweep) * c.r) / arcStep));
      for (let k = 0; k <= steps; k++) {
        if (k === Math.round(steps / 2)) apex.push(points.length);
        const a = c.a0 + (c.sweep * k) / steps;
        points.push({ x: c.cx + DMath.cos(a) * c.r, z: c.cz + DMath.sin(a) * c.r, ...props(v) });
      }
    }
    // 다음 코너까지 직선.
    const w = vs[(i + 1) % n]!;
    const d = corners[(i + 1) % n]!;
    const sx = c.r === 0 ? v.x : c.p2x;
    const sz = c.r === 0 ? v.z : c.p2z;
    const ex = d.r === 0 ? w.x : d.p1x;
    const ez = d.r === 0 ? w.z : d.p1z;
    const len = DMath.hypot2(ex - sx, ez - sz);
    const m = Math.floor(len / straightStep);
    for (let k = 1; k <= m; k++) {
      const t = k / (m + 1);
      const p: ControlPoint = { x: sx + (ex - sx) * t, z: sz + (ez - sz) * t };
      const y = lerp(v.y, w.y, t);
      const width = lerp(v.width, w.width, t);
      const bank = lerp(v.bank, w.bank, t);
      const rl = lerp(v.runoffLeft, w.runoffLeft, t);
      const rr = lerp(v.runoffRight, w.runoffRight, t);
      if (y !== undefined) p.y = y;
      if (width !== undefined) p.width = width;
      if (bank !== undefined) p.bank = bank;
      if (rl !== undefined) p.runoffLeft = rl;
      if (rr !== undefined) p.runoffRight = rr;
      points.push(p);
    }
  }
  return { points, apex, start };
}
