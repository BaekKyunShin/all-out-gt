import { describe, expect, it } from 'vitest';
import { CARS } from '../data/cars';
import { DRIVERS } from '../data/drivers';
import { TEAMS } from '../data/teams';
import { LINEUP, colorDistance, lineupFrom, rivalLineup, rivalSpecs, shuffled } from './lineup';

const SEEDS = [7, 1, 2, 42, 2026, 99991];
const car = (id: string) => CARS.find((c) => c.id === id)!;
const P911 = car('porsche-911-gt3-rs');

describe('상대 차종 고르기', () => {
  it('플레이어와 같은 등급에서, 플레이어 차는 빼고 고른다', () => {
    for (const player of CARS) {
      for (const spec of rivalSpecs(player, 7, 7)) {
        expect(spec.carClass, player.id).toBe(player.carClass);
        expect(spec.id).not.toBe(player.id);
      }
    }
  });

  it('안 겹치게 먼저 뽑고 모자랄 때만 반복한다: 차종별 대수 차이가 한 대를 넘지 않는다', () => {
    for (const player of CARS) {
      const pool = CARS.filter((c) => c.carClass === player.carClass && c.id !== player.id).length;
      for (const seed of SEEDS) {
        for (const count of [3, 5, 7]) {
          const counts = new Map<string, number>();
          for (const s of rivalSpecs(player, count, seed)) counts.set(s.id, (counts.get(s.id) ?? 0) + 1);
          const n = [...counts.values()];
          expect(counts.size, `${player.id} ${count}대`).toBe(Math.min(pool, count));
          expect(Math.max(...n) - Math.min(...n), `${player.id} ${count}대 시드 ${seed}`).toBeLessThanOrEqual(1);
        }
      }
    }
  });

  it('같은 시드면 같은 차들이다(레이스 결정론)', () => {
    expect(rivalSpecs(P911, 7, 7).map((s) => s.id)).toEqual(rivalSpecs(P911, 7, 7).map((s) => s.id));
    // 기준 시드의 그리드는 그대로다: 드라이버를 붙이면서 차 고르는 순서가 바뀌지 않았다.
    expect(rivalSpecs(P911, 7, 7).map((s) => s.id)).toEqual(rivalLineup(P911, 7, 7).map((e) => e.spec.id));
  });
});

describe('상대 드라이버 배정', () => {
  it('상대 수만큼, 서로 다른 드라이버·서로 다른 팀으로 채운다', () => {
    for (const seed of SEEDS) {
      for (const count of [0, 3, 5, 7]) {
        const lineup = rivalLineup(P911, count, seed);
        expect(lineup).toHaveLength(count);
        expect(new Set(lineup.map((e) => e.driver.tag)).size).toBe(count);
        expect(new Set(lineup.map((e) => e.team.code)).size, `시드 ${seed}`).toBe(count);
      }
    }
  });

  it('드라이버는 자기 팀으로 나오고, 차 도색과 순위표 띠 색은 그 팀 색이다', () => {
    for (const e of rivalLineup(P911, 7, 7)) {
      expect(e.team.code).toBe(e.driver.team);
      expect(TEAMS).toContain(e.team);
      expect(e.color).toMatch(/^#[0-9a-f]{6}$/);
      expect(e.paint).toBe(parseInt(e.color.slice(1), 16));
    }
  });

  it('시드로 결정론적이다: 같은 시드 → 같은 배정, 다른 시드 → 다른 배정', () => {
    const tags = (seed: number): string => rivalLineup(P911, 7, seed).map((e) => e.driver.tag).join(' ');
    expect(tags(7)).toBe(tags(7));
    expect(new Set(SEEDS.map(tags)).size).toBeGreaterThan(1);
  });

  it('같은 차종이 여러 대면 색이 뚜렷이 다르다(모든 차 × 여러 시드)', () => {
    for (const player of CARS) {
      for (const seed of SEEDS) {
        const lineup = rivalLineup(player, 7, seed);
        for (let i = 0; i < lineup.length; i++) {
          for (let j = i + 1; j < lineup.length; j++) {
            if (lineup[i]!.spec.id !== lineup[j]!.spec.id) continue;
            const d = colorDistance(lineup[i]!.paint, lineup[j]!.paint);
            expect(d, `${player.id} 시드 ${seed}: ${lineup[i]!.team.code}·${lineup[j]!.team.code} (${lineup[i]!.spec.id})`).toBeGreaterThanOrEqual(LINEUP.minPaintDistance);
          }
        }
      }
    }
  });

  it('색 거리: 같은 색 0, 검정–흰색이 가장 멀고, 비슷한 노랑·주황은 기준보다 가깝다', () => {
    expect(colorDistance(0xc8102e, 0xc8102e)).toBe(0);
    expect(colorDistance(0x000000, 0xffffff)).toBeGreaterThan(colorDistance(0xc8102e, 0x0b3d91));
    expect(colorDistance(0xffcc00, 0xff8a00)).toBeLessThan(LINEUP.minPaintDistance);
    expect(colorDistance(0xc8102e, 0x00a19c)).toBeGreaterThan(LINEUP.minPaintDistance);
  });

  it('같은 팀이라도 시드마다 다른 사람이 나온다', () => {
    const met = new Map<string, Set<string>>();
    for (let seed = 0; seed < 60; seed++) for (const e of rivalLineup(P911, 7, seed)) met.set(e.team.code, (met.get(e.team.code) ?? new Set()).add(e.driver.tag));
    for (const t of TEAMS) expect(met.get(t.code)?.size, t.code).toBe(3);
  });

  it('팀보다 많은 상대를 달라고 하면 같은 팀의 다른 사람이 나오고, 명단보다 많아도 깨지지 않는다', () => {
    const lineup = rivalLineup(P911, DRIVERS.length + 5, 7);
    expect(new Set(lineup.slice(0, TEAMS.length).map((e) => e.team.code)).size).toBe(TEAMS.length);
    expect(new Set(lineup.slice(0, DRIVERS.length).map((e) => e.driver.tag)).size).toBe(DRIVERS.length);
    expect(lineup).toHaveLength(DRIVERS.length + 5);
    for (const e of lineup) expect(e.driver).toBeDefined();
  });

  it('차종 목록을 직접 주면 그 안에서만 뽑고, 앞 자리는 대수와 상관없이 같다(친구 방의 AI)', () => {
    const pool = CARS.filter((c) => c.carClass === 'S');
    for (const seed of SEEDS) {
      const full = lineupFrom(pool, 7, seed);
      for (const e of full) expect(pool).toContain(e.spec);
      for (let n = 0; n < 7; n++) expect(lineupFrom(pool, n, seed), `시드 ${seed} ${n}대`).toEqual(full.slice(0, n));
    }
  });

  it('출발 칸에 설 차례는 판마다 섞는다: 같은 사람들이고, 같은 시드면 같은 차례다', () => {
    const lineup = rivalLineup(P911, 7, 7), tags = (seed: number) => shuffled(lineup, seed).map((e) => e.driver.tag);
    for (const seed of SEEDS) expect([...tags(seed)].sort()).toEqual(lineup.map((e) => e.driver.tag).sort());
    expect(tags(3)).toEqual(tags(3));
    expect(new Set(SEEDS.map((s) => tags(s)[0])).size, '맨 앞 칸의 사람').toBeGreaterThan(2);
    expect(lineup).toEqual(rivalLineup(P911, 7, 7)); // 준 목록은 그대로다
  });
});
