import { CARS } from '../../data/cars';
import type { Board, BoardRow } from '../../online/types';
import type { CarClass, CarSpec } from '../../sim/vehicle/types';
import { formatLapTime } from '../hud/format';
import type { Choice } from '../kit/parts';

/**
 * 랭킹 화면의 순수 뷰모델(설계 2-3): 서버 답(Board) → 화면 줄. DOM을 모른다.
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
  /** 서버 랩(ms, 배정밀도 그대로 — 화면 글자 time은 내린 시각). 이 줄을 상대로 고르면 선택에 싣는다(RivalChoice.lapMs). */
  lapMs: number;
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
  /** 내 바로 위 줄(상대로 고를 수 있다 — 1-c 설계 2-1): 내가 12위 밖일 때만(서버 Board.above), 상위 줄과 내 줄 사이. */
  above?: BoardLine;
  /** 내 기록이 10위 밖일 때 맨 아래 한 줄. 10위 안이면 lines의 그 줄에 me가 선다. */
  meBelow?: BoardLine;
  /** 상위 줄과 아래 줄(바로 위 · 내 줄) 사이에 건너뛴 순위가 있다 — 그 자리에 「⋮」 줄(11위·12위는 이어지므로 없다). */
  skipped: boolean;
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
    lapMs: r.lapMs,
    ...(isLeader ? {} : { gap: gapText(r.lapMs, leaderMs) }),
    car: car?.shortName ?? r.carId,
    ...(withClass && car ? { carClass: car.carClass } : {}),
    leader: isLeader,
    ...(podium ? { podium } : {}),
    me: r.me,
  };
}

/**
 * 서버 답 → 화면 줄. 1위와의 차이는 이 순위표(지금 탭)의 1위와 잰다. 등급 표시는 「전체」 탭에서만.
 * 내 줄이 10위 밖이면 맨 아래에, 서버가 내 바로 위 줄을 주면(내가 12위 밖) 그 앞에 — 상위 줄 다음 순위부터 이어지지 않으면 그 사이에 「⋮」.
 * 바로 위 줄은 내 줄이 10위 밖에 설 때만 쓴다(상위 줄 안이면 이미 보인다).
 */
export function boardView(board: Board, tab: ClassTab = 'all', cars: readonly CarSpec[] = CARS): BoardView {
  const leaderMs = board.top[0]?.lapMs ?? 0;
  const withClass = tab === 'all';
  const lines = board.top.map((r, i) => line(r, leaderMs, i === 0, cars, withClass));
  const inTop = board.top.some((r) => r.me);
  const below = board.me && !inTop ? board.me : undefined;
  const lastTop = board.top.at(-1)?.rank ?? 0;
  const above = below && board.above && board.above.rank > lastTop ? board.above : undefined;
  const next = above ?? below;
  return {
    lines,
    ...(above ? { above: line(above, leaderMs, false, cars, withClass) } : {}),
    ...(below ? { meBelow: line(below, leaderMs, false, cars, withClass) } : {}),
    skipped: next !== undefined && next.rank > lastTop + 1,
    total: `${countText(board.total)}명`,
    empty: board.top.length === 0,
  };
}

/** ↑↓로 고를 수 있는 줄(화면 위에서 아래로 — 랭킹 판이 그린 줄과 같은 차례): 상위 줄 · 내 바로 위 · 10위 밖 내 줄. 「⋮」는 줄이 아니다. */
export function pickLines(v: BoardView): BoardLine[] {
  return [...v.lines, ...(v.above ? [v.above] : []), ...(v.meBelow ? [v.meBelow] : [])];
}

/**
 * 처음 포커스할 줄(pickLines의 차례 — 사용자 결정 3.6: 처음 보는 사람이 남과 겨룰 수 있음을 바로 알게): 내 바로 위 사람
 * (10위 안이면 내 위 순위, 10위 밖이면 바로 위 줄 — 11위면 10위), 내가 1위면 내 줄, 그 탭에 내 줄이 없으면 1위.
 * 탭을 바꿔 다시 그려도 같은 규칙. 고를 줄이 없으면 -1. 내 줄은 ↓ 한 번이다.
 */
export function firstPick(v: BoardView): number {
  const lines = pickLines(v);
  if (lines.length === 0) return -1;
  return Math.max(0, lines.findIndex((l) => l.me) - 1);
}
