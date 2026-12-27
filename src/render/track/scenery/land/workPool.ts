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

/** 이 PC에서 한꺼번에 돌릴 워커 수: 화면을 그리는 스레드와 브라우저가 쓸 몫을 남긴다(너무 많으면 오히려 화면이 멈칫하고 메모리도 겹친다). */
export const hands = (most: number): number => Math.min(most, Math.max(3, (navigator.hardwareConcurrency || 4) - 2));

interface Task<Job> {
  id: number;
  job: Job;
  transfer: Transferable[];
}

/** 무거운 셈(그림 바꾸기·메시 풀기)을 워커 몇에 나눠 준다: 먼저 끝난 워커가 남은 일을 온 차례대로 이어받는다. 다 쓰면 close로 내보낸다. signal이 끊기면 하던 것까지 멈춘다. */
export class WorkPool<Job, Out> {
  /** 워커마다 지금 하는 일(쉬면 undefined). */
  private readonly workers = new Map<Worker, Task<Job> | undefined>();
  private readonly line: Task<Job>[] = [];
  private readonly waiting = new Map<number, { resolve: (out: Out) => void; reject: (e: Error) => void }>();
  private readonly here: WorkPoolOptions<Job, Out>['run'];
  protected readonly signal?: AbortSignal;
  private readonly stop = (): void => this.close();
  private closed = false;
  private next = 0;

  constructor({ size, make, run, signal }: WorkPoolOptions<Job, Out>) {
    this.here = run;
    this.signal = signal;
    signal?.addEventListener('abort', this.stop);
    if (typeof Worker !== 'function' || typeof OffscreenCanvas !== 'function') return;
    for (let k = 0; k < size; k++) {
      const w = make();
      w.onmessage = ({ data: { id, out, error } }: MessageEvent<Answer<Out>>) => {
        const job = this.take(id);
        if (error === undefined) job?.resolve(out as Out);
        else job?.reject(new Error(error));
        this.workers.set(w, undefined);
        this.feed();
      };
      w.onerror = (e) => this.lose(w, e.message);
      this.workers.set(w, undefined);
    }
  }

  /** 닫혔거나 끊겼다: 더 맡지 않는다. */
  protected get shut(): boolean {
    return this.closed || this.signal?.aborted === true;
  }

  private take(id: number): { resolve: (out: Out) => void; reject: (e: Error) => void } | undefined {
    const job = this.waiting.get(id);
    this.waiting.delete(id);
    return job;
  }

  /** 쉬는 워커에게 줄의 맨 앞 일부터. 워커가 하나도 없으면(못 쓰는 브라우저 · 모두 죽었다) 이 스레드에서 한다. */
  private feed(): void {
    if (this.workers.size === 0) {
      for (const { id, job } of this.line.splice(0)) this.here(job, this.signal).then((out) => this.take(id)?.resolve(out), (e: Error) => this.take(id)?.reject(e));
      return;
    }
    for (const [w, busy] of this.workers) {
      if (busy !== undefined) continue;
      const next = this.line.shift();
      if (!next) return;
      this.workers.set(w, next);
      w.postMessage({ id: next.id, job: next.job } satisfies Ask<Job>, next.transfer);
    }
  }

  /** 뜨지 못했거나 죽은 워커: 하던 일은 줄의 맨 앞으로 돌아가 나머지 워커나 이 스레드가 이어 간다. 이미 넘긴 자료는 이쪽에 없으므로 그 일만 거절한다(부른 쪽이 다시 묻는다). */
  private lose(w: Worker, why: string): void {
    const task = this.workers.get(w);
    this.workers.delete(w);
    w.terminate();
    if (task?.transfer.length) this.take(task.id)?.reject(new Error(why || '워커가 멈췄다'));
    else if (task) this.line.unshift(task);
    this.feed();
  }

  /** transfer = 베끼지 않고 넘길 것(이쪽에서는 더 쓰지 못한다). first = 기다리는 줄의 맨 앞에 세운다. */
  run(job: Job, transfer: Transferable[] = [], first = false): Promise<Out> {
    if (this.shut) return Promise.reject(new Error('닫힘'));
    const id = this.next++;
    return new Promise((resolve, reject) => {
      this.waiting.set(id, { resolve, reject });
      this.line[first ? 'unshift' : 'push']({ id, job, transfer });
      this.feed();
    });
  }

  close(): void {
    this.closed = true;
    this.signal?.removeEventListener('abort', this.stop);
    for (const w of this.workers.keys()) w.terminate();
    this.workers.clear();
    this.line.length = 0;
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
