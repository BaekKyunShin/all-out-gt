import type { TrackDef } from '../../data/tracks/types';
import { DMath } from '../math/detMath';
import type { Track } from '../track/track';
import { GRAVITY } from '../vehicle/params';

export interface RacingLineOptions {
  /** 도로 가장자리에서 띄울 거리(m, 차 반폭 포함). */
  margin: number;
  /** 코너에서 쓸 횡가속도(m/s²). */
  lateralAccel: number;
  /** 제동 감속도(m/s²). */
  brakeAccel: number;
  /** 최고속도(m/s). */
  topSpeed: number;
  /** 고무줄 다듬기 반복 횟수. */
  iterations?: number;
  /** 언덕 꼭대기에서 차가 가벼워지는 만큼 미리 줄인다. */
  crests?: boolean;
}

/** 레이스의 상대 차(혼자 · 친구 방)가 따라 달리는 주행선. */
export const RIVAL_LINE: RacingLineOptions = { margin: 1.5, lateralAccel: 10, brakeAccel: 9, topSpeed: 90 };

export interface RacingLine {
  /** 샘플마다 중앙선에서 왼쪽(+)으로 옮긴 거리(m). */
  offset: Float32Array;
  /** 주행선의 곡률(1/m, 부호 = 왼쪽 회전 +). */
  curvature: Float32Array;
  /** 목표 속도(m/s): 코너 한계 + 뒤에서 앞으로 이어지는 제동 한계. */
  speed: Float32Array;
  /** 언덕 꼭대기의 세로 곡률(1/m, 꼭대기가 아니면 0). crests를 켰을 때만 있다. */
  crest?: Float32Array;
}

/** 레이스의 상대 차가 그 서킷에서 따라 달리는 주행선. */
export function rivalLine(track: Track, { crests }: Pick<TrackDef, 'crests'>): RacingLine {
  return buildRacingLine(track, { ...RIVAL_LINE, crests });
}

/** 세 점을 지나는 원의 부호 있는 곡률(왼쪽 회전 +). */
function curvature3(ax: number, az: number, bx: number, bz: number, cx: number, cz: number): number {
  const abx = bx - ax;
  const abz = bz - az;
  const bcx = cx - bx;
  const bcz = cz - bz;
  const acx = cx - ax;
  const acz = cz - az;
  const cross = abx * bcz - abz * bcx;
  const den = DMath.hypot2(abx, abz) * DMath.hypot2(bcx, bcz) * DMath.hypot2(acx, acz);
  // 좌표계: 전방 (sin, cos), 왼쪽 (cos, −sin) → x-z 평면에서 시계 방향이 왼쪽 회전
  return den > 1e-9 ? (-2 * cross) / den : 0;
}

/**
 * 레이싱 라인(K1999식 곡률 최소화): 듬성듬성한 점마다 "앞뒤 점의 곡률 평균"이 되도록 옆으로 옮기고
 * 도로 폭으로 자르기를 큰 간격 → 작은 간격 순으로 반복한다. 그 뒤 모든 샘플로 보간하고 곡률·목표 속도를 계산한다.
 */
