import { CLOSE } from './protocol';
import type { Away, ClientMsg, RaceView, ResultRow, RoomConfig, RoomView, RunnerView, SeatView, ServerMsg } from './protocol';

/**
 * 친구 방의 상태(설계 4-3): 방 규칙(step.ts)이 쥐는 값의 꼴과, 그 값만 보고 셈하는 것들(보이는 방 · 출발 자리 · 깨울 시각 · 다음 방장).
 * 방 객체는 언제든 메모리에서 내려갔다가 core(저장소)와 conns(소켓 첨부)만으로 되살아난다
 * → 두 값에는 JSON으로 왕복해도 같은 것만 둔다(undefined · Map · Set · -0 없음). 시각은 모두 서버 시각(ms).
 */

/** 끊긴 사람의 줄을 남겨 두는 시간. 방장이면 이만큼 지나야 자리를 넘긴다. */
export const LOST_MS = 30_000;
/** 이어진 사람이 없는 방을 남겨 두는 시간(방장이 새로 고쳐도 보낸 링크가 살아 있게). */
export const EMPTY_MS = 10 * 60_000;
/** 대기실에서 아무 말도 조작도 없으면 닫는 시간. */
export const IDLE_MS = 30 * 60_000;
/** 방의 수명. */
export const LIFE_MS = 6 * 3_600_000;

/** 달리다 끊긴 사람을 기다려 주는 시간. 지나면 「끝난 사람」으로 쳐서, 나머지가 모두 끝났으면 판을 닫는다. */
export const GONE_MS = 15_000;
/** 마감 뒤에 늦게 닿는 보고를 기다리는 시간. */
export const REPORT_MS = 5000;
/** 결과를 보이는 시간. */
export const RESULTS_MS = 8000;
/** 아무도 들어오지 못하는 판의 상한(GO부터). */
export const raceCapMs = (laps: number): number => Math.min(20 * 60_000, laps * 4 * 60_000);
/**
 * 판이 아무리 늦어도 끝나는 때(서버 시각): 마감 + 5초, 1등이 없으면 판의 상한. 마감이 정해지면 상한은 보지 않는다
 * — 상한 바로 앞에서 1등이 들어와도 화면에 알린 30초를 지킨다(그래도 상한에서 40초를 넘지 않는다).
 */
export const raceEndsBy = ({ goAt, deadlineMs }: Pick<RaceView, 'goAt' | 'deadlineMs'>, laps: number): number =>
  // 기록에는 소수가 있지만 알람은 정수 ms로만 맞춘다. 내림하면 제 시각보다 먼저 울려 헛되이 다시 맞추게 된다
  goAt + (deadlineMs === null ? raceCapMs(laps) : Math.ceil(deadlineMs) + REPORT_MS);

export interface CarPick { carId: string; paint: number | null; carClass: string }

/** 방에 앉은 사람. 연결마다의 값(준비 · 버전)은 Conn에 있다. */
export interface Seat extends CarPick {
  id: number;
  nick: string;
  slot: number;
  wins: number;
  /** 몇 번째로 들어왔나(RoomCore.joins). */
  joined: number;
  /** 끊긴 시각(이어져 있으면 null). */
  lostAt: number | null;
  /** 마지막으로 쓴 입장권의 발급 시각. */
  lastIat: number;
  /** 재입장 토큰의 해시. 토큰 자체는 저장하지 않는다. */
  resumeHash: string | null;
  /** 이 자리를 쥔 창(첫인사의 창 번호). */
  win: string;
  /** 이 방에서 도배로 닫힌 횟수. 나갔다 들어와도 이어 센다. */
  floods: number;
}

/**
 * 자리가 없어진 사람(at = 없어진 시각). 마지막 입장권은 옛 입장권으로 다시 앉지 못하게 잠깐, 도배로 닫힌 횟수는 나갔다 들어와 지우지 못하게
 * 방이 끝날 때까지 기억한다.
 */
export interface Left { id: number; iat: number; at: number; floods: number }

/** 달리는 사람. 보이는 것에 셈에만 쓰는 칸을 더했다(raceView가 칸을 골라 싣는다). */
export interface Runner extends RunnerView {
  /** 알고 있는 달린 거리(출발선 기준 m). 「완주 못 함」끼리의 차례를 정한다. */
  distance: number;
}
export interface Race extends Omit<RaceView, 'runners'> { runners: Runner[] }

