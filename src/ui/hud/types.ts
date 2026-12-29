// 순위 상태는 온라인 기록판의 공용 꼴(src/online/types.ts — 로직 없이 타입만)을 그대로 쓴다(메뉴가 save·sim 타입을 가져오는 것과 같다).
import type { RankState } from '../../online/types';

export type { RankState } from '../../online/types';

/** 매 프레임 HUD에 넘기는 값. */
export interface HudState {
  /** km/h, 0 이상. */
  speedKmh: number;
  /** -1 = R, 0 = N, 1..n */
  gear: number;
  rpm: number;
  idleRpm: number;
  redlineRpm: number;
  electric: boolean;
  limiter: boolean;
  /** 남은 니트로 0..1 */
  nitro: number;
  nitroActive: boolean;
  /** g 단위. +gLong = 가속, +gLat = 오른쪽으로 쏠림(왼쪽 선회). 기본 HUD는 그리지 않는다(G 미터를 계기에서 뺐다). */
  gLong: number;
  gLat: number;
  drifting: boolean;
  driftAngleDeg: number;
  lap: number;
  totalLaps: number;
  lapTimeMs: number;
  bestLapMs?: number;
  lastLapMs?: number;
  /** 베스트 대비 실시간 차이(음수 = 빠름). 없으면 숨긴다. */
  deltaMs?: number;
  /** 없으면 순위 표시를 숨긴다. */
  position?: number;
  totalCars?: number;
  /** 진행 중인 드리프트 점수. 없거나 점수가 0이면 드리프트 계기를 숨긴다. */
  drift?: DriftHudState;
  /** 진행 중인 스킬 체인. 없거나 총점이 0이면 체인 계기를 숨긴다. */
  chain?: ChainHudState;
  /** 앞차 슬립스트림 세기(0~1). 없거나 약하면 표시를 숨긴다. */
  slipstream?: number;
}

/** 스킬 체인 계기에 넘기는 값(sim의 SkillChain이 그대로 맞는다). */
export interface ChainHudState {
  /** 배수를 곱한 지금 총점. */
  total: number;
  /** 배수 1~5. */
  multiplier: number;
  /** 다음 기술을 이을 수 있는 남은 여유(1 → 0 = 곧 확정). */
  grace: number;
  /** 드리프트처럼 이어지는 기술 중이라 여유가 멈춰 있다. */
  holding: boolean;
}

/** 체인에 이은 기술 한 줄(예: NEAR MISS +620). */
export interface ChainHudLink {
  label: string;
  points: number;
}

/** 체인이 끝난 순간: 확정(니트로로 들어감) 또는 충돌로 끊김. */
export interface ChainHudEvent {
  kind: 'banked' | 'broken';
  points: number;
  multiplier: number;
}

/** 드리프트 계기에 넘기는 값(sim의 DriftScore가 그대로 맞는다). */
export interface DriftHudState {
  /** 쌓이는 중인 점수. */
  points: number;
  /** 배수 1~5. */
  combo: number;
  /** 다음 배수까지의 진행도(0~1). */
  comboProgress: number;
  /** 확정까지 남은 여유(1 = 미끄러지는 중 → 0 = 곧 확정). */
  grace: number;
  /** 지금 점수가 쌓이는 중. */
  sliding: boolean;
}

/** 드리프트가 끝난 순간: 확정(니트로로 들어감) 또는 실패(벽에 부딪혀 잃음). */
export interface DriftHudEvent {
  kind: 'banked' | 'failed';
  points: number;
  combo: number;
}

/** 닫힌 중심선(약 1m 간격, 수천 점). 그릴 때 단순화한다. */
export interface MinimapTrack {
  xs: Float64Array | number[];
  zs: Float64Array | number[];
}

export interface MinimapMarker {
  x: number;
  z: number;
  yaw: number;
  /** ghost = 기록 도전의 반투명한 차(속을 지도 바탕색으로 채운 흰 고리, 플레이어 아래 층). */
  kind: 'player' | 'rival' | 'ghost';
}

/** 화면의 네모(HUD 안 px). */
export interface ScreenBox {
  l: number;
  r: number;
  t: number;
  b: number;
}

