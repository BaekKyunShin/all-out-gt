import { expect, it } from 'vitest';
import { createRng } from '../../core/rng';
import { CITY_CIRCUIT } from '../../data/tracks/city';
import { ROOM_BUILD } from '../../online/room/version';
import { ASSIST_SETS } from '../vehicle/assistLevels';
import { keyboardDriver } from '../ai/keyboardDriver';
import { emptyInput } from '../vehicle/types';
import { keysOf } from './keys';
import { turn, worldOn } from './worldTestKit';

/**
 * 친구 방의 레이스는 브라우저가 달라도 같다: 같은 조작으로 돌린 판을 Node · 크로미움 · WebKit · 파이어폭스에서 비트까지 견준다.
 * 기준은 Node가 만든다(아래 REGEN). 판이 달라졌는데 방 버전이 그대로면 실패하고 다시 만들기도 거절한다: 옛 탭과 새 탭이 같은 방에서 서로 다른 레이스를 달리게 된다.
 */

const IS_NODE = typeof process !== 'undefined' && typeof process.versions?.node === 'string';
const golden = Object.values(import.meta.glob('./roomWorld.golden.json', { eager: true, import: 'default' }))[0] as { build: string; marks: Record<string, number> } | undefined;
const REGEN = 'UPDATE_ENGINE_GOLDEN=1 npx vitest run --project unit src/sim/room/roomWorld.engines.test.ts';

/** 젖은 도심에서 사람 넷과 AI 셋이 60초: 주행 보조가 저마다 다르고, 이따금 복귀하거나 소식이 끊기거나 옆 차로 꺾는다. 5초마다의 지문. */
function play(): Record<string, number> {
  const world = worldOn(CITY_CIRCUIT, 4, 3, { gripScale: 0.75 }), rng = createRng(11), marks: Record<string, number> = {}, input = emptyInput();
  const drivers = world.people.map((v, i) => keyboardDriver(world.rules.track, v, 0.75, { corner: 0.74 + 0.04 * i }));
  const until = world.people.map(() => ({ late: 0, shove: 0, side: 1 }));
  let hits = 0;
  while (world.tick < 7200) {
    const { tick } = world;
    world.step(world.people.map((_, i) => {
      drivers[i]!(tick, input);
      const u = until[i]!, roll = rng.next();
      if (roll < 0.0005) u.late = tick + 80;
      else if (roll < 0.01) Object.assign(u, { shove: tick + 30, side: rng.next() < 0.5 ? -1 : 1 });
      if (tick < u.shove) input.steer = u.side;
      return turn({ keys: keysOf(input), boost: roll > 0.995 ? 40 : 0, recover: tick > 600 && roll > 0.9995, late: tick < u.late, lost: tick < u.late - 40, assists: ASSIST_SETS[(i % 3) as 0 | 1 | 2] });
    }), { pair: () => hits++, wall: () => {} });
    if (world.tick % 600 === 0) marks[`${world.tick / 120}초`] = world.printAll();
  }
  expect(hits).toBeGreaterThan(50);
  return marks;
}

it('같은 조작이면 어느 브라우저에서나 같은 레이스다', async () => {
  const marks = play();
  if (golden?.build === ROOM_BUILD) expect(marks, `판이 달라졌다(물리 · 통과 규칙 · AI). src/online/room/version.ts의 ROOM_RULES를 올린 뒤 다시 만든다: ${REGEN}`).toEqual(golden.marks);
  if (IS_NODE && process.env.UPDATE_ENGINE_GOLDEN === '1') {
    const fsName = 'node:fs', fs = (await import(/* @vite-ignore */ fsName)) as typeof import('node:fs');
    return fs.writeFileSync(new URL('./roomWorld.golden.json', import.meta.url), `${JSON.stringify({ build: ROOM_BUILD, marks }, null, 2)}\n`);
  }
  expect(golden?.build, `방 버전이 기준 파일과 다르다. 다시 만든다: ${REGEN}`).toBe(ROOM_BUILD);
}, 60_000);
