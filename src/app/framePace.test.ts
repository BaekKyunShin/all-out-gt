import { describe, expect, it } from 'vitest';
import { DynamicResolution } from '../render/core/dynamicResolution';
import { framePace, steadyPace } from './framePace';

const HZ60 = 1000 / 60;
const LEVELS = 6;

/**
 * 진짜 사파리 27(맥)에서 잰 rAF 시각의 간격(ms, 두 자리씩, 12초): 네오 시티를 가장 높은 해상도로 고정하고 달렸다. 25초에 1,493장 — 화면 갱신을 아홉 번만
 * 놓친 매끄러운 60fps인데, 시각이 그리기를 시작한 때로 1ms 단위로 적혀 넷에 하나는 16 · 17이 아니다.
 */
const SAFARI =
  '131318161617171617171617171617171618161815173733141616171815171716171718151716181618151716181616171816161716171716171618161815171716171716171815' +
  '175448151815181615191517181518161618161617171618161618161623131417171617171617181517171617181516181815181517181517171617171618161519161617171618' +
  '161617181517181517171617171618161618161617171618161617171616191517171617171617171617171617171617171617171618161617171617171617181517171617171617' +
  '171617171617171617181517171616191518161617171622131517171617161914171915171815171616171816151916181517171617181517171815171617171617171617161915' +
  '171815171617171617171617171617161915171617171617171617181517171617171617171617171617171617171617171618161617171815171617181518161617161915171616' +
  '191616171617171618161815171618161617171617171617171815171815171618161617161816171617181517171815171617151916171618161617181517171617171617171617' +
  '171617171617171617181517171816151915171617171617171617171617171617171617171617171617171617171617171618161617181518161617161915171815171617171616' +
  '181815171617171617181517171617171617171617171617171815171617171617171617171617171617171617151718161815171619151816171617171617181419141818151816' +
  '181516191517171617161915171617171617171815181517171617171815171617171617171617171618161616191517171617171815181517171617181616171617171618161617' +
  '171618161617181517171519161616191517171617171618161618161617161816171716171617171617171617171617171617171617171617171617171618161813191617171617';
const recorded = (SAFARI.match(/../g) ?? []).map(Number);

/** 간격들 → 시각들. */
function times(gaps: Iterable<number>, start = 1000): number[] {
  const out = [start];
  for (const ms of gaps) out.push(out.at(-1)! + ms);
  return out;
}
/** 고른 간격(첫 프레임의 0은 뺀다). */
function steady(ts: readonly number[]): number[] {
  return ts.map(steadyPace()).slice(1);
}
/** 간격들을 해상도 자동 조절에 넣고 닿은 단계. */
function levelAfter(gaps: readonly number[]): number {
  const d = new DynamicResolution(LEVELS);
  for (const ms of gaps) d.sample(ms);
  return d.level;
}
/** 사파리처럼 적은 시각: 60Hz(beat를 주면 그 주기의) 화면에서 k번째 프레임이 갱신을 miss(k)번 놓치고, 0~3ms 늦게 1ms 단위로 적힌다. */
function jittered(seconds: number, miss: (k: number) => number, beat = HZ60): number[] {
  let seed = 7;
  const out: number[] = [];
  for (let k = 0, v = 1000; v < 1000 + seconds * 1000; k++) {
    seed = (seed * 16807) % 2147483647;
    out.push(Math.floor(v + 3 * (seed / 2147483647) ** 2));
    v += beat * (1 + miss(k));
  }
  return out;
}

