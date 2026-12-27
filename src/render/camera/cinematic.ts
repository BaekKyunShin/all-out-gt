import { clamp, lerp, smoothstep } from '../../core/math';
import type { Weather } from '../../data/conditions';
import type { IntroAerial } from '../../data/tracks/types';

/**
 * 연출 카메라 경로(순수 계산). 렌더 쪽에서 position·look·fov·roll을 THREE 카메라에 적용한다.
 * - 출발 전 시네마틱: 드론 샷(그리드·관중석·도시) → 컷 → 플레이어 차 낮은 각도 영웅 샷 → 차 옆을 돌아 추적 카메라로 이어 붙이기.
 * - 결승: 차 주위를 천천히 도는 회전 카메라.
 */

export interface V3 {
  x: number;
  y: number;
  z: number;
}

export interface CamPose {
  position: V3;
  look: V3;
  /** 세로 화각(도). */
  fov: number;
  /** 시선 축 둘레 기울기(rad). */
  roll: number;
}

/** 차 위치(노면 높이)와 방향(yaw: 전방 = (sin, cos)). */
export interface CarPose {
  x: number;
  y: number;
  z: number;
  yaw: number;
}

/** 출발선 가운데 노면 점과 진행 방향(수평 단위벡터). 왼쪽 = (fz, −fx). */
export interface StartLine {
  x: number;
  y: number;
  z: number;
  fx: number;
  fz: number;
}

/** 장면 길이(초). */
export const INTRO = { drone: 2.4, hero: 1.3, swing: 1.8 } as const;
export const INTRO_DURATION = INTRO.drone + INTRO.hero + INTRO.swing;

/** 트랙별 첫 항공 컷(TrackDef.introAerial) 길이(초): 컷 뒤에 드론 샷부터 그대로 이어진다. */
export const AERIAL = { duration: 3.4 } as const;

/** 이 날씨에 넣을 항공 컷(없으면 드론 샷부터). */
export function aerialIn(aerial: IntroAerial | undefined, weather: Weather): IntroAerial | undefined {
  return aerial?.blind?.includes(weather) ? undefined : aerial;
}

/** 시네마틱 전체 길이: 항공 컷이 있으면 그만큼 길다. */
export function introDuration(aerial?: IntroAerial): number {
  return INTRO_DURATION + (aerial ? AERIAL.duration : 0);
}

/** 항공 컷 동안 그림자를 맞출 자리: 보는 곳, 낮게 나는 컷이면 카메라 밑의 땅. */
export function aerialShade<T extends V3>({ position, look }: CamPose, { low }: IntroAerial, out: T): T {
  const at = low === undefined ? look : position;
  out.x = at.x;
  out.y = at.y - (low ?? 0);
  out.z = at.z;
  return out;
}

export type IntroShot = 'aerial' | 'drone' | 'hero' | 'swing';

export function introShot(t: number, aerial?: IntroAerial): IntroShot {
  if (aerial) {
    if (t < AERIAL.duration) return 'aerial';
    t -= AERIAL.duration;
  }
  if (t < INTRO.drone) return 'drone';
  if (t < INTRO.drone + INTRO.hero) return 'hero';
  return 'swing';
}

/**
 * 출발선 기준(along = 진행 방향, left = 왼쪽, up = 높이) 드론 경로: 그리드 뒤쪽 위에서 차들을 내려다보다가
 * 내려오며 고개를 들어 출발 게이트·관중석·도시 거리를 드러낸다.
 * 시야 위쪽 끝을 지평선 근처 아래로 두면 먼 도시 전체가 그려지지 않아 그리기 예산(출발선 추적 카메라와 비슷)을 지킨다.
 */
const DRONE = {
  from: { along: -62, left: -2, up: 32 },
  to: { along: -58, left: 10, up: 18 },
  lookFrom: { along: -42, left: -2, up: 0 },
  lookTo: { along: -14, left: -2, up: 3 },
  fov: [46, 40] as const,
  roll: [-0.06, -0.01] as const,
};

/**
 * 차 기준 극좌표(angle: 전방에서 왼쪽으로 rad, radius: 수평 거리, height: 노면 위).
 * 낮은 앞 대각선에서 망원으로 차 전체를 잡고(코를 겨눔) 옆으로 천천히 미끄러진다.
 */
const HERO = {
  angle: [26 * (Math.PI / 180), 46 * (Math.PI / 180)] as const,
  radius: [6.3, 6.0] as const,
  height: [0.36, 0.44] as const,
  /** 차 기준 바라보는 점(앞 +, 높이). */
  lookAhead: [0.9, 0.6] as const,
  lookUp: [0.5, 0.56] as const,
  fov: [29, 31] as const,
};

/**
 * 결승 회전 카메라: 차 왼쪽(피트 벽 쪽)에서만 돈다. 결승 뒤 차는 왼쪽으로 비켜 서므로
 * 뒤따라오는 차들은 차 너머(관중석 앞)로 지나가 카메라를 가리지 않는다.
 */
