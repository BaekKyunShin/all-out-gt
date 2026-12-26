import { download, runAtlasJob, type AtlasJob } from './atlas';
import { WorkPool } from './workPool';

/** 산·절벽·나무 그림을 바꾸는 워커 몇 개. */
export class AtlasPool extends WorkPool<AtlasJob, Uint8Array[][]> {
  constructor(size: number, signal?: AbortSignal) {
    super({ size, signal, run: runAtlasJob, make: () => new Worker(new URL('./atlas.worker.ts', import.meta.url), { type: 'module' }) });
  }

  /** 맡긴 그림은 모두 바로 받기 시작하고, 온 차례대로 푼다: 받기까지 워커에게 맡기면 줄 선 그림은 앞 그림을 다 풀 때까지 묻지도 않아 느린 망에서 늦어진다. */
  override async run(job: AtlasJob, transfer: Transferable[] = [], first = false): Promise<Uint8Array[][]> {
    const url = typeof job.url === 'string' && !this.shut ? await download(job.url, this.signal) : job.url;
    return super.run({ ...job, url }, transfer, first);
  }
}
