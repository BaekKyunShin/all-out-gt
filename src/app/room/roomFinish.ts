import { smoothstep } from '../../core/math';
import { carById } from '../../data/cars';
import { shortName } from '../../data/drivers';
import { trackById } from '../../data/tracks';
import type { RoomView } from '../../online/room/protocol';
import { raceEndsBy, RESULTS_MS } from '../../online/room/state';
import { SIM_STEP } from '../../sim/step';
import { finishCard, type FinishCard } from '../../ui/hud/roomFinishModel';
import { resultBoard, type ResultBoard } from '../../ui/hud/roomResultsModel';
import type { RoomFinisher, RoomFinishState } from '../../ui/hud/types';
import { TIME_LABEL, WEATHER_LABEL } from '../../ui/menu/model';
import { SHOW } from '../showtime';
import { friendPaint } from './friendPaint';
import type { RoomSession } from './roomSession';
import { roomSetup } from './roomSetup';

/** 친구 방의 결승과 결과(순수): 판(RoomSession)과 방 → 화면 부품이 받는 값, 그리고 지금 무엇을 띄울지. */

const TICK_MS = SIM_STEP * 1000;
/** 카드를 보이는 시간(ms). 지나면 결과표다 — 혼자 하는 레이스와 같다. */
const CARD_MS = SHOW.results * 1000;
/** 들어온 지 이만큼 지나도 방이 내 기록을 받지 못했으면 끊긴 것으로 친다: 연결은 산 것 같은데 보고만 막혀 있다. */
const RECEIPT_MS = 2000;
/** 결과를 다 보일 때가 지나도, 이어져 있으면 이만큼은 방이 데려가기를 기다린다. */
const RETURN_MS = 1000;

/** RoomSession에서 읽는 것. */
export type FinishRun = Pick<RoomSession, 'goAt' | 'finishM' | 'me' | 'runners' | 'bots' | 'nowMs' | 'ticks' | 'endedMs' | 'offline' | 'held' | 'current' | 'aiMs' | 'aiLeftM'> & {
  readonly order: Pick<RoomSession['order'], 'order'>;
  readonly race: { readonly entrants: readonly { readonly progress: { readonly distance: number; readonly bestLapMs?: number } }[] };
};

export interface RoomFinish {
  /** 종료 시계(마감이 정해진 뒤). */
  clock: RoomFinishState | undefined;
  /** 내가 들어왔거나 들어오지 못하게 된 순간의 카드. 결과표가 뜨면 없다. */
  card: FinishCard | undefined;
  board: ResultBoard | undefined;
  /** 위아래 검은 띠의 두께(Showtime.letterbox와 같은 자). */
  bars: number;
  /** Enter로 먼저 나갈 수 있다: 결과표에 그렇게 쓰여 있거나, 끊긴 채 내 판이 끝났다(카드가 뜬 동안에도 — 결승 보고는 다시 이어지면 간다). */
  canLeave: boolean;
  /** 결과까지 끝났는데 방이 데려가지 않는다(끊겼다): 스스로 돌아간다. */
  over: boolean;
}

/** 지금 띄울 것(매 프레임). 방이 다른 판으로 넘어갔으면 없다. */
export function roomFinish(run: FinishRun): RoomFinish | undefined {
  const { current: room, nowMs, endedMs } = run;
  if (!room?.race) return undefined;
  const { deadlineMs } = room.race, until = room.resultsUntil ?? raceEndsBy(room.race, room.config.laps) + RESULTS_MS;
  const s = endedMs === undefined && deadlineMs === null ? undefined : finishState(run, room); // 아직 아무 일도 없다(달리는 동안 거의 늘)
  const since = endedMs === undefined ? -Infinity : Math.max(0, nowMs - endedMs);
  const board = s && since >= CARD_MS ? resultBoard(s) : undefined;
  return {
    clock: deadlineMs === null ? undefined : s,
    card: s && since >= 0 && !board ? finishCard(s) : undefined,
    board,
    bars: SHOW.finishBars * smoothstep(0, 0.6, since / 1000),
    canLeave: board?.leave ?? (since >= 0 && !!s?.offline),
    // 자다 깨어 다시 재지 못하면 시각이 서 있어 그때가 오지 않는다. 결과는 이미 보았다
    over: run.goAt + nowMs >= until + (run.offline ? 0 : RETURN_MS) || (room.phase === 'results' && run.offline && run.held),
  };
}

/** 판과 방 → 결승 · 결과의 값. */
export function finishState(run: FinishRun, room: RoomView): RoomFinishState {
  const { me, runners, nowMs, endedMs, finishM } = run, race = room.race!;
  const mine = run.race.entrants[0]!.progress, received = race.runners[me]!.ms !== null;
  const racers = runners.map(({ id, nick, carId, paint, log, ms, gone }, i): RoomFinisher => {
    const { laps, bestLapMs } = race.runners[i]!, who = { id, name: nick, car: carById(carId)?.model ?? '', color: friendPaint({ carId, paint }).mark, ms, laps };
    if (i === me) {
      return {
        ...who, bestLapMs: bestLapMs ?? (ms === null ? null : (mine.bestLapMs ?? null)),
        leftM: Math.max(0, finishM - mine.distance), heardMs: run.ticks * TICK_MS, state: ms === null && endedMs !== undefined ? 'out' : undefined,
      };
    }
    return {
      ...who, bestLapMs,
      leftM: log.lastTick > 0 ? Math.max(0, finishM - log.distanceAt(log.lastTick)!) : undefined, // 0틱은 출발 자리다
      heardMs: log.lastBefore(finishM) * TICK_MS, state: gone === 'left' ? 'out' : gone,
    };
  });
  return {
    // 닫힌 뒤의 차례는 방이 정한다: 완주하지 못한 사람끼리는 달린 거리 순인데, 그 거리는 방이 안다
    racers: room.results ? room.results.flatMap(({ id }) => racers.find((r) => r.id === id) ?? []) : run.order.order.map((i) => racers[i]!),
    me: runners[me]!.id, laps: room.config.laps, nowMs, deadlineMs: race.deadlineMs, course: courseLine(room, runners[me]!),
    received, offline: run.offline || (runners[me]!.ms !== null && !received && nowMs - endedMs! >= RECEIPT_MS),
    ai: run.bots.map(({ driver, spec, color }, i) => ({ id: race.ai[i]!, name: shortName(driver), car: spec.model, color, ms: run.aiMs(i), leftM: run.aiLeftM(i) })),
    ...(room.resultsUntil === null ? {} : { backMs: room.resultsUntil - run.goAt - nowMs }),
  };
}

function courseLine({ config }: RoomView, car: FinishRun['runners'][number]): string {
  const { trackId, laps, timeOfDay, weather } = roomSetup(config, car, 0);
  return [trackById(trackId!)!.name.ko, `${laps}랩`, TIME_LABEL[timeOfDay], WEATHER_LABEL[weather]].join(' · ');
}