export const FINISH_CAM = {
  radius: 6.2,
  height: 1.0,
  /** 시작 각(차 전방에서 왼쪽으로, rad): 왼쪽 앞 대각선. */
  startAngle: 35 * (Math.PI / 180),
  /** sweepTime초 동안 점점 느려지며 sweep만큼 돌고(왼쪽 뒤 대각선) 멈춘다. */
  sweep: 115 * (Math.PI / 180),
  sweepTime: 9,
  lookUp: 0.6,
  fov: [40, 46] as const,
  /**
   * 결과표(화면 오른쪽)가 뜰 즈음 시선을 오른쪽으로 옮겨 차를 화면 왼쪽 1/3에 둔다.
   * from~to초 사이에 거리 × ratio만큼(약 18도) 옮긴다.
   */
  frameShift: { from: 2.2, to: 3.4, ratio: 0.33 },
} as const;

export function newPose(): CamPose {
  return { position: { x: 0, y: 0, z: 0 }, look: { x: 0, y: 0, z: 1 }, fov: 60, roll: 0 };
}

function easeOutQuad(s: number): number {
  return 1 - (1 - s) * (1 - s);
}

function smootherstep(s: number): number {
  return s * s * s * (s * (s * 6 - 15) + 10);
}

/** 0→1 진행 곡선: 시작 기울기 m0(정규화), 끝 기울기 0(에르미트 3차). */
function hermite01(u: number, m0: number): number {
  const u2 = u * u;
  const u3 = u2 * u;
  return m0 * (u3 - 2 * u2 + u) + (-2 * u3 + 3 * u2);
}

function setLine(out: V3, line: StartLine, along: number, left: number, up: number): void {
  out.x = line.x + line.fx * along + line.fz * left;
  out.y = line.y + up;
  out.z = line.z + line.fz * along - line.fx * left;
}

/** 차 기준 극좌표 → 월드. */
function setPolar(out: V3, car: CarPose, angle: number, radius: number, height: number): void {
  const fx = Math.sin(car.yaw);
  const fz = Math.cos(car.yaw);
  const c = Math.cos(angle) * radius;
  const s = Math.sin(angle) * radius;
  // 왼쪽 = (cos yaw, −sin yaw) = (fz, −fx)
  out.x = car.x + fx * c + fz * s;
  out.y = car.y + height;
  out.z = car.z + fz * c - fx * s;
}

function setCarLocal(out: V3, car: CarPose, ahead: number, up: number): void {
  out.x = car.x + Math.sin(car.yaw) * ahead;
  out.y = car.y + up;
  out.z = car.z + Math.cos(car.yaw) * ahead;
}

function copyPose(out: CamPose, p: CamPose): CamPose {
  out.position.x = p.position.x;
  out.position.y = p.position.y;
  out.position.z = p.position.z;
  out.look.x = p.look.x;
  out.look.y = p.look.y;
  out.look.z = p.look.z;
  out.fov = p.fov;
  out.roll = p.roll;
  return out;
}

const heroEndLook: V3 = { x: 0, y: 0, z: 0 };

function setV(out: V3, a: readonly [number, number, number], b: readonly [number, number, number], u: number): void {
  out.x = lerp(a[0], b[0], u);
  out.y = lerp(a[1], b[1], u);
  out.z = lerp(a[2], b[2], u);
}

/**
 * 출발 전 시네마틱 t초의 카메라. chase = 지금 추적 카메라 자세(끝나는 순간 정확히 이 자세가 된다).
 * aerial(트랙별 첫 항공 컷)이 있으면 맨 앞 AERIAL.duration초는 그 컷이고, 그 뒤는 같은 시네마틱이 그만큼 늦게 이어진다.
 * 결과는 out에 쓰고 돌려준다(매 프레임 할당 없음).
 */
