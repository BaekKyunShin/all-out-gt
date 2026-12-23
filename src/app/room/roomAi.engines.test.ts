import { expect, it } from 'vitest';
import { CITY_CIRCUIT } from '../../data/tracks/city';
import { roundEntry } from '../../online/room/aiEntry';
import { createRng } from '../../core/rng';
import { AiRewind } from './aiRewind';
import { aiField, aiState } from './aiTestKit';

/**
 * 친구 방의 AI는 브라우저가 달라도 같다: 같은 시드와 장부로 돌린 판을 Node · 크로미움 · WebKit · 파이어폭스에서 비트까지 견준다.
 * 기준은 Node가 만든다(물리나 AI 운전자를 바꿨을 때도): UPDATE_ENGINE_GOLDEN=1 npx vitest run --project unit src/app/room/roomAi.engines.test.ts
 */

const IS_NODE = typeof process !== 'undefined' && typeof process.versions?.node === 'string';
const golden = Object.values(import.meta.glob('./roomAi.golden.json', { eager: true, import: 'default' }))[0] as Record<string, string> | undefined;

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
  if (IS_NODE && process.env.UPDATE_ENGINE_GOLDEN === '1') {
    const fsName = 'node:fs', fs = (await import(/* @vite-ignore */ fsName)) as typeof import('node:fs');
    return fs.writeFileSync(new URL('./roomAi.golden.json', import.meta.url), `${JSON.stringify(marks, null, 2)}\n`);
  }
  expect(marks).toEqual(golden);
}, 60_000);
