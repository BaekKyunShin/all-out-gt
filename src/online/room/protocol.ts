/**
 * 친구 방의 전송 규칙(계획 「전송 규칙 한눈에」 · 설계 4-3 · 4-4): 방 서버(Cloudflare) · 개발용 Node 서버 · 브라우저가 같이 쓴다.
 * 그래서 어느 한쪽에만 있는 것(DOM · Node · Cloudflare)에 기대지 않는다. 꼴을 바꾸면 ROOM_PROTOCOL을 올린다(옛 탭은 새로 고침 안내).
 */

export const ROOM_PROTOCOL = 1;
export const ROOM_MAX = 8;
export const PING = 'p', PONG = 'q'; // 자동 응답 핑(방을 깨우지 않는다)

export interface RoomConfig {
  trackId: string;
  laps: number;
  timeOfDay: string;
  weather: string;
  /** 고를 수 있는 차 등급(null = 제한 없음). 「A 이하」를 상한 하나로 적지 않는 까닭: 방은 등급의 순서를 모른다(게임이 푼다 — src/ui/online/classLimit.ts). */
  classes: readonly string[] | null;
}

/** 이 등급의 차로 준비하고 출발할 수 있나. */
export const canDrive = (classes: RoomConfig['classes'], carClass: string): boolean => classes === null || classes.includes(carClass);

/** 같은 설정인가. 칸을 ===로 견주지 않는다: 방을 오간 등급 목록은 내용이 같아도 언제나 새 목록이다. */
export const sameConfig = (a: RoomConfig, b: RoomConfig): boolean =>
  (Object.keys(b) as (keyof RoomConfig)[]).every((k) => JSON.stringify(a[k]) === JSON.stringify(b[k]));

export type Away = 'garage' | 'loading' | null;

/** 브라우저 → 방(글자 프레임 JSON). 자세는 이진 프레임. */
export type ClientMsg =
  | { t: 'car'; carId: string; paint: number | null; carClass: string }
  | { t: 'ready'; on: boolean }
  | { t: 'away'; what: Away; pct?: number }
  | { t: 'visible'; on: boolean }                  // 방을 보고 있는지(방장 승계에 쓴다)
  | { t: 'chat'; text: string }
  | { t: 'config'; config: RoomConfig }            // 방장
  | { t: 'ai'; add: true } | { t: 'ai'; remove: number } // 방장
  | { t: 'kick'; id: number }                      // 방장
  | { t: 'start'; without: number[] }              // 방장. 준비 안 한 사람 = without과 같아야 출발
  | { t: 'lap'; laps: number; distance: number }   // 랩을 마칠 때(마지막 랩은 finish가 알린다)
  | { t: 'finish'; ms: number; bestLapMs: number }
  | { t: 'stop'; distance: number }                // 마감 · 포기 · 30초 넘게 밀림 · 주행 중 새로 고침
  | { t: 'time'; c: number }
  | { t: 'leave' };

/** 달린 결과의 보고인가: 기다리게 하거나 버리지 않는다. */
export const isReport = ({ t }: ClientMsg): boolean => t === 'lap' || t === 'finish' || t === 'stop';

/**
 * 방이 알리는 일(들어옴 · 나감 · 내보내짐 · 방장이 됨). 함께 오는 id · nick은 그 일이 일어난 사람이다.
 * 문장이 아니라 종류만 보낸다: 화면 문구를 고칠 때 방 서버를 다시 올리지 않게.
 */
export type Notice = 'joined' | 'left' | 'kicked' | 'host';

/** 방 → 브라우저. */
export type ServerMsg =
  | { t: 'welcome'; you: number; resume: string; now: number; room: RoomView }
  | { t: 'room'; room: RoomView }                  // 바뀔 때마다 통째로(8명 2~3KB, 나가는 것은 무료)
  | { t: 'go'; race: RaceView; now: number }
  | { t: 'chat'; id: number; nick: string; text: string }
  | { t: 'notice'; what: Notice; id: number; nick: string }
  | { t: 'finish'; id: number; ms: number; deadlineMs: number }
  | { t: 'time'; c: number; s: number }
  | { t: 'no'; why: 'unready' | 'build' | 'class' | 'budget' | 'alone' | 'chat' }; // chat = 너무 자주 친 채팅을 버렸다

/**
 * 닫는 까닭(WebSocket close code). 4000번대는 다시 잇지 않는다(4010만 잇는다).
 * 방이 닫힌 까닭은 둘이다: idle = 대기실에서 오래 아무 일도 없었다 · expired = 방의 수명이 다 됐다(방금까지 달렸을 수 있다).
 */
export const CLOSE = { replaced: 4001, version: 4002, kicked: 4003, idle: 4004, budget: 4005, flood: 4006, full: 4007, missing: 4008, auth: 4009, retry: 4010, expired: 4011 } as const;

