import { describe, expect, it } from 'vitest';
import type { PoseSample } from '../../online/room/poseCodec';
import { deliver, fixtureLap, MS, type Net } from './livePoseTestKit';
import { PlayoutDelay } from './playoutDelay';

const lap = fixtureLap();

/** 60fps로 물으며 받은 뒤, 장면마다의 지연(ms). */
function delays(net: Net, seconds = 40): number[] {
  const mail = deliver(lap, net);
  const delay = new PlayoutDelay(net.hz);
  const out: number[] = [];
  for (let t = 0, k = 0; t < seconds * 1000; t += 1000 / 60) {
    for (; mail[k]!.at <= t; k++) delay.take(mail[k]!.samples, mail[k]!.at * MS);
    out.push(t - delay.playAt(t * MS) / MS);
  }
  return out;
}

describe('재생 지연', () => {
  it('인터넷이 빠르면 짧게, 느리면 길게. 언제나 200~450ms다', () => {
    const last = (hz: number, lag: number, jitter: number): number => delays({ hz, lag, jitter }).at(-1)!;
    expect(last(10, 10, 5)).toBeCloseTo(200, 6);
    expect(last(10, 80, 30)).toBeGreaterThan(215);
    expect(last(10, 80, 30)).toBeLessThan(270);
    expect(last(5, 80, 30)).toBeGreaterThan(last(10, 80, 30) + 40);
    expect(last(10, 600, 100)).toBeCloseTo(450, 6);
  });

  it('첫 표본이 오기 전에는 전송 주기로 어림한다', () => {
    expect(100 - new PlayoutDelay(10).playAt(100)).toBeLessThan(100 - new PlayoutDelay(5).playAt(100));
  });

  it('1초에 30ms까지만 움직여, 친구 차가 빨라지거나 느려져 보이지 않는다', () => {
    const net: Net = { hz: 10, lag: 80, jitter: 30, stalls: [[8000, 11_000]] };
    const list = delays(net);
    list.slice(1).forEach((d, i) => expect(Math.abs(d - list[i]!)).toBeLessThanOrEqual(0.5 + 1e-6));
    expect(Math.max(...list)).toBeGreaterThan(400); // 3초 멎은 동안의 표본은 모두 늦다
    expect(list.at(-1)!).toBeLessThan(290); // 풀린 뒤에는 되돌아온다
  });

  it('가린 창에서 돌아와 몇 초를 건너뛰어도 맞출 지연을 지나치지 않는다', () => {
    const delay = new PlayoutDelay(10);
    delay.playAt(0);
    for (let k = 0; k < 128; k++) delay.take([{ tick: 0 } as PoseSample], 24); // 24틱 늦음 + 표본 하나
    expect(600 - delay.playAt(600)).toBeCloseTo(32, 9);
  });

  it('서버 시각을 모르는 동안(-Infinity) 물었어도, 알고 나면 제대로 낸다', () => {
    const delay = new PlayoutDelay(10), fresh = new PlayoutDelay(10).playAt(500);
    for (const now of [-Infinity, -Infinity, NaN]) delay.playAt(now);
    expect(delay.playAt(500)).toBe(fresh);
  });

  it('다시 물어도 같은 때를 낸다', () => {
    const delay = new PlayoutDelay(10);
    expect(delay.playAt(500)).toBe(delay.playAt(500));
  });
});
