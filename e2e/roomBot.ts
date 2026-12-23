import { PASSWORD, RoomBot, roomConfig, signIn, type BotRun } from '../server/roomBots';
import { fromBase64 } from '../src/core/base64';
import { carById } from '../src/data/cars';
import { POSE_TICKS, type PoseSample } from '../src/online/room/poseCodec';
import type { RoomRequest } from '../src/online/types';
import { decodeInputs } from '../src/sim/race/ghostCodec';
import { frameOf } from '../src/sim/race/ghostRecorder';
import fixture from '../src/sim/race/lapFixture.json';
import { LogPlayer } from '../src/sim/race/soloReplay';
import { soloStart, startSoloRun, type SoloKey } from '../src/sim/race/soloStart';

/**
 * 친구 방 E2E(e2e/room.spec.ts)의 화면 없는 친구: 손 도구 · 서버 시험이 쓰는 방 봇(server/roomBots.ts)이 911로 키보드 한 바퀴 고정본을 달린다.
 * 그래서 이 친구의 기록은 언제나 고정본의 랩이다. 방은 늘 해안 코스 · 낮 · 맑음 · 한 바퀴로 짓는다.
 *
 * Vite runnerImport로만 불러온다: src/data가 JSON을 가져오는 줄(import 속성 없음)을 Playwright의 ESM 로더가 읽지 못한다.
 */

/** 고정본 한 바퀴를 다시 달려 봇이 흘려보낼 꼴로 만든다(출발 자리는 달라도 된다 — 방은 자세를 그대로 전하고 기록만 센다). */
function fixtureRun(): BotRun {
  const start = soloStart(fixture as SoloKey), run = startSoloRun(start);
  const samples: PoseSample[] = [];
  const note = (): void => {
    if (run.ticks % POSE_TICKS === 0) samples.push({ tick: run.ticks, frame: frameOf(run.vehicle), distance: run.progress.distance, flags: 0 });
  };
  note();
  new LogPlayer(run, decodeInputs(fromBase64(fixture.inputs)), note).step(Infinity);
  if (run.lapMs !== fixture.lapMs) throw new Error(`고정본의 랩이 다르다: ${run.lapMs} ≠ ${fixture.lapMs}`);
  return { samples, lapsAt: [run.lapMs], lapM: start.env.track.length };
}

/** 친구가 그 계정으로 방에 들어가기 시작한다(want가 create면 방을 짓고 방장이 된다). page = 게임 페이지의 출처. */
export async function friend(page: string, nick: string, want: RoomRequest): Promise<RoomBot> {
  const run = fixtureRun();
  const { id: carId, carClass } = carById(fixture.carId)!;
  return new RoomBot({ account: await signIn(page, nick), want, page, car: { carId, paint: null, carClass }, config: roomConfig(fixture.trackId, 1), drive: () => run });
}

/** 방에서 나가고 계정을 지운다. */
export async function dropFriend(bot: RoomBot): Promise<void> {
  bot.leave();
  const gone = await bot.account.api.deleteAccount(PASSWORD);
  if (!gone.ok) throw new Error(`방 친구의 계정을 지우지 못했다: ${gone.error}`);
}