describe('steadyPace — 흔들리게 적힌 프레임 시각을 60fps 시간표로 고르기', () => {
  it('사파리에서 매끄럽게 달린 12초: 그대로 읽으면 해상도가 낮아지고, 고르면 가장 선명한 단계에 머문다', () => {
    expect(levelAfter(recorded)).toBeGreaterThan(0);
    expect(levelAfter(steady(times(recorded)))).toBe(0);
  });

  it('1초 느려져 두 단계 낮아진 뒤 매끄러운 1분: 그대로 읽으면 바닥까지 더 떨어지고, 고르면 맨 위로 돌아온다', () => {
    const gaps = [...recorded.slice(0, 60), ...Array.from({ length: 40 }, () => 26), ...Array.from({ length: 5 }, () => recorded).flat()];
    expect(levelAfter(gaps)).toBe(LEVELS - 1);
    expect(levelAfter(steady(times(gaps)))).toBe(0);
  });

  it('흔들림은 사라지고 정말로 놓친 프레임만 남는다', () => {
    const gaps = steady(jittered(20, (k) => (k % 50 === 7 ? 1 : 0)));
    const slow = gaps.filter((ms) => ms >= 18);
    expect(slow.length).toBe(Math.floor((gaps.length - 7) / 50) + 1);
    for (const ms of slow) expect(ms).toBeGreaterThan(29);
    for (const ms of gaps) if (ms < 18) expect(Math.abs(ms - HZ60)).toBeLessThan(1);
  });

  it.each([
    ['60fps', 0, false],
    ['2% 놓침(가끔)', 50, false],
    ['4% 놓침(약 57fps)', 25, true],
    ['10% 놓침', 10, true],
  ])('%s: 시각이 화면 갱신에 맞는 브라우저와 똑같이 판단한다', (_name, every, drops) => {
    const miss = (k: number): number => (every && k % every === 3 ? 1 : 0);
    const ts = jittered(4, miss);
    const level = levelAfter(ts.slice(1).map((_, k) => HZ60 * (1 + miss(k)))); // 화면 갱신에 맞는 시각
    expect(level > 0).toBe(drops);
    expect(levelAfter(steady(ts))).toBe(level);
  });

  it('정말로 느리면(화면 갱신과 상관없이 57fps · 50fps) 느리다고 읽는다', () => {
    for (const ms of [17.5, 20]) expect(levelAfter(steady(times(Array.from({ length: 300 }, () => ms)))), `${ms}ms`).toBeGreaterThan(0);
  });

  it('30fps로 막힌 화면은 그대로 30fps로 읽는다', () => {
    for (const ms of steady(jittered(5, () => 1))) expect(Math.abs(ms - 2 * HZ60)).toBeLessThan(4);
  });

  it('120Hz로 도는 화면의 여유가 보인다(60fps로 늘려 읽지 않는다)', () => {
    const gaps = steady(times(Array.from({ length: 600 }, (_, k) => (k % 3 === 0 ? 9 : 8))));
    expect(gaps.reduce((a, b) => a + b, 0) / gaps.length).toBeLessThan(9);
  });

  it.each([
    ['75Hz 모니터', 1000 / 75],
    ['144Hz 모니터(사파리는 72fps로 그린다)', 1000 / 72],
  ])('%s: 그 화면의 주기로 고르고, 한 번 낮아진 해상도도 되찾는다', (_name, beat) => {
    const gaps = steady(jittered(20, () => 0, beat));
    // 처음 1초는 주기를 배운다
    for (const ms of gaps.slice(75)) expect(Math.abs(ms - beat)).toBeLessThan(1.5);
    const slow = steady([...jittered(3, () => 1, beat), ...jittered(120, () => 0, beat).map((t) => t + 3000)]);
    expect(levelAfter(slow.slice(0, 110))).toBeGreaterThan(0);
    expect(levelAfter(slow)).toBe(0);
  });

  it('72fps(144Hz 모니터의 사파리)에서도 느리다고 읽지 않는다', () => {
    const gaps = steady(times(Array.from({ length: 900 }, (_, k) => (k % 9 === 0 ? 13 : 14))));
    expect(levelAfter(gaps)).toBe(0);
  });

  it('더한 값은 진짜 시각에서 반 프레임 넘게 벌어지지 않고, 간격은 음수가 아니다', () => {
    for (const ts of [times(recorded), jittered(20, (k) => (k % 25 === 3 ? 1 : 0)), times([16, 54, 4, 5, 16, 3000, 3, 17])]) {
      let at = ts[0]!;
      for (const [i, ms] of steady(ts).entries()) {
        expect(ms).toBeGreaterThanOrEqual(0);
        at += ms;
        expect(Math.abs(at - ts[i + 1]!)).toBeLessThanOrEqual(HZ60 / 2);
      }
    }
  });
});

describe('framePace — 브라우저마다 간격을 읽는 법', () => {
  const read = (userAgent: string): number[] => [1000, 1019, 1034, 1050].map(framePace(userAgent));

  it('크롬 · 파이어폭스는 적힌 그대로', () => {
    expect(read('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36')).toEqual([0, 19, 15, 16]);
    expect(read('Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:157.0) Gecko/20100101 Firefox/157.0')).toEqual([0, 19, 15, 16]);
  });

  it('사파리는 고른다', () => {
    const [first, ...gaps] = read('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.0 Safari/605.1.15');
    expect(first).toBe(0);
    for (const ms of gaps) expect(Math.abs(ms - HZ60)).toBeLessThan(0.5);
  });
});
