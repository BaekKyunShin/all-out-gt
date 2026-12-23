import { Scene } from 'three';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { carById } from '../../data/cars';
import { COAST_CIRCUIT } from '../../data/tracks/coast';
import type { RoomClient } from '../../online/room/client';
import type { RaceView } from '../../online/room/protocol';
import { accountKey } from '../../save/accountKeys';
import { AiDriver } from '../../sim/ai/driver';
import { buildRacingLine } from '../../sim/ai/racingLine';
import { SIM_STEP } from '../../sim/step';
import { buildTrack } from '../../sim/track/track';
import { calibrate } from '../../sim/vehicle/calibrate';
import { emptyInput, FULL_ASSISTS } from '../../sim/vehicle/types';
import { Vehicle } from '../../sim/vehicle/vehicle';
import type { App } from '../App';
import { Rivals } from '../Rivals';
import { closeGame, FRAME, FRIEND, inside, ME, meet, openGame, pass } from './roomAppTestKit';
import { RoomSession } from './roomSession';

/**
 * 친구 방의 판은 아무것도 남기지 않는다(설계 5-2): 끝까지 달리는 동안 localStorage 쓰기 0 · /api 요청 0 · 계정 사본 그대로.
 * 로그인한 진짜 App의 방 연결에 진짜 방 규칙과 친구 한 명을 잇는다(roomAppTestKit).
 */

const track = buildTrack(COAST_CIRCUIT.layout);
const line = buildRacingLine(track, { margin: 1.5, lateralAccel: 10, brakeAccel: 9, topSpeed: 90 });

/** 한 PC가 달리는 판. 화면 한 장마다 update를 부른다. */
interface Driving { update(): void; ms(): number | null }

/** RoomSession으로 끝까지 달리는 PC(운전은 AI). */
function drive(client: RoomClient, race: RaceView, id: number, pace: number): Driving & { session: RoomSession } {
  const car = new Vehicle(calibrate(carById(race.runners.find((r) => r.id === id)!.carId)!));
  const ai = new Rivals(new Scene(), track, line);
  const driver = new AiDriver(track, line, car, { pace, seed: id, gripScale: 1 });
  const session = new RoomSession(race, {
    client, track, startS: COAST_CIRCUIT.startS, gripScale: 1, assists: FULL_ASSISTS, car, ai, devModel: true,
    drive: (cars, input) => driver.update(SIM_STEP, cars, input),
  });
  return { session, update: () => void session.update(emptyInput()), ms: () => session.ms };
}

let app: App | undefined;
beforeAll(async () => {
  await page.viewport(320, 180);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
  sessionStorage.clear();
  if (!app) return;
  closeGame(app);
  app = undefined;
});

/**
 * 방을 만들고 친구와 한 바퀴를 끝까지 달린 뒤 대기실로 돌아온다. mine = 출발 소식을 듣고 내 차를 달리게 하는 쪽.
 * 방에 들어간 뒤부터 돌아올 때까지의 저장과 요청을 돌려준다.
 */
async function playRace(mine: (app: App, race: RaceView) => Driving) {
  const asked: string[] = [], writes: string[] = [];
  const running = app = await openGame(asked);
  expect(localStorage.getItem(accountKey(ME.id, 'race'))).toContain('70000');
  const { friend } = await meet(running);

  const before = JSON.stringify({ ...localStorage });
  asked.length = 0;
  for (const how of ['setItem', 'removeItem', 'clear'] as const) {
    const real = Storage.prototype[how] as (this: Storage, ...a: string[]) => void;
    vi.spyOn(Storage.prototype, how).mockImplementation(function (this: Storage, ...a: string[]) {
      if (this === localStorage) writes.push(`${how} ${a[0]}`);
      real.apply(this, a);
    });
  }

  let me: Driving | undefined, other: ReturnType<typeof drive> | undefined;
  running.room.on((news) => { if (news.t === 'go') me = mine(running, news.race); });
  friend.on((news) => { if (news.t === 'go') other = drive(friend, news.race, FRIEND.id, 0.9); });
  running.room.send({ t: 'start', without: [] });
  const phase = (): string => running.room.view()!.room!.phase;
  const run = async (until: () => boolean): Promise<void> => {
    for (let k = 0; k < 6000 && !until(); k++) {
      await pass(FRAME);
      me?.update();
      other?.update();
    }
    expect(until()).toBe(true);
  };
  await run(() => phase() === 'results');
  const { results } = running.room.view()!.room!;
  await run(() => phase() === 'lobby');
  expect(me!.ms(), '내 차가 결승까지 달렸다').not.toBeNull();
  // 달리는 동안 미뤄 둔 쓰기(DeferredWriter)가 있었다면 여기서 나간다
  running.menu.go('main');
  running.game.showMenu();
  document.dispatchEvent(new Event('visibilitychange'));
  window.dispatchEvent(new Event('pagehide'));
  await pass(2000);
  friend.leave();
  return { asked, writes, kept: JSON.stringify({ ...localStorage }) === before, results: results!, me: me!, other: other! };
}

