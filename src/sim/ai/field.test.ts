import { describe, expect, it } from 'vitest';
import { createRng } from '../../core/rng';
import { RIVAL_PACE, rivalPaces } from './field';

const SEEDS = Array.from({ length: 200 }, (_, i) => i * 7919 + 1);
const sorted = (n: number, seed: number): number[] => [...rivalPaces(n, createRng(seed))].sort((a, b) => b - a);

/**
 * 상대 실력(목표 속도 배수, 1 = 그 차의 한계). 2026-12-05에 0.90~0.99에서 0.82~0.92로 낮췄고(사용자 "상대 차 난이도가 다소 높다"),
 * 2026-12-29에 맨 앞의 빠르기는 두고 뒤쪽만 넓혔다: 처음 온 사람은 어느 서킷에서나 꼴찌로 3~5분을 혼자 달렸다.
 * 0.55까지 넓히니 서툰 사람도 꼴찌를 거의 하지 않아(64판에 4번) 0.65로 올렸다(30번쯤): 서툰 사람은 꼴찌를 하는 게 맞다(사용자 결정 2026-12-30).
 */
describe('rivalPaces — 상대들의 실력', () => {
  it.each([3, 5, 7])('상대가 %i대여도 가장 빠른 상대와, 서툰 사람과 꼴찌를 겨루는 느린 상대가 늘 있다', (n) => {
    for (const seed of SEEDS) {
      const paces = sorted(n, seed);
      expect(paces).toHaveLength(n);
      expect(paces[0]).toBeGreaterThan(RIVAL_PACE.fastest - 0.03);
      expect(paces[0]).toBeLessThanOrEqual(RIVAL_PACE.fastest);
      expect(paces.at(-1)).toBeGreaterThanOrEqual(0.65);
      expect(paces.at(-1)).toBeLessThan(0.68);
    }
  });

  it('그 사이는 고르게 벌어지되 앞쪽이 조금 더 촘촘하다: 잘하는 사람도 여럿과 겨루고, 한 자리도 비지 않는다', () => {
    for (const n of [3, 5, 7]) {
      const even = (RIVAL_PACE.fastest - RIVAL_PACE.slowest) / (n - 1);
      for (const seed of SEEDS) {
        const paces = sorted(n, seed), gaps = paces.slice(1).map((p, i) => paces[i]! - p);
        for (const gap of gaps) {
          expect(gap, `${n}대 시드 ${seed}`).toBeGreaterThan(even * 0.3);
          expect(gap, `${n}대 시드 ${seed}`).toBeLessThan(even * 1.6);
        }
        expect(gaps[0], `${n}대 시드 ${seed}`).toBeLessThan(gaps.at(-1)!);
      }
    }
  });

  it('출발 칸 앞쪽일수록 대체로 빠르되 가끔 뒤집힌다(예선 순서처럼): 느린 차가 앞을 막아 빠른 상대까지 늦어지지 않게', () => {
    const front = SEEDS.map((seed) => {
      const paces = rivalPaces(7, createRng(seed));
      return { fastest: paces.indexOf(Math.max(...paces)), slowest: paces.indexOf(Math.min(...paces)), inOrder: paces.every((p, i) => i === 0 || p <= paces[i - 1]!) };
    });
    for (const { fastest, slowest } of front) {
      expect(fastest).toBeLessThan(5);
      expect(slowest).toBeGreaterThan(2);
    }
    expect(front.filter((f) => f.fastest < 2).length).toBeGreaterThan(SEEDS.length * 0.6);
    expect(front.filter((f) => f.inOrder).length).toBeLessThan(SEEDS.length / 5);
  });

  it('같은 시드면 같은 실력이다(친구 방의 모든 PC가 같은 상대와 달린다)', () => {
    expect(rivalPaces(7, createRng(5))).toEqual(rivalPaces(7, createRng(5)));
    expect(rivalPaces(7, createRng(5))).not.toEqual(rivalPaces(7, createRng(6)));
  });

  it('한 대뿐이면 겨룰 만한 상대이고, 없으면 빈 목록이다', () => {
    for (const seed of SEEDS) expect(rivalPaces(1, createRng(seed))[0]).toBeGreaterThan(RIVAL_PACE.fastest - 0.03);
    expect(rivalPaces(0, createRng(1))).toEqual([]);
  });
});
