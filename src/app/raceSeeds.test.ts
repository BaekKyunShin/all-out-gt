import { describe, expect, it } from 'vitest';
import { CARS } from '../data/cars';
import { DRIVERS } from '../data/drivers';
import { rivalLineup } from './lineup';
import { raceSeeds, SCENE_SEED } from './raceSeeds';

/** 차례로 나오는 난수. */
const queue = (...values: number[]) => () => values.shift()!;

/** 두 번째 판도 같은 상대가 같은 순서로 끝났다: 시드가 7로 굳어 있어 거의 늘 같은 사람이 1등이었다(2026-12-28 오픈 전 검토). */
describe('raceSeeds — 매 판 다른 레이스', () => {
  it('상대 명단은 페이지를 열 때 한 번, 실력은 판마다 새로 뽑는다', () => {
    const seeds = raceSeeds(undefined, queue(0.25, 0.5, 0.75));
    const { lineup } = seeds;
    expect([seeds.skill(), seeds.skill()]).toEqual([2 ** 30, 2 ** 30 + 2 ** 29]);
    expect(seeds.lineup, '메뉴에 서 있던 차가 그대로 출발한다').toBe(lineup);
    expect(lineup).toBe(2 ** 29);
  });

  it('서킷의 모습은 늘 같다', () => {
    expect(raceSeeds().scene).toBe(SCENE_SEED);
  });

  it('주소에 seed가 있으면 모두 그 값이다(시험 · 화면 비교가 흔들리지 않게)', () => {
    const seeds = raceSeeds(12, () => { throw new Error('난수를 뽑지 않는다'); });
    expect([seeds.scene, seeds.lineup, seeds.skill(), seeds.skill()]).toEqual([12, 12, 12, 12]);
  });

  it('페이지를 새로 열 때마다 상대가 바뀌어, 드라이버 모두가 언젠가 나온다', () => {
    const met = new Set<string>(), first = new Set<string>();
    for (let page = 0; page < 60; page++) {
      const lineup = rivalLineup(CARS.find((c) => c.id === 'lamborghini-aventador-svj')!, 7, raceSeeds().lineup);
      for (const { driver } of lineup) met.add(driver.tag);
      first.add(lineup[0]!.driver.tag);
    }
    expect(met.size).toBe(DRIVERS.length);
    expect(first.size).toBeGreaterThan(3);
  });
});
