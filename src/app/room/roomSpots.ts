import { CARS, carById } from '../../data/cars';
import { ROOM_MAX, type RoomView } from '../../online/room/protocol';
import type { GridBox } from '../../render/track/roadStage';
import { roomGrid, type GridSlot } from '../../sim/race/roomGrid';
import type { CarSpec } from '../../sim/vehicle/types';
import { lobbyAi } from './lobbyAi';
import { ROLL_FROM } from './parkMotion';

/** 대기실의 출발 자리에 선(설) 차 하나. */
export interface Spot {
  /** 사람 `p<번호>` · AI `ai<번호>`. 자리가 바뀌어도 그대로다. */
  readonly key: string;
  readonly human: boolean;
  /** 선수 번호 또는 AI 번호. */
  readonly id: number;
  /** 닉네임(사람이 지은 글) 또는 드라이버 이름. */
  readonly name: string;
  readonly spec: CarSpec;
  /** null = 그 차의 기본 색. */
  readonly paint: number | null;
  readonly slot: GridSlot;
  /** 앞줄에서 앞으로(m, 앞줄이 0이고 뒤로 갈수록 −). */
  readonly ahead: number;
  readonly mine: boolean;
  readonly host: boolean;
  readonly ready: boolean;
  /** 전조등을 켠다: 방장이거나 준비했다. */
  readonly lit: boolean;
  /** 지금 트랙을 달리는 중이라 자리가 비어 있다(목록의 「2/2」와 같은 잣대 — ui/online/roomModel.ts). */
  readonly away: boolean;
}

/** 이 방의 모두가 설 자리(다음 판의 출발 자리 그대로 — 사람, AI 차례). me = 내 선수 번호, startS · length = 트랙의 출발선과 길이. */
export function spotsOf(room: RoomView, me: number, startS: number, length: number): Spot[] {
  const seated = [...new Set([...room.grid, ...room.seats.map((s) => s.id)])].flatMap((id) => room.seats.find((s) => s.id === id) ?? []);
  const grid = roomGrid(seated.length, room.ai.length, startS, length);
  const front = roomGrid(1, 0, startS, length).humans[0]!.s;
  // 이음매를 넘어가면 진행거리가 처음부터 다시 센다
  const aheadOf = ({ s }: GridSlot): number => (s > front ? s - length : s) - front;
  const running = room.phase === 'race' ? (room.race?.runners ?? []).filter((r) => !r.out) : [];
  const humans = seated.map((s, i): Spot => {
    const slot = grid.humans[i]!, host = s.id === room.hostId;
    return {
      key: `p${s.id}`, human: true, id: s.id, name: s.nick, spec: carById(s.carId) ?? CARS[0]!, paint: s.paint, slot, ahead: aheadOf(slot),
      mine: s.id === me, host, ready: s.ready, lit: (host || s.ready) && !s.lost, away: !s.ready && running.some((r) => r.id === s.id),
    };
  });
  const ais = lobbyAi(room).map(({ spec, paint, driver }, i): Spot => {
    const id = room.ai[i]!, slot = grid.ai[i]!;
    return { key: `ai${id}`, human: false, id, name: driver.name, spec, paint, slot, ahead: aheadOf(slot), mine: false, host: false, ready: false, lit: true, away: false };
  });
  return [...humans, ...ais];
}

/** 한 줄에 나란히 서는 사람 수(roomGrid). */
const ABREAST = 4;
/** 칸의 앞 선은 차 원점에서 이만큼(m) 앞(코가 가장 긴 차도 밟지 않는다) · 앞 선의 길이(m, trackMaterials.ts). */
export const BOX_FRONT = 2.8, BOX_WIDTH = 2.5;

/**
 * 노면에 그릴 출발 칸. 빈자리까지 모두 그린다(사람 줄 끝까지 + 그 뒤로 AI가 가장 많을 때의 자리) — 한 명 들어오거나 AI를 더할 때마다
 * 칸이 생기지 않고, 사람의 줄이 늘 때만 바뀐다.
 */
export function boxesOf(humans: number): GridBox[] {
  const rows = Math.max(1, Math.ceil(humans / ABREAST)), start = 1000;
  const grid = roomGrid(rows * ABREAST, ROOM_MAX - (rows - 1) * ABREAST - 1, start, 2 * start);
  return [...grid.humans, ...grid.ai].map(({ s, lateral }) => ({ back: start - s - BOX_FRONT, lateral }));
}

/** 차 두 대가 스치지 않는 가로 간격(m). */
const CLEAR = 2;
/** 이만큼(m) 뒤까지 본다: 굴러오기 시작하는 곳에 선 차까지(차 한 대 길이 더). */
const LOOK_BACK = ROLL_FROM + 5;
/** 가운데(두 AI 줄 사이) 말고 바깥으로 돌아오는 길(도로 가운데에서 m). */
const OUTSIDE = 5.7;

/**
 * 뒤에서 굴러올 때 자리에서 왼쪽으로 비켜 올 거리(m). 0 = 곧장 · null = 서 있는 차들에 막혀 길이 없다.
 * AI는 가운데에서 3m씩 비켜 서므로(엇갈린 줄) 그 사이나 바깥으로 지나온다.
 */
export function approach(to: { ahead: number; lateral: number }, others: readonly { ahead: number; lateral: number }[]): number | null {
  const behind = others.filter((o) => o.ahead < to.ahead - 1 && o.ahead > to.ahead - LOOK_BACK);
  const open = (lane: number): boolean => behind.every((o) => Math.abs(o.lateral - lane) >= CLEAR);
  if (open(to.lateral)) return 0;
  const lane = Math.abs(to.lateral) < 4 ? 0 : Math.sign(to.lateral) * OUTSIDE;
  return open(lane) ? lane - to.lateral : null;
}