/** 저장소에 두는 값. 바뀔 때만 쓴다(무료 저장 한도). */
export interface RoomCore {
  /** 이 꼴을 바꾸면 올린다(운전기의 생성자도). 배포할 때 달리던 방이 옛 꼴로 되살아나 어긋나지 않게 — 버전이 다르면 없는 방으로 친다. */
  v: 1;
  code: string;
  createdAt: number;
  /** 방장. 레이스 · 결과 중에 방장이 나가면 대기실로 돌아올 때까지 자리에 없는 사람일 수 있다. */
  hostId: number;
  /** 지금까지 자리에 앉은 횟수. 0이면 아직 만들지 않은 방이다. */
  joins: number;
  /** 들어온 순서. */
  seats: Seat[];
  banned: number[];
  left: Left[];
  config: RoomConfig;
  /** AI 번호(작은 것부터). */
  ai: number[];
  phase: 'lobby' | 'race' | 'results';
  raceNo: number;
  /** 지난 판의 순위 차례(선수 번호, 1등부터). */
  lastOrder: number[];
  race: Race | null;
  results: ResultRow[] | null;
  /** 결과를 그만 보일 시각(결과 단계에서만). 판이 끝날 시각은 적지 않고 셈한다(phaseEnd). */
  resultsUntil: number | null;
  /** 대기실에서 마지막으로 무언가 한 시각(1분 단위로만 적는다). 빈 방이면 비게 된 시각. */
  idleSince: number;
}

/** 소켓마다의 값(휴면에서 살아남게 소켓 첨부에 둔다). 이어진 사람 = 여기 있는 사람이고, 한 사람에 하나뿐이다. */
export interface Conn {
  cid: string;
  id: number;
  build: string;
  ready: boolean;
  away: Away;
  pct: number | null;
  visible: boolean;
}

export interface Room { core: RoomCore; conns: Conn[] }

/** 새 재입장 토큰. 규칙은 hash만 저장하고 token은 welcome에 실어 보내기만 한다. */
export interface Resume { token: string; hash: string }

/** 규칙이 그대로 받는 메시지. 출발만은 부르는 쪽이 난수와 예산을 붙여 start 사건으로 바꾼다. */
export type RoomMsg = Exclude<ClientMsg, { t: 'start' }>;

export type RoomEvent =
  /** 입장권으로 들어옴(서명은 부르는 쪽이 확인했다). win · again = 첫인사의 창 번호와 「이 방에 들어온 적 있음」. */
  | { e: 'join'; cid: string; id: number; nick: string; iat: number; build: string; create: boolean; car: CarPick; win: string; again: boolean; resume: Resume }
  /** 재입장 토큰으로 다시 이음(hash = 받은 토큰의 해시). */
  | { e: 'resume'; cid: string; hash: string; build: string; resume: Resume }
  | { e: 'msg'; cid: string; msg: RoomMsg }
  /** 출발(seed = 이 판의 무작위 시드, barred = 하루 예산이 다해 새 레이스를 막는다). */
  | { e: 'start'; cid: string; without: number[]; seed: number; barred: boolean }
  | { e: 'drop'; cid: string }
  /** 너무 많이 보냈다(재는 것은 부르는 쪽, 닫기와 차단은 규칙이 한다). */
  | { e: 'flood'; cid: string }
  | { e: 'wake' };

export type Effect =
  /** 'all' = 돌려준 방의 conns 모두. */
  | { x: 'send'; to: 'all' | string; msg: ServerMsg }
  | { x: 'close'; cid: string; code: number }
  /** 알람을 이 시각으로 바꾼다(null = 끈다). */
  | { x: 'wake'; at: number | null }
  /** 방을 지운다(저장소 · 알람 모두). 이때 돌려준 core는 저장하지 않는다. */
  | { x: 'end' };

/** 아직 아무도 들어오지 않은 방. 첫 입장(create)이 방으로 만든다. 방은 게임을 몰라 처음 설정도 부르는 쪽이 준다. */
export function newRoom(code: string, config: RoomConfig, now: number): Room {
  return {
    core: {
      v: 1, code, createdAt: now, hostId: 0, joins: 0, seats: [], banned: [], left: [], config, ai: [],
      phase: 'lobby', raceNo: 0, lastOrder: [], race: null, results: null, resultsUntil: null, idleSince: now,
    },
    conns: [],
  };
}

export const seatOf = (core: RoomCore, id: number): Seat | undefined => core.seats.find((s) => s.id === id);

/** 이어진 소켓이 없는데 끊긴 줄 모르는 자리(방 객체가 다시 시작하면 소켓이 끊김 사건 없이 사라질 수 있다). */
export const vanished = ({ core, conns }: Room): Seat[] => core.seats.filter((s) => s.lostAt === null && !conns.some((c) => c.id === s.id));

/** 다음 판의 출발 자리 차례: 지난 판에 없던 사람이 맨 앞(들어온 순서), 그 뒤로 지난 판 순위의 역순. 첫 판은 모두 들어온 순서다. */
export function gridOrder(core: RoomCore): number[] {
  const fresh = core.seats.map((s) => s.id).filter((id) => !core.lastOrder.includes(id));
  return [...fresh, ...core.lastOrder.filter((id) => seatOf(core, id)).reverse()];
}

/**
 * 끊긴 자리를 치울 시각(null = 이어져 있거나, 달리던 사람이라 판이 끝날 때까지 남긴다). 포기한 사람은 더 달리지 않으니 30초다.
 * 결과를 보이는 8초 동안은 아무도 치우지 않는다 — 판이 끝날 때까지 기다려 준 사람이 돌아와 결과를 볼 틈을 주고, 대기실로 갈 때 함께 치운다.
 */
