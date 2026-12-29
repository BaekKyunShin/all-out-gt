import { clamp } from '../../core/math';
import { DMath } from '../math/detMath';
import { SIM_STEP } from '../step';
import type { Track } from '../track/track';
import type { Vehicle } from '../vehicle/vehicle';
import { gapBetween } from './outline';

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
/** 벽에 닿는 순간의 마찰. 높이면(0.9) 벽 타기는 다 막지 못하면서, 벽을 보고 선 초보의 차만 벽에 들러붙어 못 나온다. */
const WALL_FRICTION = 0.35;
/**
 * 벽이 옆으로 밀어 준 만큼(m/s) 앞으로 가는 속도를 더 잃는다. 벽은 도는 힘을 얼마든지 대 주므로 값을 치르지 않으면
 * 브레이크를 밟지 않고 벽에 기대 도는 것이 가장 빠르다. 속도만 빼고 차를 돌리지 않는다 → 벽에 닿는 느낌과 빠져나오는 법은 그대로다.
 * 한 번에 빼지 않고 초당 이만큼(m/s)씩 떨어진 뒤까지 뺀다: 한 번에 빼면 벽이 타이어보다 센 브레이크가 되어 코너 앞에서 벽에 박는 것이 다시 이득이다.
 */
const WALL_DRAG_RATE = 20;
/** 이보다 느리면(m/s) 그 비율만큼 덜 잃는다: 벽에 붙은 채 천천히 빠져나오는 차를 붙들지 않게. */
const WALL_DRAG_SPEED = 30;
const CAR_RESTITUTION = 0.25;
const CAR_FRICTION = 0.3;

/** 접촉점 r(차 중심 기준)에 충격량 (jx, jz)를 준다. 요 각속도는 +Y축 오른손 규칙. */
function applyImpulse(v: Vehicle, rx: number, rz: number, jx: number, jz: number): void {
  const p = v.params;
  v.vx += jx / p.mass;
  v.vz += jz / p.mass;
  v.yawRate += (rz * jx - rx * jz) / p.inertiaYaw;
}

/** 벽에 밀린 만큼 남은 것을 한 틱 치른다: 가는 방향은 그대로 두고 속도만 줄인다. */
function dragOut(v: Vehicle): void {
  const pay = Math.min(v.wallDrag, WALL_DRAG_RATE * SIM_STEP), speed = DMath.hypot2(v.vx, v.vz);
  v.wallDrag -= pay;
  const keep = 1 - pay / Math.max(speed, WALL_DRAG_SPEED);
  v.vx *= keep;
  v.vz *= keep;
  v.refreshSpeed();
}

/** 차와 트랙 좌우 벽의 충돌. 가장 깊이 박힌 모서리 기준으로 밀어내고 튕긴다. 차마다 한 틱에 한 번 부른다. */
export function resolveWalls(v: Vehicle, track: Track, out: Contact): number {
  if (v.wallDrag > 0) dragOut(v);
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
  v.wallDrag += j / p.mass;
  v.refreshSpeed();
  out.impulse = j;
  return j;
}

/** 두 차의 충돌: 위에서 본 차체 모양(outline)이 겹치면 질량비로 떼어 놓고 충격량을 주고받는다. */
export function resolveCarPair(a: Vehicle, b: Vehicle, out: Contact): number {
  out.impulse = 0;
  out.slide = 0;
  const pa = a.params;
  const pb = b.params;
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const reach = pa.outline.reach + pb.outline.reach;
  if (dx * dx + dz * dz > reach * reach || Math.abs(a.y - b.y) > 2.5) return 0;
  // 접촉점: 상대 안으로 가장 깊이 들어온 꼭짓점
  const { gap, nx, nz, x: px, z: pz } = gapBetween(a, b, 0);
  if (gap >= 0) return 0;

  const ima = 1 / pa.mass;
  const imb = 1 / pb.mass;
  const push = 0.002 - gap;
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
