import { CARS } from '../../data/cars';
import type { Board, BoardRow } from '../../online/types';
import type { CarClass, CarSpec } from '../../sim/vehicle/types';
import { formatLapTime } from '../hud/format';
import type { Choice } from '../kit/parts';

/**
 * 전체 순위 화면의 순수 뷰모델(설계 2-3): 서버 답(Board) → 화면 줄. DOM을 모른다.
 * 줄 하나 = 순위 · 닉네임 · 차(짧은 이름 + 등급) · 시각 · 1위와의 차이. 숫자는 화면 글자 그대로 만든다.
 * 주행 보조 단계는 보이지 않는다(사용자 결정 2026-12-13 — 서버 답 BoardRow.assists는 그대로 오지만 화면에서 쓰지 않는다).
 */

/** 등급 탭: 전체(모든 차)와 등급 셋. */
export type ClassTab = 'all' | CarClass;

export const CLASS_TABS: readonly Choice<ClassTab>[] = [
  { value: 'all', label: '전체' },
  { value: 'S', label: 'S' },
  { value: 'A', label: 'A' },
  { value: 'B', label: 'B' },
];

export interface BoardLine {
  /** 순위 숫자(쉼표 묶음, 「위」는 화면이 붙이지 않는다 — 열 이름이 「순위」). */
  rank: string;
  /** 닉네임(화면은 textContent로만 넣는다 — 설계 6절). */
  nickname: string;
  time: string;
  /** 1위와의 차이(「+1.234」). 1위 줄은 없다. */
  gap?: string;
  /** 짧은 차 이름(기록 화면과 같다). 지금은 없는 차면 id. */
  car: string;
  /** 등급(「전체」 탭에서만 — 등급 탭에서는 모든 줄이 같은 등급이라 빼서 덜어 낸다). */
  carClass?: CarClass;
  /** 이 순위표의 1위(시각을 전체 최고 보라로). */
  leader: boolean;
  /** 1~3위(순위 숫자 왼쪽에 메달). */
  podium?: 1 | 2 | 3;
  me: boolean;
}

export interface BoardView {
  lines: BoardLine[];
  /** 내 기록이 10위 밖일 때 맨 아래 한 줄(앞에 「…」 줄). 10위 안이면 lines의 그 줄에 me가 선다. */
  meBelow?: BoardLine;
  /** 이 순위표(탭)의 인원(「1,284명」). */
  total: string;
  empty: boolean;
}

/** 세 자리마다 쉼표. */
export function countText(n: number): string {
  return String(Math.trunc(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

/**
 * 1위와의 차이: 화면에 찍힌 두 시각(formatLapTime은 ms를 내린다)의 차 — 랩에는 소수 ms가 있어 그냥 빼면 끝자리가 어긋난다.
 * 1분 안은 「+0.420」, 넘으면 「+1:02.410」.
 */
export function gapText(lapMs: number, leaderMs: number): string {
  const d = Math.max(0, Math.floor(lapMs) - Math.floor(leaderMs));
  const ms = String(d % 1000).padStart(3, '0');
  const s = Math.floor(d / 1000);
  return s < 60 ? `+${s}.${ms}` : `+${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}.${ms}`;
}

function line(r: BoardRow, leaderMs: number, isLeader: boolean, cars: readonly CarSpec[], withClass: boolean): BoardLine {
  const car = cars.find((c) => c.id === r.carId);
  const podium = r.rank >= 1 && r.rank <= 3 ? (r.rank as 1 | 2 | 3) : undefined;
  return {
    rank: countText(r.rank),
    nickname: r.nickname,
    time: formatLapTime(r.lapMs),
    ...(isLeader ? {} : { gap: gapText(r.lapMs, leaderMs) }),
    car: car?.shortName ?? r.carId,
    ...(withClass && car ? { carClass: car.carClass } : {}),
    leader: isLeader,
    ...(podium ? { podium } : {}),
    me: r.me,
  };
}

/** 서버 답 → 화면 줄. 1위와의 차이는 이 순위표(지금 탭)의 1위와 잰다. 등급 표시는 「전체」 탭에서만. */
export function boardView(board: Board, tab: ClassTab = 'all', cars: readonly CarSpec[] = CARS): BoardView {
  const leaderMs = board.top[0]?.lapMs ?? 0;
  const withClass = tab === 'all';
  const lines = board.top.map((r, i) => line(r, leaderMs, i === 0, cars, withClass));
  const inTop = board.top.some((r) => r.me);
  const me = board.me && !inTop ? line(board.me, leaderMs, false, cars, withClass) : undefined;
  return { lines, ...(me ? { meBelow: me } : {}), total: `${countText(board.total)}명`, empty: board.top.length === 0 };
}
