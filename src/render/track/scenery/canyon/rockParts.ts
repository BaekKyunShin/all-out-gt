import type { Boulder } from '../land/rockBatch';
import { LEAN, pebble, roadside } from './brushParts';
import type { Footing } from './foothold';
import { ROCK_GRID, type RockShape } from './rockFile';
import type { Spot } from './spotFile';

/** 메시로 세우는 바위: 땅에 놓인 자리와, 그 땅에서 하늘이 보이는 몫. */
export interface CanyonBoulder extends Boulder {
  open: number;
}

/** 바위 모양의 꼭짓점(가운데가 원점, 가장 긴 변이 1). */
export interface RockMesh {
  position: Float32Array;
  normal: Float32Array;
  /** 하늘이 보이는 몫 0~1. */
  sky: Float32Array;
  index: Uint32Array;
  tall: number;
}

export interface RockParts {
  boulders: CanyonBoulder[];
  /** 그림판으로 세울 것(brushTiles에 덤불과 같이 넣는다). */
  pebbles: Spot[];
  shapes: RockMesh[];
}

/** 메시로 세우는 거리(길 가운데에서, m)와 크기(가장 긴 변, m): 길가는 작은 것까지, 조금 떨어지면 큰 것만. */
const SOLID = [
  { reach: 45, size: 0.75 },
  { reach: 110, size: 1.35 },
] as const;
/** 낮은 품질(LEAN)에서. */
const SOLID_LEAN = [
  { reach: 30, size: 0.75 },
  { reach: 70, size: 1.8 },
] as const;

export function rockParts({ shapes, spots }: { shapes: readonly RockShape[]; spots: readonly Spot[] }, ground: (x: number, z: number) => Footing | undefined, road: Float32Array, density = 1): RockParts {
  const bands = (density < LEAN ? SOLID_LEAN : SOLID).map((b) => ({ ...b, near: roadside(road, b.reach) }));
  const boulders: CanyonBoulder[] = [];
  const pebbles: Spot[] = [];
  spots.forEach((r, k) => {
    if (!bands.some((b) => r.h >= b.size && b.near(r.x, r.z))) {
      pebbles.push(pebble(r));
      return;
    }
    const at = ground(r.x, r.z);
    if (at) boulders.push({ x: r.x, y: at.y, z: r.z, yaw: ((k * 2.399963) % (2 * Math.PI)), size: r.h, kind: r.kind, nx: at.nx, nz: at.nz, open: at.open });
  });
  return {
    boulders,
    pebbles,
    shapes: shapes.map(({ tall, surface: s }) => ({
      tall,
      position: Float32Array.from(s.position, (v) => v / ROCK_GRID - 0.5),
      normal: Float32Array.from(s.normal, (v) => v / s.one),
      sky: Float32Array.from(s.sky, (v) => (v >> 1) / 127),
      index: s.index,
    })),
  };
}
