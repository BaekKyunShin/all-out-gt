import { carve, type Carved, type RoadPoint } from '../../land/bake/carve.ts';
import { sample, type Raster } from '../../land/bake/raster.ts';
import { bedded, noise2 } from './strata.ts';

/**
 * 도로에 맞춰 깎고 돋운다. 벽 바깥 10m까지만 손대고 그 너머의 절벽은 건드리지 않는다(진짜 모양이 이 코스의 전부다).
 * 깎은 벽은 실제 도로 절개지처럼: 길 곁은 완만하고, 그 뒤는 이곳 지층을 따라 층층이 물러나며 앞면이 드나든다. 잔 턱과 틈은 메시에서 입체로 넣는다(ledges.ts).
 */
const CUT = {
  /** 손대는 거리(m) · 완만한 자락의 폭과 기울기 · 얇은 층의 벽 기울기 · 그 위 큰 절벽은 이만큼 더 가파르게(진짜 벽을 덜 깎는다). */
  reach: 10,
  apron: 2.4,
  apronSlope: 0.35,
  lean: 3.3,
  sheer: 3.5,
  /** 벽 앞면이 드나드는 폭(m). */
  bay: 1.7,
} as const;

/** 돋운 비탈은 멀리까지 내려가 원래 땅을 만난다. */
const FILL = { reach: 60, slope: 0.5 } as const;

/** 길 곁 벽의 앞면이 드나드는 정도(m, 안쪽 +). */
const jag = (x: number, z: number): number => CUT.bay * (0.7 * noise2(x / 19, z / 19, 5) + 0.3 * noise2(x / 8, z / 8, 6));

/** contact = 얇은 층과 큰 절벽의 경계 높이(strata.ts wallFoot). */
export function grade(h: Raster, road: readonly RoadPoint[], contact: Raster): Carved {
  return carve(h, road, {
    reach: FILL.reach,
    fill: FILL.slope,
    round: 0.5,
    cut(d, x, z, y) {
      if (d >= CUT.reach) return Infinity;
      const apron = CUT.apronSlope * Math.min(d, CUT.apron);
      const back = d - CUT.apron + jag(x, z) * Math.min(1, d / CUT.apron);
      if (back <= 0) return apron;
      const c = sample(contact, x, z) + 0.7 * noise2(x / 37, z / 37, 7);
      let level = y + apron + CUT.lean * back;
      if (level > c) level = Math.max(c, y + apron) + (level - Math.max(c, y + apron)) * CUT.sheer;
      return Math.max(apron, c + bedded(level - c) - y);
    },
  });
}