export function buildRacingLine(track: Track, opts: RacingLineOptions): RacingLine {
  const n = track.count;
  const step = Math.max(1, Math.round(4 / track.spacing));
  const m = Math.floor(n / step);
  const idx = Array.from({ length: m }, (_, k) => k * step);
  const off = new Float64Array(m);
  const lim = idx.map((i) => Math.max(0, track.halfWidth[i]! - opts.margin));
  const iterations = opts.iterations ?? 60;
  const px = (k: number, o = off[k]!) => track.px[idx[k]!]! + track.lx[idx[k]!]! * o;
  const pz = (k: number, o = off[k]!) => track.pz[idx[k]!]! + track.lz[idx[k]!]! * o;
  const wrap = (k: number) => ((k % m) + m) % m;
  const curvAt = (a: number, k: number, b: number, o = off[k]!) => curvature3(px(a), pz(a), px(k, o), pz(k, o), px(b), pz(b));
  for (const gap of [16, 8, 4, 2, 1]) {
    for (let it = 0; it < iterations; it++) {
      for (let k = 0; k < m; k++) {
        const a = wrap(k - gap);
        const b = wrap(k + gap);
        const target = (curvAt(wrap(k - 2 * gap), a, k) + curvAt(k, b, wrap(k + 2 * gap))) / 2;
        const c0 = curvAt(a, k, b);
        const c1 = curvAt(a, k, b, off[k]! + 0.05);
        const slope = (c1 - c0) / 0.05;
        if (Math.abs(slope) < 1e-9) continue;
        const next = off[k]! + ((target - c0) / slope) * 0.7;
        off[k] = Math.max(-lim[k]!, Math.min(lim[k]!, next));
      }
    }
  }

  // 모든 샘플로 매끄럽게 보간(Catmull-Rom: 점마다 꺾이지 않게)
  const offset = new Float32Array(n);
  const last = idx[m - 1]!;
  for (let i = 0; i < n; i++) {
    const k1 = Math.min(m - 1, Math.floor(i / step));
    const k2 = (k1 + 1) % m;
    const span = k2 === 0 ? n - last : step;
    const t = Math.min(1, (i - idx[k1]!) / span);
    const p0 = off[(k1 - 1 + m) % m]!;
    const p1 = off[k1]!;
    const p2 = off[k2]!;
    const p3 = off[(k1 + 2) % m]!;
    const t2 = t * t;
    const o = 0.5 * (2 * p1 + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (-p0 + 3 * p1 - 3 * p2 + p3) * t2 * t);
    offset[i] = Math.max(-(track.halfWidth[i]! - opts.margin), Math.min(track.halfWidth[i]! - opts.margin, o));
  }

  // 곡률: 앞뒤로 몇 m 떨어진 점으로 계산(샘플 잡음 방지)
  const curvature = new Float32Array(n);
  const reachK = Math.max(1, Math.round(8 / track.spacing));
  const lx = (i: number) => track.px[i]! + track.lx[i]! * offset[i]!;
  const lz = (i: number) => track.pz[i]! + track.lz[i]! * offset[i]!;
  for (let i = 0; i < n; i++) {
    const a = (i - reachK + n) % n;
    const b = (i + reachK) % n;
    curvature[i] = curvature3(lx(a), lz(a), lx(i), lz(i), lx(b), lz(b));
  }

  if (!opts.crests) return { offset, curvature, speed: speedProfile(track, curvature, opts) };
  const crest = crestCurvature(track);
  return { offset, curvature, speed: speedProfile(track, curvature, { ...opts, crest }), crest };
}

/** 언덕 꼭대기의 세로 곡률(1/m): 앞뒤 12m로 잰다(차 두어 대 길이 — 짧은 물결은 서스펜션이 삼킨다). */
function crestCurvature(track: Track): Float32Array {
  const n = track.count;
  const w = Math.round(12 / track.spacing);
  const run = w * track.spacing;
  return Float32Array.from({ length: n }, (_, i) => Math.max(0, (2 * track.py[i]! - track.py[(i + w) % n]! - track.py[(i - w + n) % n]!) / (run * run)));
}

/** 꼭대기에서도 이만큼은 바닥을 누른다고 본다(바퀴가 뜨는 속도에서 제동이 0이 되지 않게). */
const LEAST_LOAD = 0.25;

/**
 * 곡률 → 목표 속도: 코너 한계(√(a/κ))를 구하고 뒤에서 앞으로 제동 한계를 이어 붙인다(한 바퀴를 두 번 돌아 이음매도 맞춘다).
 * crest(언덕 꼭대기의 세로 곡률)가 있으면 바퀴가 v² × 곡률만큼 가벼워지는 것을 친다: 옆으로 버티는 힘도 멈추는 힘도 그만큼 준다.
 */
export function speedProfile(track: Track, curvature: Float32Array, opts: Pick<RacingLineOptions, 'lateralAccel' | 'brakeAccel' | 'topSpeed'> & Pick<RacingLine, 'crest'>): Float32Array {
  const n = track.count;
  const { crest } = opts;
  const speed = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const k = Math.abs(curvature[i]!) + (crest ? (opts.lateralAccel * crest[i]!) / GRAVITY : 0);
    speed[i] = Math.min(opts.topSpeed, Math.sqrt(opts.lateralAccel / Math.max(k, 1e-6)));
  }
  for (let pass = 0; pass < 2; pass++) {
    for (let i = n - 1; i >= 0; i--) {
      const j = (i + 1) % n;
      const load = crest ? Math.max(LEAST_LOAD, 1 - (speed[j]! * speed[j]! * crest[i]!) / GRAVITY) : 1;
      const reach = Math.sqrt(speed[j]! * speed[j]! + 2 * opts.brakeAccel * load * track.spacing);
      if (speed[i]! > reach) speed[i] = reach;
    }
  }
  return speed;
}

/** 샘플 i의 주행선 위 점(월드 x, z). */
export function linePoint(track: Track, line: RacingLine, i: number): { x: number; z: number } {
  return { x: track.px[i]! + track.lx[i]! * line.offset[i]!, z: track.pz[i]! + track.lz[i]! * line.offset[i]! };
}