/**
 * 모두에게 보이는 방(대기실이 그리는 것). 방 안의 비밀(재입장 토큰의 해시 · 입장권 시각 · 내보낸 명단)은 싣지 않는다.
 * 사람은 모두 선수 번호(id)로 가리킨다.
 */
export interface RoomView {
  code: string;
  hostId: number;
  phase: 'lobby' | 'race' | 'results';
  /** 지금까지 시작한 판의 수. 끊긴 사이에 판이 시작됐는지 안다(한 판이 통째로 지나가면 다시 대기실이라 다른 칸으로는 모른다). */
  raceNo: number;
  config: RoomConfig;
  /** 들어온 순서. */
  seats: SeatView[];
  /** 다음 판의 출발 자리 차례(선수 번호, 맨 앞부터). 대기실 장면이 곧 출발 자리라 모두의 화면이 같아야 한다. */
  grid: number[];
  /** AI 번호. 드라이버 · 차는 브라우저가 방 코드와 번호로 똑같이 뽑는다. */
  ai: number[];
  /** 달리는 판. 결과를 보이는 동안에도 남고 대기실이면 null이다. 레이스 중에 들어온 사람은 여기서 「2/2랩」을 읽는다. */
  race: RaceView | null;
  /** 끝난 판의 결과(순위 차례, 결과 단계가 아니면 null). */
  results: ResultRow[] | null;
  /** 결과를 그만 보이고 대기실로 돌아갈 때(서버 시각 ms, 결과 단계가 아니면 null). 끊긴 화면도 이때 스스로 돌아간다. */
  resultsUntil: number | null;
}

/** 대기실의 사람 한 줄. */
export interface SeatView {
  id: number;
  nick: string;
  /** 자리 번호(0~7, 앉은 사람끼리 겹치지 않는다). 앉아 있는 동안 그대로라, 누가 나가도 대기실에서 그 사람을 알아보는 색이 바뀌지 않는다. */
  slot: number;
  carId: string;
  /** 고른 색(null = 그 차의 기본 색). */
  paint: number | null;
  carClass: string;
  /** 이 방에서 1등 한 횟수. */
  wins: number;
  ready: boolean;
  away: Away;
  /** 불러오는 중의 퍼센트(모르면 null). */
  pct: number | null;
  /** 연결 끊김(줄은 남아 있다). */
  lost: boolean;
  /** 이 사람의 게임 버전. 섞이면 출발이 막히므로 누가 옛 버전인지 화면이 짚는다(설계 2-6). */
  build: string;
}

/** 굳힌 한 판: 브라우저는 이것과 방 설정의 트랙 · 랩 · 시간대 · 날씨로 판을 짓는다(설정은 대기실에서만 바뀐다). */
export interface RaceView {
  /** 출발 신호(서버 시각 ms). */
  goAt: number;
  /** 모든 화면에서 같은 것을 뽑는 시드: AI의 실력과 신호등이 다 켜진 뒤 꺼지기까지의 시간. */
  seed: number;
  /** 자세를 보내는 주기(초당 묶음 수) — 서버가 정해 배포 없이 조절한다. */
  poseHz: number;
  /** 출발 자리 차례(맨 앞부터). */
  runners: RunnerView[];
  /** 이 판의 AI 번호. 달리는 중에 사람이 들어오면 방의 목록은 줄 수 있어 따로 굳힌다. */
  ai: number[];
  /** 이 판의 AI 등급(방장 차의 등급). 방장이 달리는 중에 차를 바꿔도 AI가 달라지지 않게 굳힌다. */
  aiClass: string;
  /** 결승 마감(출발부터 ms — 1등이 들어오면 정해진다). */
  deadlineMs: number | null;
}

/** 달리는 사람. 차와 색은 출발 때의 것이다(포기하고 대기실에서 바꾸거나 방을 나가 줄이 없어져도 이 판에는 그대로). */
export interface RunnerView {
  id: number;
  nick: string;
  carId: string;
  paint: number | null;
  /** 마친 랩 수(화면의 「2/2랩」은 여기에 1을 더한 것). 결승했으면 방 설정의 랩 수다. */
  laps: number;
  /** 결승 기록(아직이면 null). */
  ms: number | null;
  bestLapMs: number | null;
  /** 결승하지 못하고 멈췄다(마감 · 포기 · 나감). */
  out: boolean;
}

/** 결과표의 사람 한 줄. AI 줄은 없다: 방은 AI의 기록을 모르고, 모두에게 같은 AI의 판(AiRewind)을 도는 브라우저가 저마다 끼운다. */
export interface ResultRow {
  id: number;
  nick: string;
  /** 같은 기록(0.5ms 안)은 같은 순위이고 그만큼 다음 숫자를 건너뛴다(1 · 1 · 3). 「완주 못 함」에는 달린 거리 차례로 이어 매긴다. */
  rank: number;
  /** null이면 「완주 못 함」. */
  ms: number | null;
  bestLapMs: number | null;
}
