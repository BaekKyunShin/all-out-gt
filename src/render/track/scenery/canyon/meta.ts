import { assetUrl } from '../../../../core/assetUrl';
import metaJson from '../../../../data/canyonMeta.json';
import type { HeightsMeta } from '../land/heightCodec';
import type { LandPlace } from './landFile';
import type { SpotBox } from './spotFile';

/** 메시 단계: 높음·중간 / 낮음 품질. 코스 둘레 밖(far)과 그 밑을 받치는 겹(floor), 차에 비치는 성긴 풍경(probe — 절벽까지 땅 재질로)은 품질과 상관없이 한 벌이다. */
export type LandLevel = 'full' | 'lite' | 'far' | 'floor' | 'probe' | 'under';

export interface LandMeta extends LandPlace {
  /** 삼각형 수: 모두 · 그 가운데 절벽. */
  triangles: number;
  cliff: number;
}

export interface CanyonMeta {
  /** 구울 때의 코스·부지 지문(land/bake/pack.ts courseMark). */
  mark: string;
  land: Record<LandLevel, LandMeta>;
  /** 절벽 그림: 층 한 변(칸) · 층 수. 층마다 파일 하나다 — 워커가 하나씩 풀어 끝나는 때가 고르다. */
  wall: { side: number; layers: number };
  /** 땅 그림의 네모(0.5m 칸). */
  ground: { x0: number; z0: number; size: number };
  /** 먼 땅 그림: 한 변(칸)과 층마다 한 칸의 크기(m). 가운데는 원점. */
  far: { side: number; cells: readonly number[] };
  height: HeightsMeta;
  heightFar: HeightsMeta;
  /** 덤불과 바위를 심는 네모: 코스 둘레와, 그 밖(나무와 큰 덤불만). */
  spots: SpotBox;
  spotsFar: SpotBox;
}

/** scripts/assets/canyon.mjs가 만든다. */
export const CANYON_META = metaJson as unknown as CanyonMeta;

export const canyonUrl = (file: string): string => assetUrl(`assets/canyon/${file}`);

/** 화면 밖을 거르는 묶음 한 변(m). 성긴 풍경은 한 묶음이다(차 그늘과 뒤를 받치는 겹이 통째로 쓴다). */
export const LAND_CELL: Record<LandLevel, number> = { full: 240, lite: 240, far: 1440, floor: Infinity, probe: Infinity, under: Infinity };
