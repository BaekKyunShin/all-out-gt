/** 친구 방 주행 시안이 같이 쓰는 사람과 색(사진 · 영상 · HUD가 같은 색을 쓰게 한 곳에). */

/** 방의 한 사람. paint = 차고에서 고른 색(없으면 기본 색). seat = 방에서 받은 자리(0부터 — 자리별 색). */
export interface Racer {
  nick: string;
  carId: string;
  /** 화면에 적는 차 이름. */
  car: string;
  seat: number;
  paint?: string;
  /** 차의 기본 색(고른 색이 없을 때 (b)가 쓴다). */
  base: string;
}

/** 친구 차의 색 세 안: one = (a) 모두 한 색 · paint = (b) 각자 고른 차 색 · seat = (c) 자리별 고정 색. */
export type ColorPlan = 'one' | 'paint' | 'seat';

/**
 * (c) 자리별 색 여덟. HUD가 뜻으로 쓰는 색(빨강 경고 · 노랑 주의 · 초록 추월 · 하늘 부스트 · 보라 최고 기록)과 겹치지 않게
 * 그 사이의 색상만 골랐다. 색약에서도 갈리게 밝기를 번갈아 둔다(청록 · 산호는 어둡게, 보라는 밝게).
 */
export const SEAT_COLORS = ['#f58a2c', '#5aa2ff', '#ff7fc0', '#cdea58', '#159a84', '#d9ccff', '#e3c08a', '#d8504a'] as const;

/**
 * 같은 자리의 글자용 색(대기실의 채팅 이름 · 자리 줄의 띠). 주행용과 따로 두는 까닭: 어두운 바탕의 작은 글자로 읽히게 더 밝고,
 * 대기실의 「준비 완료」 초록 · 경고 빨강과 떨어져 있어야 한다.
 */
export const SEAT_TEXT_COLORS = ['#f79a48', '#74b1ff', '#ff8fc8', '#cdea58', '#4cc3cf', '#d9ccff', '#e0c39a', '#f0907f'] as const;

/** 지금 반투명한 차의 흰빛(src/render/car/ghostCar.ts의 uColor · uRim). */
const ONE = { body: '#dfe9ff', rim: '#c4e8ff' };

const mix = (a: string, b: string, t: number): string => {
  const n = (h: string): number[] => [1, 3, 5].map((k) => parseInt(h.slice(k, k + 2), 16));
  const [x, y] = [n(a), n(b)];
  return `#${x.map((v, i) => Math.round(v + (y[i]! - v) * t).toString(16).padStart(2, '0')).join('')}`;
};

/** 타워 띠 · 미니맵 점 · 이름표가 쓰는 색. 한 색이면 흰빛. */
export function markColor(plan: ColorPlan, r: Racer): string {
  if (plan === 'one') return ONE.rim;
  return plan === 'seat' ? SEAT_COLORS[r.seat % SEAT_COLORS.length]! : (r.paint ?? r.base);
}

/** 몸체에 자리 색을 섞는 몫. 다 섞으면(0.78) 낮에 유리차가 아니라 색 덩어리로 보인다. */
const TINT = 0.55;

/**
 * 반투명한 차에 입힐 색(몸체 · 테두리)과 몸체 밝기의 바닥. 테두리는 옅게 남겨 윤곽이 선다. 밤 · 비에는 지금의 규칙대로면
 * 몸체가 거의 꺼져(흰빛 0.14) 색이 보이지 않아, 색을 입힌 차만 바닥을 둔다.
 */
export function friendColor(plan: ColorPlan, r: Racer): { body: string; rim: string; floor: number } {
  if (plan === 'one') return { ...ONE, floor: 0 };
  const c = markColor(plan, r);
  return { body: mix(ONE.body, c, TINT), rim: mix(ONE.rim, c, 0.45), floor: 0.3 };
}

export const KYUN: Racer = { nick: 'Kyun', carId: 'lamborghini-aventador-svj', car: 'Aventador SVJ', seat: 0, base: '#c9a227' };
export const TURTLE: Racer = { nick: '달리는거북이', carId: 'porsche-911-gt3-rs', car: '911 GT3 RS', seat: 1, paint: '#2366c4', base: '#ffffff' };
export const MINSU: Racer = { nick: '민수_02', carId: 'nissan-gtr-nismo', car: 'GT-R NISMO', seat: 2, base: '#8f9ca8' };
export const DAWN: Racer = { nick: '새벽질주', carId: 'mclaren-720s', car: '720S', seat: 3, paint: '#e2531c', base: '#c85a1c' };
/** 가장 긴 닉네임(12자). */
export const LONG: Racer = { nick: '한밤중고속도로드리프트왕', carId: 'audi-r8-v10', car: 'R8 V10 performance', seat: 4, paint: '#b5121b', base: '#1f4f9c' };
export const CORNER: Racer = { nick: '코너킹', carId: 'bmw-m4-csl', car: 'M4 CSL', seat: 5, paint: '#0d0e10', base: '#8b8e92' };
export const OWL: Racer = { nick: 'NightOwl', carId: 'porsche-taycan-turbo-gt', car: 'Taycan Turbo GT', seat: 6, base: '#4a2a80' };
export const SEA: Racer = { nick: '바다바람', carId: 'mazda-rx7', car: 'RX-7', seat: 7, paint: '#f2c000', base: '#9a9b9d' };
export const EVERYONE: readonly Racer[] = [KYUN, TURTLE, MINSU, DAWN, LONG, CORNER, OWL, SEA];
