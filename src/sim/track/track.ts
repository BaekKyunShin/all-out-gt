import { wrapAngle } from '../../core/math';
import { DMath } from '../math/detMath';
import { ClosedCentripetalCurve, type P3 } from './catmullRom';
import { surfaceCode, type SurfaceId } from './surfaces';

const DEG = Math.PI / 180;

/** 트랙 제어점. 좌표는 미터, y는 고도. */
export interface ControlPoint {
  x: number;
  z: number;
  y?: number;
  /** 도로 전체 폭(m). */
  width?: number;
  /** 뱅크 각(도). 양수 = 왼쪽이 낮아짐(왼쪽 코너용). */
  bank?: number;
  /** 도로 가장자리에서 벽까지 거리(m). */
  runoffLeft?: number;
  runoffRight?: number;
}

export type CurbMode = 'auto' | 'none' | 'both' | 'left' | 'right';

/** 제어점 index 구간 [from, to)에 적용하는 노면·연석 설정. to < from이면 이음매를 넘어간다. */
export interface TrackSection {
  from: number;
  to: number;
  road?: SurfaceId;
  runoffLeft?: SurfaceId;
  runoffRight?: SurfaceId;
  curbs?: CurbMode;
}

export interface TrackLayout {
  points: readonly ControlPoint[];
  defaultWidth: number;
  defaultRunoff?: number;
  defaultRunoffSurface?: SurfaceId;
  sections?: readonly TrackSection[];
  spacing?: number;
}

/** 위치 조회 결과. 매 프레임 재사용해 할당을 피한다. */
export interface TrackQuery {
  index: number;
  s: number;
  /** 중심선 기준 수평 횡오프셋. 양수 = 진행 방향 왼쪽. */
  lateral: number;
  /** 조회 지점의 노면 높이. */
  height: number;
  cx: number;
  cy: number;
  cz: number;
  tx: number;
  ty: number;
  tz: number;
  lx: number;
  ly: number;
  lz: number;
  nx: number;
  ny: number;
  nz: number;
  halfWidth: number;
  wallLeft: number;
  wallRight: number;
  curvature: number;
  bank: number;
}

/** DMath.sincos가 채우는 자리(부른 바로 뒤에 읽는다). */
const SC = { sin: 0, cos: 0 };

export function createTrackQuery(): TrackQuery {
  return {
    index: -1, s: 0, lateral: 0, height: 0,
    cx: 0, cy: 0, cz: 0, tx: 0, ty: 0, tz: 1, lx: 1, ly: 0, lz: 0, nx: 0, ny: 1, nz: 0,
    halfWidth: 0, wallLeft: 0, wallRight: 0, curvature: 0, bank: 0,
  };
}

function scalarAt(values: readonly number[], t: number): number {
  const n = values.length;
  const p = t * n;
  const i = Math.floor(p);
  const w = p - i;
  const v0 = values[(i - 1 + n) % n]!;
  const v1 = values[i % n]!;
  const v2 = values[(i + 1) % n]!;
  const v3 = values[(i + 2) % n]!;
  return 0.5 * (2 * v1 + (-v0 + v2) * w + (2 * v0 - 5 * v1 + 4 * v2 - v3) * w * w + (-v0 + 3 * v1 - 3 * v2 + v3) * w * w * w);
}

const CELL = 24;
const HEIGHT_WEIGHT = 4;

export class Track {
  readonly length: number;
  readonly count: number;
  readonly spacing: number;
  readonly px: Float64Array;
  readonly py: Float64Array;
  readonly pz: Float64Array;
  readonly tx: Float32Array;
  readonly ty: Float32Array;
  readonly tz: Float32Array;
  readonly lx: Float32Array;
  readonly ly: Float32Array;
  readonly lz: Float32Array;
  readonly nx: Float32Array;
  readonly ny: Float32Array;
  readonly nz: Float32Array;
  readonly halfWidth: Float32Array;
  readonly bank: Float32Array;
  readonly curvature: Float32Array;
  readonly wallLeft: Float32Array;
  readonly wallRight: Float32Array;
  /** 샘플이 속한 제어점 구간 위치(제어점 index + 소수). */
  readonly controlParam: Float32Array;
  readonly roadSurface: Uint8Array;
  readonly runoffLeftSurface: Uint8Array;
  readonly runoffRightSurface: Uint8Array;
  readonly curbLeft: Uint8Array;
  readonly curbRight: Uint8Array;
  private readonly grid = new Map<number, number[]>();
  private maxWall = 0;