/** 친구 방 레이스의 사람 한 명(나도). 판 내내 같은 객체를 두고 값만 고쳐 쓴다(매 프레임 읽는다). */
export interface RoomRacer {
  readonly id: number;
  readonly name: string;
  /** 고른 차 색(CSS 색 — 어두우면 밝힌 뒤의 것). 타워 띠 · 이름표 · 미니맵 점이 같이 쓴다. */
  readonly color: string;
  /** 사람끼리의 순위. 같은 기록은 같은 숫자다. */
  rank: number;
  /** 나와의 시간 차(ms, 부호 없이). 모르면 undefined — 빈칸으로 둔다. */
  gapMs: number | undefined;
  /** done = 완주, lost = 끊김(돌아올 수 있다), left = 나감 · 포기(돌아오지 않는다). */
  state: 'done' | 'lost' | 'left' | undefined;
  /** 차가 있는 자리(m)와 방향(미니맵). */
  x: number;
  z: number;
  yaw: number;
  /** 이름표 꼬리 끝(차 지붕 위 한 점)의 HUD 안 좌표(px)와 카메라까지의 거리(m). 차가 화면에 없거나 그려지지 않으면 거리가 Infinity. */
  tagX: number;
  tagY: number;
  distance: number;
  /** 카메라가 보는 쪽으로 내 차보다 앞선 거리(m, 뒤면 음수): (차 − 내 차) · 카메라가 보는 방향. 내 뒤로 간 차의 이름표를 뗀다. */
  forward: number;
}

/** 친구 방 레이스에서만 더 그리는 것(순위 배지는 HudState.position · totalCars에 사람만 센 값을 준다). 매 프레임 같은 객체를 고쳐 쓴다. */
export interface RoomHudState {
  /** 달리는 사람들(출발 자리 차례). 판 내내 같은 배열이고, 새 배열이면 새 판으로 본다. */
  racers: readonly RoomRacer[];
  /** racers 안의 내 자리. */
  me: number;
  /** 순위 차례(racers의 자리, 1등부터). */
  order: readonly number[];
  /** 화면에서 내 차가 차지한 네모. 후드 시점처럼 보이지 않으면 undefined. */
  car: ScreenBox | undefined;
  /** 출발 전이다: 서 있는 동안에는 모두에게 이름표를 붙인다. */
  grid: boolean;
  /** 내 인터넷이 끊겼다: 친구들의 순위 · 차이는 마지막으로 안 것이다. */
  offline: boolean;
}

/** 친구 방의 결승과 결과표에 서는 사람 한 명. 시각은 모두 출발 신호부터 센 ms다. */
export interface RoomFinisher {
  readonly id: number;
  readonly name: string;
  /** 차 이름. */
  readonly car: string;
  /** 띠의 색(사람은 RoomRacer.color와 같은 값, AI는 팀 색). */
  readonly color: string;
  /** 결승 기록(아직이거나 들어오지 못했으면 null). */
  ms: number | null;
  bestLapMs: number | null;
  /** 마친 랩 수. */
  laps: number;
  /** 결승선까지 남은 거리(m). 모르면 undefined. */
  leftM: number | undefined;
  /** 이때까지는 결승선을 지나지 않았다: 마지막 소식의 때(그 소식에 이미 결승선을 넘었으면 그 바로 앞 소식의 때). 이보다 이른 기록은 오지 않는다. */
  heardMs: number;
  /** out = 완주하지 못하고 멈췄다(마감 · 포기 · 나감), lost = 끊겼다(돌아올 수 있다). */
  state: 'out' | 'lost' | undefined;
}

/** 결과표에만 서는 AI 한 대. */
export interface RoomAiFinisher extends Pick<RoomFinisher, 'id' | 'name' | 'car' | 'color' | 'leftM'> {
  /** 결승 기록(아직이면 null). 판이 닫힐 때 달리고 있었으면 끝까지 달렸을 때의 기록이라 마감보다 늦을 수 있다. */
  ms: number | null;
}