describe('친구 방의 판은 아무것도 남기지 않는다', () => {
  it('방 판 묶음(RoomSession)으로 친구 · AI와 끝까지 달리는 동안 저장도 요청도 없고, 두 화면의 순위와 공식 결과가 같다', { timeout: 300_000 }, async () => {
    let session: RoomSession | undefined;
    const got = await playRace((app, race) => {
      const mine = drive(app.room.client!, race, ME.id, 0.97);
      ({ session } = mine);
      return mine;
    });
    expect({ writes: got.writes, asked: got.asked, kept: got.kept }).toEqual({ writes: [], asked: [], kept: true });

    expect(session!.race.entrants.length).toBe(2); // 나와 AI 하나
    expect(got.results.map(({ id, rank, ms }) => ({ id, rank, ms }))).toEqual([
      { id: ME.id, rank: 1, ms: got.me.ms() },
      { id: FRIEND.id, rank: 2, ms: got.other.ms() },
    ]);
    // 자세가 오갔다: 먼저 들어온 내 차는 친구 화면에서 결승 뒤에도 달린다. 마지막 사람이 들어오면 방이 곧 결과로 넘어가 그 뒤의 자세는 오지 않는다
    const heard = ({ runners, me }: RoomSession): number => runners[1 - me]!.log.lastTick * SIM_STEP * 1000;
    expect(heard(got.other.session)).toBeGreaterThan(got.me.ms()! + 200);
    expect(heard(session!)).toBeGreaterThan(got.other.ms()! - 300);
    const ids = ({ order, runners }: RoomSession): number[] => order.order.map((i) => runners[i]!.id);
    expect([ids(session!), ids(got.other.session)]).toEqual([[ME.id, FRIEND.id], [ME.id, FRIEND.id]]);
  });

  it('게임으로 끝까지 달려도 저장도 요청도 없고, 화면의 순위가 공식 결과와 같다', { timeout: 300_000 }, async () => {
    const finished = vi.fn();
    const got = await playRace((app) => {
      const { game } = app;
      const { onRaceFinished } = game;
      game.onRaceFinished = (r) => {
        finished();
        onRaceFinished?.(r);
      };
      Object.assign(game, { autopilot: true }); // 주소의 autopilot은 메뉴를 건너뛰어 방에 들어갈 수 없다
      // 앱이 스스로 달리러 나간다: 대기실이 화면에 없던 방이라 짧게 어두워진 사이에 바뀐다
      let mine: RoomSession | undefined;
      return {
        update() {
          inside(app).frame(performance.now());
          mine ??= game.room;
        },
        ms: () => mine?.ms ?? null,
      };
    });
    expect({ writes: got.writes, asked: got.asked, kept: got.kept }).toEqual({ writes: [], asked: [], kept: true });
    expect(finished).not.toHaveBeenCalled();
    expect(got.results.map(({ id, rank, ms }) => ({ id, rank, ms }))).toEqual([
      { id: ME.id, rank: 1, ms: got.me.ms() },
      { id: FRIEND.id, rank: 2, ms: got.other.ms() },
    ]);
  });
});
