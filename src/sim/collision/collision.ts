import { clamp } from '../../core/math';
import { DMath } from '../math/detMath';
import type { Track } from '../track/track';
import type { Vehicle } from '../vehicle/vehicle';

/** 충돌 결과. 소리·불꽃·카메라 흔들림 세기에 쓴다. */
export interface Contact {
  /** 법선 충격량(N·s). 0이면 충돌 없음. */
  impulse: number;
  /** 접촉점 미끄러짐 속도(m/s). 벽 긁힘 효과용. */
  slide: number;
  x: number;
  z: number;
  nx: number;
  nz: number;
}

/** DMath.sincos가 채우는 자리(부른 바로 뒤에 읽는다). */
const SC = { sin: 0, cos: 0 };

export function createContact(): Contact {
  return { impulse: 0, slide: 0, x: 0, z: 0, nx: 0, nz: 0 };
}

const WALL_RESTITUTION = 0.3;
const WALL_FRICTION = 0.35;
const CAR_RESTITUTION = 0.25;
const CAR_FRICTION = 0.3;

/** 접촉점 r(차 중심 기준)에 충격량 (jx, jz)를 준다. 요 각속도는 +Y축 오른손 규칙. */
function applyImpulse(v: Vehicle, rx: number, rz: number, jx: number, jz: number): void {
  const p = v.params;
  v.vx += jx / p.mass;
  v.vz += jz / p.mass;
  v.yawRate += (rz * jx - rx * jz) / p.inertiaYaw;
}

/** 차와 트랙 좌우 벽의 충돌. 가장 깊이 박힌 모서리 기준으로 밀어내고 튕긴다. */
export function resolveWalls(v: Vehicle, track: Track, out: Contact): number {
  out.impulse = 0;
  out.slide = 0;
  const q = track.query(v.x, v.y, v.z, v.q, v.q.index);
  const p = v.params;
  const h = DMath.hypot2(q.tx, q.tz) || 1;
  const tlx = q.tz / h;
  const tlz = -q.tx / h;
  const { sin: s, cos: c } = DMath.sincos(v.yaw, SC);
  let depth = 0;
  let rx = 0;
  let rz = 0;
  let side = 0;
  for (const sx of [1, -1]) {
    for (const sy of [1, -1]) {
      const cx = s * p.halfLength * sx + c * p.halfWidth * sy;
      const cz = c * p.halfLength * sx - s * p.halfWidth * sy;
      const lat = q.lateral + cx * tlx + cz * tlz;
      const left = lat - q.wallLeft;
      const right = -q.wallRight - lat;
      if (left > depth) {
        depth = left;
        rx = cx;
        rz = cz;
        side = 1;
      }
      if (right > depth) {
        depth = right;
        rx = cx;
        rz = cz;
        side = -1;
      }
    }
  }
  if (depth <= 0) return 0;

  const nx = -side * tlx;
  const nz = -side * tlz;
  v.x += nx * depth;
  v.z += nz * depth;
  out.x = v.x + rx;
  out.z = v.z + rz;
  out.nx = nx;
  out.nz = nz;

  const tx = -nz;
  const tz = nx;
  const vcx = v.vx + v.yawRate * rz;
  const vcz = v.vz - v.yawRate * rx;
  const vn = vcx * nx + vcz * nz;
  out.slide = Math.abs(vcx * tx + vcz * tz);
  if (vn >= 0) {
    v.refreshSpeed();
    return 0;
  }
  const crossN = rz * nx - rx * nz;
  const j = (-(1 + WALL_RESTITUTION) * vn) / (1 / p.mass + (crossN * crossN) / p.inertiaYaw);
  applyImpulse(v, rx, rz, j * nx, j * nz);

  const vcx2 = v.vx + v.yawRate * rz;
  const vcz2 = v.vz - v.yawRate * rx;
  const vt = vcx2 * tx + vcz2 * tz;
  const crossT = rz * tx - rx * tz;
  const jt = clamp(-vt / (1 / p.mass + (crossT * crossT) / p.inertiaYaw), -WALL_FRICTION * j, WALL_FRICTION * j);
  applyImpulse(v, rx, rz, jt * tx, jt * tz);
  // 마찰이 만든 회전 때문에 접촉점이 다시 벽으로 파고들면 그만큼만 보정한다.
  const vn2 = (v.vx + v.yawRate * rz) * nx + (v.vz - v.yawRate * rx) * nz;
  if (vn2 < 0) {
    const jc = -vn2 / (1 / p.mass + (crossN * crossN) / p.inertiaYaw);
    applyImpulse(v, rx, rz, jc * nx, jc * nz);
  }
  v.refreshSpeed();
  out.impulse = j;
  return j;
}

function corners(v: Vehicle, out: Float64Array): void {
  const p = v.params;
  const { sin: s, cos: c } = DMath.sincos(v.yaw, SC);
  let k = 0;
  for (const sx of [1, -1]) {
    for (const sy of [1, -1]) {
      out[k++] = v.x + s * p.halfLength * sx + c * p.halfWidth * sy;
      out[k++] = v.z + c * p.halfLength * sx - s * p.halfWidth * sy;
    }
  }
}

const ca = new Float64Array(8);
const cb = new Float64Array(8);

