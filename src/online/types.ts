import type { AssistLevel } from '../sim/vehicle/assistLevels';

/**
 * 서버 답의 모양(브라우저와 서버가 같이 쓴다 — 서버는 이 파일을 가져다 쓰고, src는 server/를 가져오지 않는다).
 * 순위는 모두 지금 SIM_VERSION의 코스(트랙 × 노면) 순위표에서, 선수마다 가장 빠른 한 줄로 센다(설계 3-4).
 */

/** 순위표 한 줄(설계 2-3). */
export interface BoardRow {
  rank: number;
  nickname: string;
  /** 서버가 다시 달린 랩(ms, 배정밀도 그대로). */
  lapMs: number;
  carId: string;
  assists: AssistLevel;
  /** 요청한 선수(로그인)의 줄인가. */
  me: boolean;
}

/** GET /api/board — 상위 10명 + 내 줄 + 전체 인원(등급 탭이면 그 등급 안에서). */
export interface Board {
  top: BoardRow[];
  /** 로그인했고 기록이 있으면 늘 둔다(10위 안이면 top의 같은 줄과 같다). */
  me?: BoardRow;
  total: number;
}

/** POST /api/records — 올린 뒤 그 코스의 전체 순위(등급 무관). */
export interface SubmitAnswer {
  /** 서버가 다시 달린 랩(브라우저 랩과 다르면 이 값을 쓴다 — 설계 2-2). */
  lapMs: number;
  /** 이 차로 낸 내 최고가 바뀌었는가(같거나 느리면 거짓 — 순위표는 그대로). */
  improved: boolean;
  rank: number;
  /** 올리기 전 전체 순위(이 코스에 기록이 처음이면 없다 — 「12위로 등장」, 설계 2-0). */
  prevRank?: number;
  total: number;
}
