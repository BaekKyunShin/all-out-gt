import type { Track } from '../../../../sim/track/track';

/** 표지판을 세울 급한 코너: 반지름(m)이 radius보다 작아지고 모두 angle(라디안) 넘게 꺾는다. 이보다 완만하면 줄이지 않고 지난다. */
const SHARP = { radius: 100, angle: (35 * Math.PI) / 180, /** 이보다 덜 굽으면 코너가 끝난 것이다(반지름, m). */ straight: 260, /** 같은 쪽으로 이만큼(m) 안에 다시 꺾으면 한 코너다. */ bridge: 20 } as const;

/** 가드레일 너머에 세우는 표지판(m). */
export const BOARDS = {
  /** 벽에서 바깥으로. */
  out: 1.15,
  /** 판이 마주 보는 곳: 길을 따라 이만큼 앞에서 오는 차. */
  sight: 45,
  /** 이웃한 판 사이(바깥쪽 곡선을 따라). 더 좁으면 멀리서 앞뒤 판이 붙어 보인다. */
  gap: 13,
  /** 한 코너에 세우는 가장 많은 수. */
  most: 12,
} as const;

/** 방호벽 윗면을 따라가는 띠(m): 벽 안쪽 면에서 바깥으로. 벽 가운데에 선 가로등 기둥이 글자면을 뚫지 않게 안쪽 끝에 맞춘다. */
export const RIBBON = { out: 0 } as const;

/**
 * 표지판을 세우지 않는 양 끝(꺾이는 각, 라디안). 짧은 코너는 비율로 줄인다.
 * 끝의 판은 다음 코너 앞에서 반대쪽을 가리키고, 들머리의 벽에 누운 띠는 달려오는 차와 나란해 화살표가 세로줄로 뭉친다.
 */
const TRIM = { enter: (12 * Math.PI) / 180, enterShare: 0.15, leave: (28 * Math.PI) / 180, leaveShare: 0.28 } as const;

export interface SharpCorner {
  /** 진행거리(m). to가 한 바퀴를 넘을 수 있다. */
  from: number;
  to: number;
  /** 가장 급한 곳. */
  apex: number;
  radius: number;
  /** 왼쪽 +1. */
  turn: 1 | -1;
}

export interface SignSpot {
  index: number;
  x: number;
  /** 그 옆 노면의 높이. */
  y: number;
  z: number;
  /** 판의 앞면이 보는 방향(라디안, y축 둘레, 0 = +z). */
  yaw: number;
  /** 화살표가 가리키는 쪽: 앞에서 볼 때 오른쪽 +1. */
  arrow: 1 | -1;
}

export interface RibbonPoint {
  index: number;
  /** 띠를 따라 잰 거리(m). 진행 방향으로 는다. */
  s: number;
  x: number;
  y: number;
  z: number;
  /** 앞면(도로 쪽)이 보는 방향. */
  nx: number;
  nz: number;
}

export function sharpCorners(track: Track): SharpCorner[] {
  const n = track.count;
  const bend = (i: number): number => track.curvature[i % n]!;
  const bent = (i: number): boolean => Math.abs(bend(i)) > 1 / SHARP.straight;
  // 출발선이 코너 안이나 이어진 두 코너 사이에 있어도 한 코너로 세도록, 이어 붙이지 않을 만큼 곧은 자리 다음에서 시작한다.
  let start = 0;
  for (let straight = 0; start < 2 * n && straight * track.spacing <= SHARP.bridge; start++) straight = bent(start) ? 0 : straight + 1;
  start %= n;
  const runs: { from: number; to: number; turn: 1 | -1 }[] = [];
  for (let i = start; i < start + n; i++) {
    if (!bent(i)) continue;
    const turn = bend(i) > 0 ? 1 : -1;
    const last = runs[runs.length - 1];
    if (last && last.turn === turn && (i - last.to) * track.spacing <= SHARP.bridge) last.to = i;
    else runs.push({ from: i, to: i, turn });
  }
  const out: SharpCorner[] = [];
  for (const { from, to, turn } of runs) {
    let angle = 0;
    let apex = from;
    for (let i = from; i <= to; i++) {
      angle += bend(i) * track.spacing;
      if (Math.abs(bend(i)) > Math.abs(bend(apex))) apex = i;
    }
    const radius = 1 / Math.abs(bend(apex));
    if (radius > SHARP.radius || Math.abs(angle) < SHARP.angle) continue;
    out.push({ from: from * track.spacing, to: to * track.spacing, apex: apex * track.spacing, radius, turn });
  }
  return out;
}