export function introPose(t: number, line: StartLine, car: CarPose, chase: CamPose, out: CamPose, aerial?: IntroAerial): CamPose {
  if (aerial) {
    if (t < AERIAL.duration) {
      // 천천히 흘러가는 항공 컷: 처음엔 이미 움직이고 있다가(컷으로 들어옴) 끝에서 조금 늦춘다.
      const u = 1 - (1 - t / AERIAL.duration) ** 1.6;
      setV(out.position, aerial.from, aerial.to, u);
      setV(out.look, aerial.lookFrom, aerial.lookTo, u);
      out.fov = lerp(aerial.fov[0], aerial.fov[1], u);
      out.roll = 0;
      return out;
    }
    t -= AERIAL.duration;
  }
  if (t >= INTRO_DURATION) return copyPose(out, chase);
  if (t < INTRO.drone) {
    const u = easeOutQuad(clamp(t / INTRO.drone, 0, 1));
    const a = DRONE.from;
    const b = DRONE.to;
    setLine(out.position, line, lerp(a.along, b.along, u), lerp(a.left, b.left, u), lerp(a.up, b.up, u));
    const la = DRONE.lookFrom;
    const lb = DRONE.lookTo;
    setLine(out.look, line, lerp(la.along, lb.along, u), lerp(la.left, lb.left, u), lerp(la.up, lb.up, u));
    out.fov = lerp(DRONE.fov[0], DRONE.fov[1], u);
    out.roll = lerp(DRONE.roll[0], DRONE.roll[1], u);
    return out;
  }
  if (t < INTRO.drone + INTRO.hero) {
    // 천천히 미끄러지는 낮은 영웅 샷(일정한 빠르기: 이어지는 회전과 속도가 맞물린다).
    const u = (t - INTRO.drone) / INTRO.hero;
    setPolar(out.position, car, lerp(HERO.angle[0], HERO.angle[1], u), lerp(HERO.radius[0], HERO.radius[1], u), lerp(HERO.height[0], HERO.height[1], u));
    setCarLocal(out.look, car, lerp(HERO.lookAhead[0], HERO.lookAhead[1], u), lerp(HERO.lookUp[0], HERO.lookUp[1], u));
    out.fov = lerp(HERO.fov[0], HERO.fov[1], u);
    out.roll = 0;
    return out;
  }
  // 차 옆을 돌아 뒤로: 추적 카메라 자세를 차 기준 극좌표로 바꿔 각·거리·높이를 함께 옮긴다.
  const u = clamp((t - INTRO.drone - INTRO.hero) / INTRO.swing, 0, 1);
  const fx = Math.sin(car.yaw);
  const fz = Math.cos(car.yaw);
  const rx = chase.position.x - car.x;
  const rz = chase.position.z - car.z;
  const a1 = HERO.angle[1];
  let aEnd = Math.atan2(rx * fz - rz * fx, rx * fx + rz * fz);
  // 왼쪽으로 돌아 뒤로 간다(각이 늘어나는 쪽). 차 앞을 가로지르지 않는다.
  while (aEnd < a1) aEnd += Math.PI * 2;
  const rEnd = Math.hypot(rx, rz);
  const hEnd = chase.position.y - car.y;
  // 영웅 샷의 회전 빠르기를 이어받아 출발하고, 추적 카메라 자리에서 멈춘다.
  const heroRate = ((HERO.angle[1] - HERO.angle[0]) / INTRO.hero) * INTRO.swing;
  const span = Math.max(1e-6, aEnd - a1);
  const q = hermite01(u, Math.min(1.2, heroRate / span));
  const e = smootherstep(u);
  setPolar(out.position, car, a1 + span * q, lerp(HERO.radius[1], rEnd, q), lerp(HERO.height[1], hEnd, e));
  // 시선은 늦게 옮긴다(e²): 도는 앞 절반 동안 차가 화면 가운데에 머문다.
  setCarLocal(heroEndLook, car, HERO.lookAhead[1], HERO.lookUp[1]);
  const w = e * e;
  out.look.x = lerp(heroEndLook.x, chase.look.x, w);
  out.look.y = lerp(heroEndLook.y, chase.look.y, w);
  out.look.z = lerp(heroEndLook.z, chase.look.z, w);
  out.fov = lerp(HERO.fov[1], chase.fov, e);
  out.roll = lerp(0, chase.roll, e);
  return out;
}

/** 결승 통과 t초(실제 시간) 뒤 회전 카메라: 왼쪽 앞 대각선 낮은 곳에서 시작해 옆으로 돌며 조금씩 물러나 높아지고, 왼쪽 뒤 대각선에서 멈춘다. */
export function finishPose(t: number, car: CarPose, out: CamPose): CamPose {
  const k = smoothstep(0, 6, t);
  const radius = FINISH_CAM.radius * (1 + 0.25 * k);
  const height = FINISH_CAM.height + 0.9 * k;
  const sweep = FINISH_CAM.sweep * easeOutQuad(clamp(t / FINISH_CAM.sweepTime, 0, 1));
  setPolar(out.position, car, FINISH_CAM.startAngle + sweep, radius, height);
  setCarLocal(out.look, car, 0, FINISH_CAM.lookUp);
  // 결과표 자리 비우기: 시선을 카메라 오른쪽으로 옮겨 차가 화면 왼쪽에 오게 한다.
  const fs = FINISH_CAM.frameShift;
  const shift = smoothstep(fs.from, fs.to, t);
  if (shift > 0) {
    // 시선 방향 (dx, dz)의 오른쪽 = (−dz, dx). 길이가 곧 거리라 ratio를 곱하면 각이 일정하다.
    const dx = out.look.x - out.position.x;
    const dz = out.look.z - out.position.z;
    out.look.x -= dz * fs.ratio * shift;
    out.look.z += dx * fs.ratio * shift;
  }
  out.fov = lerp(FINISH_CAM.fov[0], FINISH_CAM.fov[1], k);
  out.roll = 0;
  return out;
}