  constructor(layout: TrackLayout) {
    const pts = layout.points;
    if (pts.length < 4) throw new Error('트랙 제어점은 4개 이상이어야 합니다');
    // 결정론 곡선(three CatmullRomCurve3 centripetal과 같은 식): 만들 때 지은 200칸 호 길이로 대략 길이를 잰 뒤 m당 4칸으로 다시 짓는다
    const curve = new ClosedCentripetalCurve(pts.map((p) => ({ x: p.x, y: p.y ?? 0, z: p.z })));
    const roughLength = curve.length;
    curve.updateLengths(Math.max(400, Math.ceil(roughLength * 4)));
    this.length = curve.length;
    const wanted = layout.spacing ?? 1;
    this.count = Math.max(8, Math.round(this.length / wanted));
    this.spacing = this.length / this.count;

    const n = this.count;
    this.px = new Float64Array(n);
    this.py = new Float64Array(n);
    this.pz = new Float64Array(n);
    this.tx = new Float32Array(n);
    this.ty = new Float32Array(n);
    this.tz = new Float32Array(n);
    this.lx = new Float32Array(n);
    this.ly = new Float32Array(n);
    this.lz = new Float32Array(n);
    this.nx = new Float32Array(n);
    this.ny = new Float32Array(n);
    this.nz = new Float32Array(n);
    this.halfWidth = new Float32Array(n);
    this.bank = new Float32Array(n);
    this.curvature = new Float32Array(n);
    this.wallLeft = new Float32Array(n);
    this.wallRight = new Float32Array(n);
    this.controlParam = new Float32Array(n);
    this.roadSurface = new Uint8Array(n);
    this.runoffLeftSurface = new Uint8Array(n);
    this.runoffRightSurface = new Uint8Array(n);
    this.curbLeft = new Uint8Array(n);
    this.curbRight = new Uint8Array(n);

    const widths = pts.map((p) => p.width ?? layout.defaultWidth);
    const banks = pts.map((p) => (p.bank ?? 0) * DEG);
    const runoff = layout.defaultRunoff ?? 6;
    const runL = pts.map((p) => p.runoffLeft ?? runoff);
    const runR = pts.map((p) => p.runoffRight ?? runoff);

    const pos: P3 = { x: 0, y: 0, z: 0 };
    const tan: P3 = { x: 0, y: 0, z: 0 };
    for (let i = 0; i < n; i++) {
      const t = curve.uToT(i / n);
      this.controlParam[i] = t * pts.length;
      curve.point(t, pos);
      curve.tangent(t, tan); // 이미 단위 벡터(예전 three 코드의 두 번째 normalize는 뺐다)
      this.px[i] = pos.x;
      this.py[i] = pos.y;
      this.pz[i] = pos.z;
      this.tx[i] = tan.x;
      this.ty[i] = tan.y;
      this.tz[i] = tan.z;
      // 수평 왼쪽 = up × T, 무뱅크 법선 n0 = T × L
      const hl = DMath.hypot2(tan.z, tan.x) || 1;
      const lhx = tan.z / hl;
      const lhz = -tan.x / hl;
      const n0x = tan.y * lhz;
      const n0y = tan.z * lhx - tan.x * lhz;
      const n0z = -tan.y * lhx;
      const b = scalarAt(banks, t);
      const { sin: sb, cos: cb } = DMath.sincos(b, SC);
      this.nx[i] = n0x * cb + lhx * sb;
      this.ny[i] = n0y * cb;
      this.nz[i] = n0z * cb + lhz * sb;
      this.lx[i] = lhx * cb - n0x * sb;
      this.ly[i] = -n0y * sb;
      this.lz[i] = lhz * cb - n0z * sb;
      this.bank[i] = b;
      const hw = Math.max(1, scalarAt(widths, t) / 2);
      this.halfWidth[i] = hw;
      this.wallLeft[i] = hw + Math.max(0.5, scalarAt(runL, t));
      this.wallRight[i] = hw + Math.max(0.5, scalarAt(runR, t));
    }

    for (let i = 0; i < n; i++) {
      const a = (i - 1 + n) % n;
      const c = (i + 1) % n;
      const ha = DMath.atan2(this.tx[a]!, this.tz[a]!);
      const hc = DMath.atan2(this.tx[c]!, this.tz[c]!);
      const dist = DMath.hypot2(this.px[c]! - this.px[a]!, this.pz[c]! - this.pz[a]!) || 1e-6;
      this.curvature[i] = wrapAngle(hc - ha) / dist;
    }

    // 헤어핀 안쪽 갓길이 회전 반경보다 넓으면 위치 판정이 꼬이므로 제한한다.
    for (let i = 0; i < n; i++) {
      const k = this.curvature[i]!;
      if (Math.abs(k) < 1e-5) continue;
      const limit = Math.max(this.halfWidth[i]! + 0.5, 0.85 / Math.abs(k));
      if (k > 0) this.wallLeft[i] = Math.min(this.wallLeft[i]!, limit);
      else this.wallRight[i] = Math.min(this.wallRight[i]!, limit);
      this.maxWall = Math.max(this.maxWall, this.wallLeft[i]!, this.wallRight[i]!);
    }
    for (let i = 0; i < n; i++) this.maxWall = Math.max(this.maxWall, this.wallLeft[i]!, this.wallRight[i]!);

    this.applySurfaces(layout);

    for (let i = 0; i < n; i++) {
      const key = this.cellKey(Math.floor(this.px[i]! / CELL), Math.floor(this.pz[i]! / CELL));
      const list = this.grid.get(key);
      if (list) list.push(i);
      else this.grid.set(key, [i]);
    }
  }