/** 코너에서 표지판이 서는 구간(진행거리 m). flat: 벽에 누운 띠(차를 마주 보게 돌려 세우는 판은 들머리부터 선다). */
export function signSpan(track: Track, c: SharpCorner, flat = false): { from: number; to: number } {
  const [first, last] = [Math.round(c.from / track.spacing), Math.round(c.to / track.spacing)];
  const turn = (i: number): number => Math.abs(track.curvature[i % track.count]!) * track.spacing;
  let all = 0;
  for (let i = first; i <= last; i++) all += turn(i);
  const walk = (i: number, step: 1 | -1, want: number): number => {
    for (let a = turn(i); a < want; a += turn(i)) i += step;
    return i * track.spacing;
  };
  return { from: flat ? walk(first, 1, Math.min(TRIM.enter, all * TRIM.enterShare)) : c.from, to: walk(last, -1, Math.min(TRIM.leave, all * TRIM.leaveShare)) };
}

/** 진행거리 s의 바깥쪽 벽에서 out만큼 너머. */
function outside(track: Track, c: SharpCorner, s: number, out: number): Omit<RibbonPoint, 's'> {
  const n = track.count;
  const i = ((Math.round(s / track.spacing) % n) + n) % n;
  const side = -c.turn;
  const l = Math.hypot(track.lx[i]!, track.lz[i]!);
  const [lx, lz] = [track.lx[i]! / l, track.lz[i]! / l];
  const d = side * ((side > 0 ? track.wallLeft[i]! : track.wallRight[i]!) + out);
  return { index: i, x: track.px[i]! + lx * d, y: track.py[i]! + (side * track.halfWidth[i]! * track.ly[i]!) / l, z: track.pz[i]! + lz * d, nx: -side * lx, nz: -side * lz };
}

/** 코너 바깥쪽 벽을 따라 세우는 표지판. 실제 도로의 갈매기표처럼 저마다 달려오는 차를 마주 본다. */
export function planBoards(track: Track, c: SharpCorner): SignSpot[] {
  const n = track.count;
  const { from, to } = signSpan(track, c);
  // 바깥쪽 곡선의 길이로 간격을 정한다(안쪽보다 길다).
  const along: { s: number; d: number }[] = [{ s: from, d: 0 }];
  let prev = outside(track, c, from, BOARDS.out);
  for (let s = from + 1; s <= to; s++) {
    const p = outside(track, c, s, BOARDS.out);
    along.push({ s, d: along[along.length - 1]!.d + Math.hypot(p.x - prev.x, p.z - prev.z) });
    prev = p;
  }
  const length = along[along.length - 1]!.d;
  const count = Math.max(3, Math.min(BOARDS.most, Math.floor(length / BOARDS.gap) + 1));
  return Array.from({ length: count }, (_, k) => {
    const want = (length * k) / (count - 1);
    const s = along.find((a) => a.d >= want - 1e-6)!.s;
    const { index, x, y, z } = outside(track, c, s, BOARDS.out);
    const eye = ((Math.round((index * track.spacing - BOARDS.sight) / track.spacing) % n) + n) % n;
    return { index, x, y, z, yaw: Math.atan2(track.px[eye]! - x, track.pz[eye]! - z), arrow: -c.turn as 1 | -1 };
  });
}

/** 표지판이 서는 구간의 바깥쪽 방호벽 윗면을 따라가는 띠의 점들(1m 남짓마다). */
export function planRibbon(track: Track, c: SharpCorner): RibbonPoint[] {
  const out: RibbonPoint[] = [];
  const { from, to } = signSpan(track, c, true);
  let s = 0;
  for (let at = from; at <= to; at++) {
    const p = outside(track, c, at, RIBBON.out);
    const last = out[out.length - 1];
    if (last) {
      if (last.index === p.index) continue;
      s += Math.hypot(p.x - last.x, p.y - last.y, p.z - last.z);
    }
    out.push({ ...p, s });
  }
  return out;
}
