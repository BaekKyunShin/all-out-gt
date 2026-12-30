import { createRng, type Rng } from '../core/rng';
import { CARS } from '../data/cars';
import { DRIVERS, liveryColor, type Driver } from '../data/drivers';
import { TEAMS } from '../data/teams';
import type { CarSpec } from '../sim/vehicle/types';

/** 세계에 있는 가상 팀(피트 차고 간판과 같은 목록). */
export type Team = (typeof TEAMS)[number];

/** 상대 한 대: 차종 + 드라이버 + 팀. */
export interface RivalEntry {
  spec: CarSpec;
  driver: Driver;
  team: Team;
  /** 차 도색(0xRRGGBB) = 팀 색. */
  paint: number;
  /** 순위표·결과표의 팀 색 띠(CSS 색). 도색과 같은 색이다. */
  color: string;
}

export const LINEUP = {
  /** 같은 차종끼리는 도색이 이만큼(colorDistance)은 달라야 한다. 팀 색 가운데 비슷한 쌍(노랑–주황–금, 남색–보라, 청록–하늘)은 132 이하, 그다음은 190부터다. */
  minPaintDistance: 160,
} as const;

/** 차종을 시드로 뽑는다: 안 겹치게 먼저 뽑고 모자랄 때만 반복한다(차종별 대수 차이는 한 대 이하). */
function drawSpecs(pool: readonly CarSpec[], count: number, seed: number): CarSpec[] {
  const rng = createRng(seed);
  const out: CarSpec[] = [];
  const bag = [...pool];
  for (let i = 0; i < count; i++) {
    if (bag.length === 0) bag.push(...pool);
    out.push(bag.splice(Math.floor(rng.next() * bag.length), 1)[0]!);
  }
  return out;
}

/**
 * 상대로 나올 수 있는 차종: 플레이어와 같은 등급의 다른 차들.
 * 등급마다 차가 3~5종이라 상대가 많으면 같은 차종이 여러 대 나온다 — 구별은 드라이버·팀 색이 맡는다(lineupFrom).
 */
function rivalPool(player: CarSpec): CarSpec[] {
  const pool = CARS.filter((c) => c.carClass === player.carClass && c.id !== player.id);
  return pool.length ? pool : CARS.filter((c) => c.id !== player.id);
}

/** 상대 차종(rivalPool에서 drawSpecs로). */
export function rivalSpecs(player: CarSpec, count: number, seed: number): CarSpec[] {
  return drawSpecs(rivalPool(player), count, seed);
}

/** 두 색(0xRRGGBB)이 눈에 얼마나 달라 보이는지(가중 RGB 거리, 0 = 같은 색 ~ 약 765 = 검정–흰색). */
export function colorDistance(a: number, b: number): number {
  const ar = (a >> 16) & 255;
  const br = (b >> 16) & 255;
  const mean = (ar + br) / 2;
  const dr = ar - br;
  const dg = ((a >> 8) & 255) - ((b >> 8) & 255);
  const db = (a & 255) - (b & 255);
  return Math.sqrt((2 + mean / 256) * dr * dr + 4 * dg * dg + (2 + (255 - mean) / 256) * db * db);
}

interface Livery {
  team: Team;
  paint: number;
  color: string;
}

function liveryOf(team: Team): Livery {
  const color = liveryColor(team);
  return { team, color, paint: parseInt(color.slice(1), 16) };
}

/** 섞은 사본. */
function mix<T>(items: readonly T[], rng: Rng): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng.next() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

/** 이 판에 설 차례(앞 칸부터). 앞 칸일수록 빠르므로(sim/ai/field.ts) 판마다 섞어야 늘 같은 사람이 이기지 않는다. */
export function shuffled(lineup: readonly RivalEntry[], seed: number): RivalEntry[] {
  return mix(lineup, createRng(seed + 211));
}

/** 상대 그리드: 플레이어 차에 맞춘 차종(rivalSpecs 그대로)에 드라이버를 붙인다. 같은 시드·같은 플레이어 차면 늘 같은 그리드다. */
export function rivalLineup(player: CarSpec, count: number, seed: number): RivalEntry[] {
  return lineupFrom(rivalPool(player), count, seed);
}

/**
 * 차종 목록에서 뽑은 차에 팀과 드라이버를 시드로 결정론적으로 붙인다. 팀은 서로 겹치지 않고(한 판에 팀마다 한 명 — 차 색으로 상대를 가린다),
 * 같은 차종이 여러 대면 팀 색이 뚜렷이 다른 팀을 앉힌다. 앞에서부터 정하므로 대수를 바꿔도 앞 자리는 그대로다.
 */
export function lineupFrom(pool: readonly CarSpec[], count: number, seed: number): RivalEntry[] {
  const specs = drawSpecs(pool, count, seed);
  // 차 고르기와 다른 난수열(차 고르는 순서를 건드리지 않는다).
  const order = mix(TEAMS.map(liveryOf), createRng(seed + 101));
  // 팀에서 누가 나올지도 다른 난수열이다: 명단을 고쳐도 팀 색 차례는 그대로다.
  const rng = createRng(seed + 307);
  const crews = new Map(TEAMS.map((t) => [t.code, mix(DRIVERS.filter((d) => d.team === t.code), rng)]));
  const free = [...order];
  const used = new Map<string, number[]>();
  return specs.map((spec) => {
    if (free.length === 0) free.push(...order);
    const taken = used.get(spec.id) ?? [];
    // 같은 차종이 이미 쓴 색들과 가장 가까운 거리.
    const apart = (l: Livery): number => taken.reduce((min, p) => Math.min(min, colorDistance(p, l.paint)), Infinity);
    let at = free.findIndex((l) => apart(l) >= LINEUP.minPaintDistance);
    // 넉넉히 다른 색이 남지 않았으면 그중 가장 다른 색.
    if (at < 0) at = free.reduce((best, l, i) => (apart(l) > apart(free[best]!) ? i : best), 0);
    const livery = free.splice(at, 1)[0]!;
    used.set(spec.id, [...taken, livery.paint]);
    // 팀이 한 바퀴 돌아 다시 나오면 그 팀의 다음 사람이다.
    const crew = crews.get(livery.team.code)!, driver = crew.shift()!;
    crew.push(driver);
    return { spec, driver, ...livery };
  });
}