/** 두 차의 2D OBB(분리축) 충돌. 겹치면 질량비로 떼어 놓고 충격량을 주고받는다. */
export function resolveCarPair(a: Vehicle, b: Vehicle, out: Contact): number {
  out.impulse = 0;
  out.slide = 0;
  const pa = a.params;
  const pb = b.params;
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const reach = DMath.hypot2(pa.halfLength, pa.halfWidth) + DMath.hypot2(pb.halfLength, pb.halfWidth);
  if (dx * dx + dz * dz > reach * reach || Math.abs(a.y - b.y) > 2.5) return 0;

  const { sin: sa, cos: ka } = DMath.sincos(a.yaw, SC);
  const { sin: sb, cos: kb } = DMath.sincos(b.yaw, SC);
  const axes = [sa, ka, ka, -sa, sb, kb, kb, -sb];
  let best = Infinity;
  let nx = 0;
  let nz = 0;
  let axisOwner = 0;
  for (let i = 0; i < 4; i++) {
    const ux = axes[i * 2]!;
    const uz = axes[i * 2 + 1]!;
    const projA = Math.abs(pa.halfLength * (sa * ux + ka * uz)) + Math.abs(pa.halfWidth * (ka * ux - sa * uz));
    const projB = Math.abs(pb.halfLength * (sb * ux + kb * uz)) + Math.abs(pb.halfWidth * (kb * ux - sb * uz));
    const dist = dx * ux + dz * uz;
    const overlap = projA + projB - Math.abs(dist);
    if (overlap <= 0) return 0;
    if (overlap < best) {
      best = overlap;
      const sign = dist >= 0 ? 1 : -1;
      nx = ux * sign;
      nz = uz * sign;
      axisOwner = i < 2 ? 0 : 1;
    }
  }

  // 접촉점: 상대 상자 안으로 가장 깊이 들어온 꼭짓점
  corners(a, ca);
  corners(b, cb);
  let px = 0;
  let pz = 0;
  if (axisOwner === 0) {
    let min = Infinity;
    for (let i = 0; i < 4; i++) {
      const d = cb[i * 2]! * nx + cb[i * 2 + 1]! * nz;
      if (d < min) {
        min = d;
        px = cb[i * 2]!;
        pz = cb[i * 2 + 1]!;
      }
    }
  } else {
    let max = -Infinity;
    for (let i = 0; i < 4; i++) {
      const d = ca[i * 2]! * nx + ca[i * 2 + 1]! * nz;
      if (d > max) {
        max = d;
        px = ca[i * 2]!;
        pz = ca[i * 2 + 1]!;
      }
    }
  }

  const ima = 1 / pa.mass;
  const imb = 1 / pb.mass;
  const push = best + 0.002;
  a.x -= nx * push * (ima / (ima + imb));
  a.z -= nz * push * (ima / (ima + imb));
  b.x += nx * push * (imb / (ima + imb));
  b.z += nz * push * (imb / (ima + imb));

  const rax = px - a.x;
  const raz = pz - a.z;
  const rbx = px - b.x;
  const rbz = pz - b.z;
  const relX = b.vx + b.yawRate * rbz - (a.vx + a.yawRate * raz);
  const relZ = b.vz - b.yawRate * rbx - (a.vz - a.yawRate * rax);
  const vn = relX * nx + relZ * nz;
  out.x = px;
  out.z = pz;
  out.nx = nx;
  out.nz = nz;
  const tx = -nz;
  const tz = nx;
  out.slide = Math.abs(relX * tx + relZ * tz);
  if (vn >= 0) {
    a.refreshSpeed();
    b.refreshSpeed();
    return 0;
  }
  const crA = raz * nx - rax * nz;
  const crB = rbz * nx - rbx * nz;
  const j = (-(1 + CAR_RESTITUTION) * vn) / (ima + imb + (crA * crA) / pa.inertiaYaw + (crB * crB) / pb.inertiaYaw);
  applyImpulse(a, rax, raz, -j * nx, -j * nz);
  applyImpulse(b, rbx, rbz, j * nx, j * nz);

  const relX2 = b.vx + b.yawRate * rbz - (a.vx + a.yawRate * raz);
  const relZ2 = b.vz - b.yawRate * rbx - (a.vz - a.yawRate * rax);
  const vt = relX2 * tx + relZ2 * tz;
  const ctA = raz * tx - rax * tz;
  const ctB = rbz * tx - rbx * tz;
  const kt = ima + imb + (ctA * ctA) / pa.inertiaYaw + (ctB * ctB) / pb.inertiaYaw;
  const jt = clamp(-vt / kt, -CAR_FRICTION * j, CAR_FRICTION * j);
  applyImpulse(a, rax, raz, -jt * tx, -jt * tz);
  applyImpulse(b, rbx, rbz, jt * tx, jt * tz);
  const vn2 = (b.vx + b.yawRate * rbz - (a.vx + a.yawRate * raz)) * nx + (b.vz - b.yawRate * rbx - (a.vz - a.yawRate * rax)) * nz;
  if (vn2 < 0) {
    const jc = -vn2 / (ima + imb + (crA * crA) / pa.inertiaYaw + (crB * crB) / pb.inertiaYaw);
    applyImpulse(a, rax, raz, -jc * nx, -jc * nz);
    applyImpulse(b, rbx, rbz, jc * nx, jc * nz);
  }

  a.refreshSpeed();
  b.refreshSpeed();
  out.impulse = j;
  return j;
}
