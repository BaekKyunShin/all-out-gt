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

/** 무거운 셈(그림 바꾸기·메시 풀기)을 워커 몇에 나눠 준다: 먼저 끝난 워커가 남은 일을 온 차례대로 이어받는다. 다 쓰면 close로 내보낸다. signal이 끊기면 하던 것까지 멈춘다. */
export class WorkPool<Job, Out> {
  private readonly workers: Worker[] = [];
  private readonly idle: Worker[] = [];
  private readonly line: { ask: Ask<Job>; transfer: Transferable[] }[] = [];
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
        this.feed(w);
      };
      w.onerror = (e) => {
        for (const j of this.waiting.values()) j.reject(new Error(e.message));
        this.waiting.clear();
      };
      this.workers.push(w);
      this.idle.push(w);
    }
  }

  /** 줄의 맨 앞 일을 이 워커에게. 없으면 쉰다. */
  private feed(w: Worker): void {
    const next = this.line.shift();
    if (next) w.postMessage(next.ask, next.transfer);
    else this.idle.push(w);
  }

  /** transfer = 베끼지 않고 넘길 것(이쪽에서는 더 쓰지 못한다). first = 기다리는 줄의 맨 앞에 세운다. */
  run(job: Job, transfer: Transferable[] = [], first = false): Promise<Out> {
    if (this.signal?.aborted) return Promise.reject(new Error('닫힘'));
    if (this.workers.length === 0) return this.here(job, this.signal);
    const id = this.next++;
    return new Promise((resolve, reject) => {
      this.waiting.set(id, { resolve, reject });
      this.line[first ? 'unshift' : 'push']({ ask: { id, job }, transfer });
      const w = this.idle.shift();
      if (w) this.feed(w);
    });
  }

  close(): void {
    this.signal?.removeEventListener('abort', this.stop);
    for (const w of this.workers) w.terminate();
    this.workers.length = this.idle.length = this.line.length = 0;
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