  private applySurfaces(layout: TrackLayout): void {
    const n = this.count;
    const runoff = surfaceCode(layout.defaultRunoffSurface ?? 'grass');
    const curbMode: CurbMode[] = new Array<CurbMode>(n).fill('auto');
    this.roadSurface.fill(surfaceCode('asphalt'));
    this.runoffLeftSurface.fill(runoff);
    this.runoffRightSurface.fill(runoff);
    for (const sec of layout.sections ?? []) {
      for (let i = 0; i < n; i++) {
        const c = this.controlParam[i]!;
        const inside = sec.from <= sec.to ? c >= sec.from && c < sec.to : c >= sec.from || c < sec.to;
        if (!inside) continue;
        if (sec.road) this.roadSurface[i] = surfaceCode(sec.road);
        if (sec.runoffLeft) this.runoffLeftSurface[i] = surfaceCode(sec.runoffLeft);
        if (sec.runoffRight) this.runoffRightSurface[i] = surfaceCode(sec.runoffRight);
        if (sec.curbs) curbMode[i] = sec.curbs;
      }
    }

    // 자동 연석: 안쪽은 반경 250m 미만, 바깥쪽은 110m 미만인 코너에 깔고 앞뒤로 늘린다.
    const autoL = new Uint8Array(n);
    const autoR = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      const k = this.curvature[i]!;
      const inner = Math.abs(k) > 1 / 250;
      const outer = Math.abs(k) > 1 / 110;
      if (k > 0) {
        if (inner) autoL[i] = 1;
        if (outer) autoR[i] = 1;
      } else {
        if (inner) autoR[i] = 1;
        if (outer) autoL[i] = 1;
      }
    }
    const grow = 12;
    for (let i = 0; i < n; i++) {
      let l = 0;
      let r = 0;
      for (let o = -grow; o <= grow && !(l && r); o++) {
        const j = (i + o + n) % n;
        l ||= autoL[j]!;
        r ||= autoR[j]!;
      }
      const mode = curbMode[i]!;
      this.curbLeft[i] = mode === 'both' || mode === 'left' ? 1 : mode === 'auto' ? l : 0;
      this.curbRight[i] = mode === 'both' || mode === 'right' ? 1 : mode === 'auto' ? r : 0;
    }
  }

  private cellKey(cx: number, cz: number): number {
    return cx * 73856093 + cz * 19349663;
  }

  private dist2(i: number, x: number, z: number): number {
    const dx = x - this.px[i]!;
    const dz = z - this.pz[i]!;
    return dx * dx + dz * dz;
  }

  private localSearch(x: number, z: number, hint: number): number {
    const n = this.count;
    let i = ((hint % n) + n) % n;
    let d = this.dist2(i, x, z);
    for (let iter = 0; iter < 512; iter++) {
      const ip = (i + 1) % n;
      const im = (i - 1 + n) % n;
      const dp = this.dist2(ip, x, z);
      const dm = this.dist2(im, x, z);
      if (dp < d && dp <= dm) {
        i = ip;
        d = dp;
      } else if (dm < d) {
        i = im;
        d = dm;
      } else break;
    }
    return i;
  }

  private globalSearch(x: number, y: number, z: number): number {
    const cx = Math.floor(x / CELL);
    const cz = Math.floor(z / CELL);
    let best = -1;
    let bestScore = Infinity;
    for (let ox = -1; ox <= 1; ox++) {
      for (let oz = -1; oz <= 1; oz++) {
        const list = this.grid.get(this.cellKey(cx + ox, cz + oz));
        if (!list) continue;
        for (const i of list) {
          const dy = (y - this.py[i]!) * HEIGHT_WEIGHT;
          const score = this.dist2(i, x, z) + dy * dy;
          if (score < bestScore) {
            bestScore = score;
            best = i;
          }
        }
      }
    }
    if (best >= 0) return best;
    for (let i = 0; i < this.count; i++) {
      const dy = (y - this.py[i]!) * HEIGHT_WEIGHT;
      const score = this.dist2(i, x, z) + dy * dy;
      if (score < bestScore) {
        bestScore = score;
        best = i;
      }
    }
    return best;
  }

  /** 월드 좌표를 트랙 좌표(진행거리·횡오프셋·노면 높이)로 바꾼다. hint는 직전 index. */
  query(x: number, y: number, z: number, out: TrackQuery, hint = -1): TrackQuery {
    const n = this.count;
    let i: number;
    if (hint >= 0) {
      i = this.localSearch(x, z, hint);
      const far = this.maxWall + 25;
      if (this.dist2(i, x, z) > far * far) i = this.globalSearch(x, y, z);
    } else {
      i = this.globalSearch(x, y, z);
    }

    // 앞뒤 두 선분 중 더 가까운 쪽에 수평 투영
    let a = i;
    let t = 0;
    let bestD = Infinity;
    for (const start of [(i - 1 + n) % n, i]) {
      const b = (start + 1) % n;
      const ax = this.px[start]!;
      const az = this.pz[start]!;
      const ex = this.px[b]! - ax;
      const ez = this.pz[b]! - az;
      const len2 = ex * ex + ez * ez || 1e-9;
      let u = ((x - ax) * ex + (z - az) * ez) / len2;
      u = u < 0 ? 0 : u > 1 ? 1 : u;
      const qx = ax + ex * u - x;
      const qz = az + ez * u - z;
      const d = qx * qx + qz * qz;
      if (d < bestD) {
        bestD = d;
        a = start;
        t = u;
      }
    }
    const b = (a + 1) % n;
    const lerp = (arr: Float32Array | Float64Array): number => arr[a]! + (arr[b]! - arr[a]!) * t;

    out.index = a;
    out.s = ((a + t) * this.spacing) % this.length;
    out.cx = lerp(this.px);
    out.cy = lerp(this.py);
    out.cz = lerp(this.pz);
    let tx = lerp(this.tx);
    let ty = lerp(this.ty);
    let tz = lerp(this.tz);
    const tl = DMath.hypot3(tx, ty, tz) || 1;
    tx /= tl;
    ty /= tl;
    tz /= tl;
    out.tx = tx;
    out.ty = ty;
    out.tz = tz;
    out.lx = lerp(this.lx);
    out.ly = lerp(this.ly);
    out.lz = lerp(this.lz);
    out.nx = lerp(this.nx);
    out.ny = lerp(this.ny);
    out.nz = lerp(this.nz);
    out.halfWidth = lerp(this.halfWidth);
    out.wallLeft = lerp(this.wallLeft);
    out.wallRight = lerp(this.wallRight);
    out.curvature = lerp(this.curvature);
    out.bank = lerp(this.bank);

    const hl = DMath.hypot2(tz, tx) || 1;
    out.lateral = (x - out.cx) * (tz / hl) + (z - out.cz) * (-tx / hl);
    const lh = DMath.hypot2(out.lx, out.lz) || 1;
    const slope = out.ly / lh;
    const hw = out.halfWidth;
    const d = out.lateral > hw ? hw : out.lateral < -hw ? -hw : out.lateral;
    out.height = out.cy + d * slope;
    if (Math.abs(out.lateral) > hw) {
      // 도로 밖 갓길은 뱅크 없는 평면: n0 = n·cos b − l·sin b
      const { sin: sb, cos: cb } = DMath.sincos(out.bank, SC);
      const nx = out.nx * cb - out.lx * sb;
      const ny = out.ny * cb - out.ly * sb;
      const nz = out.nz * cb - out.lz * sb;
      out.nx = nx;
      out.ny = ny;
      out.nz = nz;
    }
    return out;
  }
}

export function buildTrack(layout: TrackLayout): Track {
  return new Track(layout);
}