export function expiresAt(core: RoomCore, seat: Seat): number | null {
  if (seat.lostAt === null || core.phase === 'results') return null;
  const running = core.phase === 'race' && core.race?.runners.some((r) => r.id === seat.id && !r.out);
  return running ? null : seat.lostAt + LOST_MS;
}

/** 그 사람 때문에 더 기다릴 시각: 끝났으면 없음(-Infinity), 달리는 중이면 끝없이(Infinity), 끊겼으면 끊긴 지 15초까지. */
function waitsFor(core: RoomCore, { id, ms, out }: Runner): number {
  if (ms !== null || out) return -Infinity;
  const lostAt = seatOf(core, id)?.lostAt ?? null;
  return lostAt === null ? Infinity : lostAt + GONE_MS;
}

/** 지금 단계가 스스로 끝날 시각(대기실이면 null). 달리는 판은 모두 끝났으면 바로, 아니면 raceEndsBy다. */
export function phaseEnd(core: RoomCore): number | null {
  const { phase, race } = core;
  if (phase !== 'race' || !race) return core.resultsUntil;
  return Math.min(raceEndsBy(race, core.config.laps), Math.max(...race.runners.map((r) => waitsFor(core, r))));
}

/**
 * 방장이 되어야 할 사람(대기실에서, 시각이 지난 끊긴 자리를 치운 뒤에 묻는다). 지금 방장의 줄이 남아 있으면 그대로이고, 없으면 이어진 사람 가운데
 * 준비했거나 화면을 보고 있는 사람 먼저, 그다음 들어온 순서. 이어진 사람이 없으면 그대로 둔다(누가 돌아오면 그때 다시 묻는다).
 */
export function pickHost({ core, conns }: Room): number {
  if (seatOf(core, core.hostId)) return core.hostId;
  const here = core.seats.flatMap((s) => conns.filter((c) => c.id === s.id));
  return (here.find((c) => c.ready || c.visible) ?? here[0])?.id ?? core.hostId;
}

/** 방을 닫을 시각과 닫는 코드(null = 지금 단계에서는 닫지 않는다). 유휴와 수명은 대기실에서만 본다 — 달리는 판과 결과는 끝까지 보인다. */
export function roomClosing({ core, conns }: Room): { at: number; code: number } | null {
  const empty = conns.length === 0;
  if (core.phase !== 'lobby' && !empty) return null;
  const quiet = core.idleSince + (empty ? EMPTY_MS : IDLE_MS), old = core.createdAt + LIFE_MS;
  return core.phase === 'lobby' && old < quiet ? { at: old, code: CLOSE.expired } : { at: quiet, code: CLOSE.idle };
}

/** 다음에 방을 깨울 시각(알람은 하나뿐이다). 이미 지났으면 지금, 기다릴 일이 없으면 null. */
export function nextWake(room: Room, now: number): number | null {
  if (room.core.joins === 0) return null;
  const times = [roomClosing(room)?.at ?? null, phaseEnd(room.core), ...room.core.seats.map((s) => expiresAt(room.core, s))].filter((at) => at !== null);
  return times.length > 0 ? Math.max(now, Math.min(...times)) : null;
}

/**
 * 끊긴 자리의 버전은 비운다: 버전은 연결의 값이라 끊기면 모르고(새로 고침해 새 버전으로 올 수 있다),
 * 이어지지 않은 사람은 출발 명단에 들지 않아 버전이 섞였다고 짚을 까닭도 없다.
 */
const NO_CONN: Omit<Conn, 'cid' | 'id' | 'visible'> = { build: '', ready: false, away: null, pct: null };

function seatView(s: Seat, conn: Conn | undefined): SeatView {
  const { ready, away, pct, build } = conn ?? NO_CONN;
  return { id: s.id, nick: s.nick, slot: s.slot, carId: s.carId, paint: s.paint, carClass: s.carClass, wins: s.wins, ready, away, pct, lost: !conn, build };
}

/** 모두에게 보이는 판. 셈에만 쓰는 칸은 싣지 않는다. */
export function raceView({ goAt, seed, poseHz, runners, ai, aiClass, deadlineMs }: Race): RaceView {
  return {
    goAt, seed, poseHz, ai, aiClass, deadlineMs,
    runners: runners.map(({ id, nick, carId, paint, laps, ms, bestLapMs, out }) => ({ id, nick, carId, paint, laps, ms, bestLapMs, out })),
  };
}

/** 모두에게 보이는 방. 비밀(토큰 해시 · 입장권 시각 · 내보낸 명단)은 싣지 않는다. */
export function viewOf({ core, conns }: Room): RoomView {
  return {
    code: core.code, hostId: core.hostId, phase: core.phase, raceNo: core.raceNo, config: core.config,
    seats: core.seats.map((s) => seatView(s, conns.find((c) => c.id === s.id))),
    grid: gridOrder(core), ai: core.ai, race: core.race && raceView(core.race), results: core.results,
    resultsUntil: core.resultsUntil,
  };
}
