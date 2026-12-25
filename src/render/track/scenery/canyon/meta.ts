import metaJson from '../../../../data/canyonMeta.json';
import type { PackedMesh } from '../land/meshCodec';
import type { HeightsMeta } from './shade';

export interface CanyonMesh extends PackedMesh {
  /** 그리기 묶음마다 [시작, 개수]. */
  groups: readonly (readonly number[])[];
}

/** 메시 단계: 높음·중간 / 낮음 품질. 코스 둘레 밖(far)은 품질과 상관없이 한 벌이다. */
export type MeshLevel = 'full' | 'lite';

export interface CanyonMeta {
  /** 구울 때의 코스·부지 지문(land/bake/pack.ts courseMark). */
  mark: string;
  wall: { side: number; layers: number; stack: number; meshes: Record<MeshLevel | 'far', CanyonMesh> };
  ground: { x0: number; z0: number; size: number; meshes: Record<MeshLevel | 'far', CanyonMesh> };
  /** 먼 땅 그림: 한 변(칸)과 층마다 한 칸의 크기(m). 가운데는 원점. */
  far: { side: number; cells: readonly number[] };
  /** 차에 비치는 성긴 풍경(절벽까지 땅 재질로). */
  probe: CanyonMesh;
  height: HeightsMeta;
  heightFar: HeightsMeta;
}

/** scripts/assets/canyon.mjs가 만든다. */
export const CANYON_META = metaJson as unknown as CanyonMeta;

export const canyonUrl = (file: string): string => `${import.meta.env.BASE_URL}assets/canyon/${file}`;
