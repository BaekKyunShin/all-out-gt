import { describe, expect, it } from 'vitest';
import { runNet, type NetCase, type NetResult } from './roomNetKit';

/** 흉내 낸 인터넷 위에서 모두가 같은 레이스를 달리는가(설계 3-9). 고침 폭의 상한은 잰 값의 두 배쯤이다: 규칙이나 박자를 바꿔 나빠지면 걸린다. */

const CASES: [string, NetCase, { seeds: number; worst: number }][] = [
  ['왕복 80ms 넷', {}, { seeds: 4, worst: 0.6 }],
  ['왕복 200ms 넷', { lag: 100, jitter: 40 }, { seeds: 4, worst: 3 }],
  ['왕복 280ms 넷', { lag: 140, jitter: 40 }, { seeds: 3, worst: 3 }],
  ['여덟', { people: 8, seconds: 25 }, { seeds: 2, worst: 1 }],
  ['눈 온 도심에서 AI 넷과', { track: 'city', ai: 4, grip: 0.6 }, { seeds: 3, worst: 0.6 }],
  ['통과 방에서 AI 셋과', { bump: false, ai: 3 }, { seeds: 3, worst: 2 }],
  ['한 명이 자꾸 멎는다', { stalls: 1, ai: 2 }, { seeds: 4, worst: 4 }],
  // 다시 이어지는 순간 끊긴 사람의 차와 부딪히고 있으면 3m쯤 고친다: 120판에 0.5m를 넘은 때가 네 번, 가장 큰 것 3.1m(A · B 등급을 맞추기 전에는 일곱 번, 2.9m)
  ['한 명이 자꾸 끊긴다', { cuts: 1, ai: 3 }, { seeds: 4, worst: 4 }],
  ['방이 묶음 다섯에 하나를 버린다', { drop: 0.2 }, { seeds: 2, worst: 3 }],
  ['방 서버가 다시 시작한다', { restartAt: 12, ai: 3, seconds: 25 }, { seeds: 6, worst: Infinity }],
  ['끊긴 사람과 멎는 사람이 있는데 방 서버가 다시 시작한다', { restartAt: 15, cuts: 1, stalls: 1 }, { seeds: 6, worst: Infinity }],
  ['방이 한 명을 그만두게 한다', { quitAt: 12, ai: 2, seconds: 25 }, { seeds: 3, worst: 2 }],
  ['한 명이 10초 늦게 들어온다', { lateBy: 10, ai: 2, seconds: 25 }, { seeds: 3, worst: 2 }],
];

describe('흉내 낸 인터넷: 모두가 같은 레이스', () => {
  it.each(CASES)('%s', (_, net, { seeds, worst }) => {
    for (let seed = 1; seed <= seeds; seed++) {
      const got = runNet(net, seed);
      expect(got.compared).toBeGreaterThan(3000);
      expect(got).toMatchObject({ differ: 0, sameEnd: true, split: false } satisfies Partial<NetResult>);
      expect(Math.max(...got.fixes)).toBeLessThan(worst);
      expect(got.perSecond).toBeLessThan(13);
    }
  }, 60_000);

  it('한 바퀴 레이스를 끝까지: 먼저 들어온 사람이 있어도 마지막 사람의 결승이 확정된다', () => {
    const { differ, sameEnd, finish } = runNet({ laps: 1, people: 2, ai: 2, seconds: 130 }, 2);
    expect({ differ, sameEnd }).toEqual({ differ: 0, sameEnd: true });
    for (const ms of finish) expect(ms).toBeGreaterThan(60_000);
  }, 60_000);
});
