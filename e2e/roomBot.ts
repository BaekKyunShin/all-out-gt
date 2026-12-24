import { PASSWORD, RoomBot, roomConfig, signIn } from '../server/roomBots';
import { carById } from '../src/data/cars';
import type { RoomRequest } from '../src/online/types';

/**
 * 친구 방 E2E(e2e/room.spec.ts)의 화면 없는 친구: 손 도구 · 서버 시험이 쓰는 방 봇(server/roomBots.ts)이 911로 게임과 같은 판을 달린다.
 * 방은 늘 해안 코스 · 낮 · 맑음 · 한 바퀴로 짓는다.
 *
 * Vite runnerImport로만 불러온다: src/data가 JSON을 가져오는 줄(import 속성 없음)을 Playwright의 ESM 로더가 읽지 못한다.
 */

/** 친구가 그 계정으로 방에 들어가기 시작한다(want가 create면 방을 짓고 방장이 된다). page = 게임 페이지의 출처. */
export async function friend(page: string, nick: string, want: RoomRequest): Promise<RoomBot> {
  const { id: carId, carClass } = carById('porsche-911-gt3-rs')!;
  return new RoomBot({ account: await signIn(page, nick), want, page, car: { carId, paint: null, carClass }, config: roomConfig('coast', 1) });
}

/** 방에서 나가고 계정을 지운다. */
export async function dropFriend(bot: RoomBot): Promise<void> {
  bot.leave();
  const gone = await bot.account.api.deleteAccount(PASSWORD);
  if (!gone.ok) throw new Error(`방 친구의 계정을 지우지 못했다: ${gone.error}`);
}
