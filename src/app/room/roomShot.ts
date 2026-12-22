import { DEG, TAU, clamp } from '../../core/math';
import type { StageCar } from '../menuStage';

/**
 * 친구 방 대기실의 카메라 구도(순수 계산): 출발 자리에 선 모두를 목록 오른쪽에 담는다. 몇 명이든 맨 왼쪽 차는 목록을 비켜 서고 오른쪽 끝은 조금 비운다.
 * 좌표: 앞줄의 도로 가운데 노면이 원점, 앞(ahead) · 왼쪽(left) · 위(up).
 * 메뉴의 다른 구도와 달리 카메라가 줄의 오른쪽 앞에 선다(사용자가 확정한 시안) — 목록 쪽인 화면 왼쪽이 트랙이 멀어지는 조용한 곳이 된다.
 */

/** 대기실에 선 차 하나. ahead · left는 차 원점의 자리다. */
export interface PartyCar extends StageCar {
  ahead: number;
  left: number;
  ai: boolean;
}

/** 카메라: 자리 · 보는 방향(yaw = 앞 0에서 왼쪽으로 +, pitch = 위로 +, rad) · 세로 화각(도). */
export interface Eye {
  ahead: number;
  left: number;
  up: number;
  yaw: number;
  pitch: number;
  fov: number;
}

export const newEye = (): Eye => ({ ahead: 0, left: 0, up: 1, yaw: Math.PI, pitch: 0, fov: 30 });

interface Shot {
  /** 줄 앞에서 오른쪽으로 비켜선 각(도). */
  azimuth: number;
  /** 노면 위 높이(m). */
  height: number;
  /** 4:3 화면의 세로 화각(도). 가로 화각을 이 값으로 고정해, 화면비가 달라도 가로 구도가 같다. */
  lens: number;
}

/** 앞줄에 선 사람 수(1~4)마다, 뒤에 아무도 없을 때: 차 높이의 낮은 시점. */
const ROW: readonly Shot[] = [
  { azimuth: 36, height: 1.25, lens: 36 },
  { azimuth: 25, height: 1.25, lens: 42 },
  { azimuth: 22, height: 1.25, lens: 42 },
  { azimuth: 20, height: 1.25, lens: 42 },
];
/**
 * 뒤에 줄이 있으면 앞줄 지붕 너머로 보이게 올라간다: 비켜선 각 · 뒤에 선 AI가 가장 적을 때의 높이 · AI 한 대마다 더 올라가는 만큼.
 * 차마다 70% 넘게 보이는 낮은 높이를 차 열두 종으로 훑어 찾은 값이다(roomShot.test.ts가 지킨다). 앞줄 사람 수(1~4)마다.
 */
const WITH_AI = [
  { azimuth: 16, height: 2.7, rise: 0.15 },
  { azimuth: 16, height: 2.75, rise: 0.2 },
  { azimuth: 14, height: 4.4, rise: 0.36 },
  { azimuth: 14, height: 4.05, rise: 0.46 },
] as const;
/** 사람이 둘째 줄까지 선다. 둘째 줄이 셋부터는 앞줄 틈으로 볼 자리가 없어 더 높다. */
const TWO_ROWS = { azimuth: 20, height: 5.4, rise: 0.15 } as const;
const FULL = { azimuth: 22, height: 6, rise: 0.15 } as const;
/** 뒤에 줄이 있을 때의 렌즈. 좁은 렌즈로 멀리서 내려다보면 장난감처럼 보인다: 넓은 렌즈로 앞줄에 다가선다. */
const ROWS_LENS = 66;
/** 좁은 창에서는 차가 모인 폭이 작아 앞줄이 뒷줄을 더 가린다: 이만큼(m) 더 오른다. */
const NARROW = { below: 1.5, lift: 1 } as const;

