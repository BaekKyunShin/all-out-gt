import { expect, it } from 'vitest';
import { CITY_CIRCUIT } from '../../data/tracks/city';
import { roundEntry } from '../../online/room/aiEntry';
import { ROOM_BUILD } from '../../online/room/version';
import { createRng } from '../../core/rng';
import { AiRewind } from './aiRewind';
import { aiField, aiState } from './aiTestKit';

/**
 * 친구 방의 AI는 브라우저가 달라도 같다: 같은 시드와 장부로 돌린 판을 Node · 크로미움 · WebKit · 파이어폭스에서 비트까지 견준다.
 * 기준은 Node가 만든다(아래 REGEN). AI가 달라졌는데 방 버전이 그대로면 실패하고 다시 만들기도 거절한다: 옛 탭과 새 탭이 같은 방에서 서로 다른 AI와 달리게 된다.
 */

const IS_NODE = typeof process !== 'undefined' && typeof process.versions?.node === 'string';
const golden = Object.values(import.meta.glob('./roomAi.golden.json', { eager: true, import: 'default' }))[0] as { build: string; marks: Record<string, string> } | undefined;
const REGEN = 'UPDATE_ENGINE_GOLDEN=1 npx vitest run --project unit src/app/room/roomAi.engines.test.ts';

/** 젖은 도심에서 AI 일곱 대가 40초: 사람 둘이 앞에서 어정거리고 이따금 들이받는다. 5초마다의 지문. */
function play(): Record<string, string> {
  const { track, run } = aiField(CITY_CIRCUIT, 7, { grip: 0.75 }), rng = createRng(11), marks: Record<string, string> = {};
  const ai = new AiRewind(run, track, [run.cars[0]!.params, run.cars[1]!.params]);
  for (let tick = 1; tick <= 4800; tick++) {
    ai.advance();
    for (const runner of [0, 1]) {
      const v = ai.run.cars[runner * 3]!, late = tick - 24 * runner; // 1번의 소식은 0.2초 늦게 닿는다(되감는다)
      if (late > 0 && tick % 24 === 0) ai.add({ ...roundEntry({ tick: late, ai: null, x: v.x + v.q.tx * 20, y: v.y, z: v.z + v.q.tz * 20, yaw: v.yaw, speed: v.speed * 0.8 }), runner });
      if (late > 0 && rng.next() < 0.01) ai.add({ ...roundEntry({ tick: late, ai: Math.floor(rng.next() * 7), x: 0.02, z: -0.03, yaw: 0.01, vx: rng.range(-6, 6), vz: rng.range(-6, 6), yawRate: rng.range(-1, 1) }), runner });
    }
    ai.settle(Infinity);
    if (tick % 600 === 0) marks[`${tick / 120}초`] = aiState(ai.run).slice(0, 16);
  }
  expect(ai.redone).toBeGreaterThan(1000);
  return marks;
}

it('같은 시드와 장부면 어느 브라우저에서나 같은 AI가 달린다', async () => {
  const marks = play();
  if (golden?.build === ROOM_BUILD) expect(marks, `AI가 달라졌다(물리 · 운전자 · 상대 실력 · 주행선). src/online/room/version.ts의 ROOM_RULES를 올린 뒤 다시 만든다: ${REGEN}`).toEqual(golden.marks);
  if (IS_NODE && process.env.UPDATE_ENGINE_GOLDEN === '1') {
    const fsName = 'node:fs', fs = (await import(/* @vite-ignore */ fsName)) as typeof import('node:fs');
    return fs.writeFileSync(new URL('./roomAi.golden.json', import.meta.url), `${JSON.stringify({ build: ROOM_BUILD, marks }, null, 2)}\n`);
  }
  expect(golden?.build, `방 버전이 기준 파일과 다르다. 다시 만든다: ${REGEN}`).toBe(ROOM_BUILD);
}, 60_000);
