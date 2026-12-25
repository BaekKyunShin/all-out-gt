import { runAtlasJob, type AtlasJob } from './atlas';
import { WorkPool } from './workPool';

/** 산·절벽·나무 그림을 바꾸는 워커 몇 개. */
export class AtlasPool extends WorkPool<AtlasJob, Uint8Array[][]> {
  constructor(size: number, signal?: AbortSignal) {
    super({ size, signal, run: runAtlasJob, make: () => new Worker(new URL('./atlas.worker.ts', import.meta.url), { type: 'module' }) });
  }
}