const FRAME = {
  /** 맨 왼쪽 차가 시작하는 곳과 맨 오른쪽 차가 끝나는 곳(화면 폭 비율). */
  x0: 0.455, x1: 0.962,
  /** 좁은 창에서 목록 끝과 차 사이. */
  gap: 0.028,
  /** 차들의 가운데가 화면 가운데에서 내려온 만큼(16:9). 하늘과 건물이 위에 남는다. */
  drop: 0.115,
  /** 차들이 차지할 수 있는 높이. 옆으로 긴 창에서 한 대가 위아래로 넘치지 않게. */
  tall: 0.48,
} as const;
/** 숨쉬기: 방위각 ±(도) · 주기(초) · 달리 인 폭(물러났을 때 이만큼 작다). */
const BREATH = { sway: 0.8, period: 34, dolly: 0.03 } as const;
/** 출발 갠트리(앞줄의 26m 앞)를 넘어가지 않게 이보다 앞에 서지 않는다(m). 모자라면 화각을 넓힌다. */
const MAX_AHEAD = 21.5;
const MAX_LENS = 74;
/** 가장 앞 차의 원점에서 카메라까지 적어도(m). */
const MIN_GAP = 4.2;
/** 차 상자의 여유(m): 거울 · 날개. */
const PAD = 0.1;
/** 초점: 사람 차의 끝에서 이만큼(m) 더 간 데부터 흐려진다. */
const FAR_MARGIN = 0.6;

/** 대기실의 목록이 끝나는 곳(화면 폭 비율). screens/room.css의 --col-w와 tokens.css의 --u · --safe-x를 옮긴 것이라 CSS를 바꾸면 여기도 바꾼다. */
export function listEdge(width: number, height: number): number {
  const u = clamp(Math.min(0.000521 * width, 0.000926 * height), 0.75, 2);
  const left = 96 * u;
  return (left + Math.max(440, Math.min(600 * u, 0.42 * width - left))) / width;
}

export interface Projected {
  x: number;
  y: number;
  /** 카메라가 보는 쪽으로의 거리(m). */
  depth: number;
}

/** 점의 화면 자리(왼쪽 위 0 · 오른쪽 아래 1). */
export function projectFrom(eye: Eye, aspect: number, ahead: number, left: number, up: number, out: Projected = { x: 0, y: 0, depth: 0 }): Projected {
  const da = ahead - eye.ahead, dl = left - eye.left, du = up - eye.up;
  const cy = Math.cos(eye.yaw), sy = Math.sin(eye.yaw), cp = Math.cos(eye.pitch), sp = Math.sin(eye.pitch);
  const tan = Math.tan((eye.fov * DEG) / 2);
  const depth = Math.max(1e-3, (da * cy + dl * sy) * cp + du * sp);
  out.depth = depth;
  out.x = 0.5 + (0.5 * (da * sy - dl * cy)) / depth / (tan * aspect);
  out.y = 0.5 - (0.5 * (du * cp - (da * cy + dl * sy) * sp)) / depth / tan;
  return out;
}

const point: Projected = { x: 0, y: 0, depth: 0 };
const box = { x0: 0, x1: 0, y0: 0, y1: 0 };

/** 차들의 상자를 모두 감싸는 화면 네모. */
function frameOf(eye: Eye, aspect: number, cars: readonly PartyCar[]): typeof box {
  box.x0 = box.y0 = Infinity;
  box.x1 = box.y1 = -Infinity;
  for (const c of cars)
    for (let k = 0; k < 8; k++) {
      const p = projectFrom(eye, aspect, c.ahead + c.centerAhead + (k & 1 ? 1 : -1) * (c.length / 2 + PAD), c.left + (k & 2 ? 1 : -1) * (c.width / 2 + PAD), k & 4 ? c.height + PAD : 0, point);
      box.x0 = Math.min(box.x0, p.x);
      box.x1 = Math.max(box.x1, p.x);
      box.y0 = Math.min(box.y0, p.y);
      box.y1 = Math.max(box.y1, p.y);
    }
  return box;
}

/** 앞줄 뒤에 누가 서 있나(둘째 줄의 사람 · AI). */
export const rowsBehind = (cars: readonly PartyCar[]): boolean => cars.some((c) => c.ahead < 0);

function shotOf(cars: readonly PartyCar[], aspect: number): Shot {
  let humans = 0;
  for (const c of cars) if (!c.ai) humans++;
  const front = Math.max(1, Math.min(4, humans)), ai = cars.length - humans;
  if (humans <= 4 && ai === 0) return ROW[front - 1]!;
  const { azimuth, height, rise } = humans > 6 ? FULL : humans > 4 ? TWO_ROWS : WITH_AI[front - 1]!;
  const lift = aspect < NARROW.below ? NARROW.lift : 0;
  return { azimuth, height: height + rise * (humans > 4 ? ai : ai - 1) + lift, lens: ROWS_LENS };
}

