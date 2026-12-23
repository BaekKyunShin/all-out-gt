import { friendPaint, type FriendPaint } from '../src/app/room/friendPaint';

/** 친구 방 주행 시안이 같이 쓰는 사람과 색(사진 · 영상 · HUD가 같은 색을 쓰게 한 곳에). */

/** 방의 한 사람. paint = 차고에서 고른 색(0xRRGGBB, 없으면 차의 기본 색). */
export interface Racer {
  nick: string;
  carId: string;
  /** 화면에 적는 차 이름. */
  car: string;
  paint?: number;
}

/** 그 사람의 색(차 · 띠 · 점이 모두 여기서 나온다). */
export const paintOf = (r: Racer): FriendPaint => friendPaint({ carId: r.carId, paint: r.paint ?? null });

/**
 * 대기실의 채팅 이름 · 자리 줄의 띠 색: 방이 준 자리 번호 순서. 주행에서는 쓰지 않는다(주행은 각자 고른 차 색 — paintOf).
 * 어두운 바탕의 작은 글자로 읽히고, 대기실의 「준비 완료」 초록 · 경고 빨강과 떨어진 색만 골랐다.
 */
export const SEAT_TEXT_COLORS = ['#f79a48', '#74b1ff', '#ff8fc8', '#cdea58', '#4cc3cf', '#d9ccff', '#e0c39a', '#f0907f'] as const;

export const KYUN: Racer = { nick: 'Kyun', carId: 'lamborghini-aventador-svj', car: 'Aventador SVJ' };
export const TURTLE: Racer = { nick: '달리는거북이', carId: 'porsche-911-gt3-rs', car: '911 GT3 RS', paint: 0x2366c4 };
export const MINSU: Racer = { nick: '민수_02', carId: 'nissan-gtr-nismo', car: 'GT-R NISMO' };
export const DAWN: Racer = { nick: '새벽질주', carId: 'mclaren-720s', car: '720S', paint: 0xe2531c };
/** 가장 긴 닉네임(12자). */
export const LONG: Racer = { nick: '한밤중고속도로드리프트왕', carId: 'audi-r8-v10', car: 'R8 V10 performance', paint: 0xb5121b };
export const CORNER: Racer = { nick: '코너킹', carId: 'bmw-m4-csl', car: 'M4 CSL', paint: 0x0d0e10 };
export const OWL: Racer = { nick: 'NightOwl', carId: 'porsche-taycan-turbo-gt', car: 'Taycan Turbo GT' };
export const SEA: Racer = { nick: '바다바람', carId: 'mazda-rx7', car: 'RX-7', paint: 0xf2c000 };
export const EVERYONE: readonly Racer[] = [KYUN, TURTLE, MINSU, DAWN, LONG, CORNER, OWL, SEA];
/** 색 확인용: 파랑 둘 사이에 검정 하나 · 어두운 기본 색 셋(짙은 보라 · 남색 · 짙은 회색). */
export const TWINS: readonly Racer[] = [KYUN, TURTLE, { ...MINSU, paint: 0x0d0e10 }, { ...DAWN, paint: 0x2366c4 }];
/** 검정과 흰 차가 나란히. */
export const MONO: readonly Racer[] = [KYUN, { ...TURTLE, paint: 0xffffff }, { ...MINSU, paint: 0x0d0e10 }, { ...DAWN, paint: 0xffffff }];
export const DARKS: readonly Racer[] = [KYUN, OWL, { nick: '코너킹', carId: 'audi-r8-v10', car: 'R8 V10 performance' }, { nick: '바다바람', carId: 'ferrari-812-competizione', car: '812 Competizione' }];
