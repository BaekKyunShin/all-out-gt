import { runAtlasJob, type AtlasJob, type AtlasResult } from './atlas';

/** 산 그림을 바꾸는 워커 몇 개. 워커를 못 만들면 이 스레드에서 한다. 다 쓰면 close로 내보낸다. */
export class AtlasPool {
  private readonly workers: Worker[] = [];
  private readonly waiting = new Map<number, { resolve: (l: Uint8Array[][]) => void; reject: (e: Error) => void }>();
  private next = 0;

  constructor(size: number) {
    if (typeof Worker !== 'function' || typeof OffscreenCanvas !== 'function') return;
    for (let k = 0; k < size; k++) {
      const w = new Worker(new URL('./atlas.worker.ts', import.meta.url), { type: 'module' });
      w.onmessage = (e: MessageEvent<AtlasResult>) => {
        const job = this.waiting.get(e.data.id);
        this.waiting.delete(e.data.id);
        if (e.data.layers) job?.resolve(e.data.layers);
        else job?.reject(new Error(e.data.error ?? '산 그림을 바꾸지 못했다'));
      };
      w.onerror = (e) => {
        for (const j of this.waiting.values()) j.reject(new Error(e.message));
        this.waiting.clear();
      };
      this.workers.push(w);
    }
  }

  run(job: Omit<AtlasJob, 'id'>): Promise<Uint8Array[][]> {
    const id = this.next++;
    if (this.workers.length === 0) return runAtlasJob({ ...job, id });
    return new Promise((resolve, reject) => {
      this.waiting.set(id, { resolve, reject });
      this.workers[id % this.workers.length]!.postMessage({ ...job, id } satisfies AtlasJob);
    });
  }

  close(): void {
    for (const w of this.workers) w.terminate();
    this.workers.length = 0;
    for (const j of this.waiting.values()) j.reject(new Error('닫힘'));
    this.waiting.clear();
  }
}