/** 친구 방의 결승과 결과. */
export interface RoomFinishState {
  /** 사람들. 아직 달리는 사람끼리, 완주 못 한 사람끼리는 이 차례로 선다. */
  racers: readonly RoomFinisher[];
  /** 내 id. */
  me: number;
  /** 방이 내 결승 기록을 받았다: 내 PC가 잰 것이 아니라 방의 내 줄에 기록이 있다. */
  received?: boolean;
  /** 지금 내 연결이 끊겨 있다. 이어진 것 같아도 들어온 지 한참 지나도록 방이 내 기록을 받지 못했으면 끊긴 것이다. received가 아닌데 끊겼으면 내 순위를 비운다 — 다시 잇기 전에 판이 닫히면 내 기록은 없던 것이 된다. */
  offline?: boolean;
  laps: number;
  /** 지금(출발 신호부터 ms). */
  nowMs: number;
  /** 결승 마감. 1등이 들어오기 전이면 null. */
  deadlineMs: number | null;
  /** 결과표에 사이사이 세울 AI. 주지 않으면 사람만 선다. */
  ai?: readonly RoomAiFinisher[];
  /** 방이 판을 닫았다: 대기실로 돌아가기까지 남은 시간(ms). 닫히기 전이면 없다. */
  backMs?: number;
  /** 트랙 · 랩 · 시간대 · 날씨 한 줄. */
  course: string;
}

/** 반투명한 차 이름표 자리: HUD 안 화면 좌표(px, 이름표 꼬리 끝)와 크기 배수. */
export interface GhostTagPlacement {
  x: number;
  y: number;
  scale: number;
}

/**
 * 기록 도전 결과 종류 — `src/app/challengeOutcome.ts`의 OutcomeKind와 같은 목록(ui가 app을 가져오지 않게 따로 적는다.
 * 어긋나면 결과 판 시험이 outcomeView 결과를 그대로 넘기는 곳에서 타입 검사가 깨진다).
 */
export type ChallengeOutcomeKind =
  | 'first'
  | 'best'
  | 'unsaved'
  | 'carBest'
  | 'tie'
  | 'close'
  | 'slower'
  | 'unknown'
  | 'rivalWin'
  | 'rivalTie'
  | 'rivalClose'
  | 'rivalLose';

/**
 * 기록 도전 결과 판에 그릴 것(`src/app/challengeOutcome.ts`의 OutcomeView가 그대로 맞는다).
 * tone: best = 보라(--best), gain = 초록(--gain), behind = 노랑(--caution) — 숫자에만. 없으면 흰색.
 */
export interface ChallengeResultView {
  /**
   * 결과 종류. best면 제목이 보라 판이 되고 차이 숫자(gain)가 1.5초 크게 떴다가 돌아온다(rivalWin은 차이만 — 제목 판 없음).
   * rivalLose + mine best(졌지만 내 신기록 — 제목 「내 최고 기록 경신」)는 제목만 같은 보라 판.
   */
  kind?: ChallengeOutcomeKind;
  title?: string;
  /** 어느 서킷 · 시간대 · 날씨의 기록인가(레이스 결과의 작은 줄과 같은 꼴). */
  subtitle?: string;
  /** name = k가 상대 닉네임(이름표가 아니라 사람 이름 — 랭킹 줄의 닉네임처럼 흰 글자, 넘치면 말줄임). */
  rows: readonly { k: string; v: string; tone?: 'best' | 'gain' | 'behind'; name?: true }[];
  note?: string;
  /** 상대와 견준 판(kind rival*)의 내 기록 소식(첫 기록·신기록·첫 기록인지 모름): 순위 줄은 kind 대신 이것으로 선다. 없으면 kind로. */
  mine?: Extract<ChallengeOutcomeKind, 'first' | 'best' | 'unknown'>;
  /** 온라인 기록판 순위 줄의 첫 상태(올리는 판만 — 없으면 순위 줄 없음, 첫 기록·신기록·첫 기록인지 모르는 판에만 그린다). 늦게 온 답은 Hud.setChallengeRank. */
  online?: RankState;
}

export type NotifyKind = 'info' | 'record' | 'warning';
