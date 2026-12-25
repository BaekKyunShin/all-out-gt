/** 워커에게 가는 것과 돌아오는 것. */
interface Ask<Job> {
  id: number;
  job: Job;
}
interface Answer<Out> {
  id: number;
  out?: Out;
  error?: string;
}

export interface WorkPoolOptions<Job, Out> {
  /** 워커 수. */
  size: number;
  make: () => Worker;
  /** 워커를 못 쓰는 브라우저에서 이 스레드가 대신 부르는 것(워커가 부르는 것과 같은 함수). */
  run: (job: Job, signal?: AbortSignal) => Promise<Out>;
  signal?: AbortSignal;
}

/** 무거운 셈(그림 바꾸기·메시 풀기)을 워커 몇에 나눠 준다. 다 쓰면 close로 내보낸다. signal이 끊기면 하던 것까지 멈춘다. */
export class WorkPool<Job, Out> {
  private readonly workers: Worker[] = [];
  private readonly waiting = new Map<number, { resolve: (out: Out) => void; reject: (e: Error) => void }>();
  private readonly here: WorkPoolOptions<Job, Out>['run'];
  private readonly signal?: AbortSignal;
  private readonly stop = (): void => this.close();
  private next = 0;

  constructor({ size, make, run, signal }: WorkPoolOptions<Job, Out>) {
    this.here = run;
    this.signal = signal;
    signal?.addEventListener('abort', this.stop);
    if (typeof Worker !== 'function' || typeof OffscreenCanvas !== 'function') return;
    for (let k = 0; k < size; k++) {
      const w = make();
      w.onmessage = ({ data }: MessageEvent<Answer<Out>>) => {
        const job = this.waiting.get(data.id);
        this.waiting.delete(data.id);
        if (data.error === undefined) job?.resolve(data.out as Out);
        else job?.reject(new Error(data.error));
      };
      w.onerror = (e) => {
        for (const j of this.waiting.values()) j.reject(new Error(e.message));
        this.waiting.clear();
      };
      this.workers.push(w);
    }
  }

  /** transfer = 베끼지 않고 넘길 것(이쪽에서는 더 쓰지 못한다). */
  run(job: Job, transfer: Transferable[] = []): Promise<Out> {
    if (this.signal?.aborted) return Promise.reject(new Error('닫힘'));
    if (this.workers.length === 0) return this.here(job, this.signal);
    const id = this.next++;
    return new Promise((resolve, reject) => {
      this.waiting.set(id, { resolve, reject });
      this.workers[id % this.workers.length]!.postMessage({ id, job } satisfies Ask<Job>, transfer);
    });
  }

  close(): void {
    this.signal?.removeEventListener('abort', this.stop);
    for (const w of this.workers) w.terminate();
    this.workers.length = 0;
    for (const j of this.waiting.values()) j.reject(new Error('닫힘'));
    this.waiting.clear();
  }
}

/** 워커 쪽: 온 일마다 run을 부르고 답한다. moved = 답에 든, 베끼지 않고 넘길 것. */
export function serveWork<Job, Out>(run: (job: Job) => Promise<Out>, moved: (out: Out) => ArrayBufferLike[]): void {
  const port = self as unknown as { onmessage: ((e: MessageEvent<Ask<Job>>) => void) | null; postMessage(m: Answer<Out>, transfer?: Transferable[]): void };
  port.onmessage = ({ data: { id, job } }) => {
    run(job).then(
      (out) => port.postMessage({ id, out }, [...new Set(moved(out))] as Transferable[]),
      (e: unknown) => port.postMessage({ id, error: String(e) }),
    );
  };
}
