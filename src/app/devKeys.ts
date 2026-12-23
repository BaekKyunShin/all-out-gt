import type { RaceKind } from '../ui/menu/types';
import type { ShowPhase } from './showtime';

/** 개발 키를 받을지 정하는 데 필요한 게임 상태. */
export interface DevKeyState {
  /** 개발 서버인가(import.meta.env.DEV). 배포 빌드에서는 개발 키가 없다. */
  dev: boolean;
  mode: 'menu' | 'race';
  paused: boolean;
  phase: ShowPhase;
  /** 달리는 종류(없으면 레이스). 레이스에서만 받는다. */
  kind?: RaceKind | 'room';
}

/**
 * 개발 키(1~3 시간대 · 4~7 날씨 · [ ] 차 변경 · T 주행 보조 · F4 튜닝 패널)를 받는 때:
 * 개발 서버에서, 달리는 중(카운트다운·경주)에만.
 * 일시정지·메뉴·결승 뒤(결승 연출·결과표)에는 무시한다 — 멈춘 화면에서 바뀐 차·조건이 다시 시작이나 저장 기록에 묻어가지 않게.
 * 출발 전 시네마틱도 뺀다(아무 키나 건너뛰기). 기록 도전과 친구 방에서는 언제나 무시한다 — 차·보조·시간대·날씨가 그 판의 기록 조건이나 친구들이 보는 것과 어긋나지 않게.
 */
export function devKeysActive(s: DevKeyState): boolean {
  return s.dev && s.mode === 'race' && (s.kind ?? 'race') === 'race' && !s.paused && (s.phase === 'grid' || s.phase === 'race');
}
