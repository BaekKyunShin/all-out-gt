import metaJson from '../../../../data/alpsMeta.json';
import type { TimeOfDay } from '../../../../data/conditions';

export interface AlpsMesh {
  vertexCount: number;
  indexCount: number;
  vertexBytes: number;
  indexBytes: number;
  origin: readonly number[];
  scale: readonly number[];
  /** [시작, 개수, (땅만) 상자 최소 xyz · 최대 xyz]. */
  groups: readonly (readonly number[])[];
}

export interface AlpsMeta {
  /** 구울 때의 코스·해 자리 지문(bake/pack.ts의 courseMark). */
  mark: string;
  suns: Record<TimeOfDay, { az: number; el: number }>;
  far: { side: number; layers: number; stack: number; meshes: readonly AlpsMesh[] };
  ground: { x0: number; z0: number; size: number; meshes: readonly AlpsMesh[] };
}

/** scripts/assets/alps.mjs가 만든다. */
export const ALPS_META = metaJson as unknown as AlpsMeta;

export const alpsUrl = (file: string): string => `${import.meta.env.BASE_URL}assets/alps/${file}`;
