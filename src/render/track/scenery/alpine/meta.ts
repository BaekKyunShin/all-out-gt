import { assetUrl } from '../../../../core/assetUrl';
import metaJson from '../../../../data/alpsMeta.json';
import type { TimeOfDay } from '../../../../data/conditions';
import type { PackedMesh } from '../land/meshCodec';

export interface AlpsMesh extends PackedMesh {
  /** [시작, 개수, (땅만) 상자 최소 xyz · 최대 xyz]. */
  groups: readonly (readonly number[])[];
}

/** 메시 단계: 높음·중간 / 낮음 품질 / 차에 비치는 성긴 풍경. 단계마다 파일 하나(<이름>_<단계>.bin). */
export const MESH_LEVELS = ['full', 'lite', 'probe'] as const;
export type MeshLevel = (typeof MESH_LEVELS)[number];

export interface AlpsMeta {
  /** 구울 때의 코스·해 자리 지문(bake/pack.ts의 courseMark). */
  mark: string;
  suns: Record<TimeOfDay, { az: number; el: number }>;
  /** 구울 때의 출발 전 영상 카메라 길(트랙 정의의 introAerial — 이 길에서만 보이는 땅은 성기게 굽는다). */
  air: { from: readonly [number, number, number]; to: readonly [number, number, number] };
  far: { side: number; layers: number; stack: number; meshes: Record<MeshLevel, AlpsMesh> };
  ground: { x0: number; z0: number; size: number; meshes: Record<MeshLevel, AlpsMesh> };
}

/** scripts/assets/alps.mjs가 만든다. */
export const ALPS_META = metaJson as unknown as AlpsMeta;

export const alpsUrl = (file: string): string => assetUrl(`assets/alps/${file}`);