/**
 * 모두를 목록 오른쪽에 꽉 차게 담는 카메라. width · height = 창(CSS px), time = 머문 시간(초, 숨쉬기).
 * 비켜선 각과 높이는 인원이 정하고(shotOf), 거리와 시선만 푼다.
 */
export function solveParty(cars: readonly PartyCar[], width: number, height: number, time: number, out: Eye): Eye {
  const aspect = width / height, shot = shotOf(cars, aspect);
  const x0 = Math.max(FRAME.x0, listEdge(width, height) + FRAME.gap), { x1 } = FRAME;
  const fill = 1 - BREATH.dolly * (0.5 - 0.5 * Math.cos((TAU * time) / (BREATH.period * 1.37)));
  // 물러나도 왼쪽 끝은 그대로: 목록과의 사이가 늘 같다
  const span = (x1 - x0) * fill, cx = x0 + span / 2;
  const cy = 0.5 + FRAME.drop * Math.min(1, aspect / (16 / 9));
  const azimuth = -(shot.azimuth + BREATH.sway * Math.sin((TAU * time) / BREATH.period)) * DEG;
  let a0 = Infinity, a1 = -Infinity, l0 = Infinity, l1 = -Infinity;
  for (const c of cars) {
    a0 = Math.min(a0, c.ahead);
    a1 = Math.max(a1, c.ahead);
    l0 = Math.min(l0, c.left);
    l1 = Math.max(l1, c.left);
  }
  const mid = { ahead: (a0 + a1) / 2, left: (l0 + l1) / 2 };
  const tanMax = Math.tan((MAX_LENS * DEG) / 2) * (4 / 3);
  let tanH = Math.tan((shot.lens * DEG) / 2) * (4 / 3);
  /** 그 거리에서 시선을 가운데로 맞추고, 바라는 크기의 몇 배인지 돌려준다. */
  const settle = (radius: number): number => {
    out.fov = (2 * Math.atan(tanH / aspect)) / DEG;
    out.ahead = mid.ahead + Math.cos(azimuth) * radius;
    out.left = mid.left + Math.sin(azimuth) * radius;
    const tanV = tanH / aspect;
    let f = box;
    for (let k = 0; k < 8; k++) {
      f = frameOf(out, aspect, cars);
      const turn = Math.atan((cx - 0.5) * 2 * tanH) - Math.atan(((f.x0 + f.x1) / 2 - 0.5) * 2 * tanH);
      const tilt = Math.atan((cy - 0.5) * 2 * tanV) - Math.atan(((f.y0 + f.y1) / 2 - 0.5) * 2 * tanV);
      if (Math.abs(turn) + Math.abs(tilt) < 1e-6) break;
      out.yaw += turn;
      out.pitch += tilt;
    }
    return Math.max((f.x1 - f.x0) / span, (f.y1 - f.y0) / FRAME.tall);
  };
  out.up = shot.height;
  out.yaw = Math.PI + azimuth;
  out.pitch = Math.atan2(0.6 - shot.height, 16);
  // 멀수록 작아지므로 반씩 좁혀 찾는다. 갠트리에 닿을 만큼 물러나야 하면 그 자리에서 화각을 넓힌다.
  let near = (a1 - mid.ahead) / Math.cos(azimuth) + MIN_GAP, far = (MAX_AHEAD - mid.ahead) / Math.cos(azimuth);
  if (settle(far) > 1) {
    let narrow = tanH, wide = tanMax;
    for (let i = 0; i < 22; i++) {
      tanH = (narrow + wide) / 2;
      if (settle(far) > 1) narrow = tanH;
      else wide = tanH;
    }
  } else
    for (let i = 0; i < 22; i++) {
      const r = (near + far) / 2;
      if (settle(r) > 1) near = r;
      else far = r;
    }
  return out;
}

/** 여기(m, 카메라 축 거리)까지 또렷하다: 사람 차의 가장 먼 끝. AI는 뒤로 갈수록 부드럽게 흐려진다. */
export function partyFar(eye: Eye, cars: readonly PartyCar[]): number {
  let far = 0;
  for (const c of cars)
    if (!c.ai) for (const side of [-1, 1]) far = Math.max(far, projectFrom(eye, 1, c.ahead + c.centerAhead - c.length / 2, c.left + (side * c.width) / 2, 0, point).depth);
  return far + FAR_MARGIN;
}
