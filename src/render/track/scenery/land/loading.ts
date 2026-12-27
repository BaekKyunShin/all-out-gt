/** 받지 못한 것을 다시 묻기까지(ms). */
const RETRY_MS = 800;
/** 이만큼(ms) 지나도 안 온 것은 빼고 세운다(그 뒤에 오면 그때 붙인다). 화면을 여는 상한(Game의 SCENE_WAIT_MS 20초)보다 짧아야 온 것이라도 선 채로 열린다. */
export const PATIENCE_MS = 17_000;

/** 늦게 오는 배경 자료(구운 땅·절벽·산·나무)를 받고 기다리는 규칙. 장면 하나에 하나씩 둔다. */
export class LateLoads {
  private readonly label: string;
  private readonly patience: number;
  private readonly cut: AbortController;
  private job: Promise<void> = Promise.resolve();
  private done = false;

  /** cut = 장면을 짓기 전에 받기 시작한 것이 있으면 그것을 끊는 것(같이 끊긴다). */
  constructor(label: string, patience = PATIENCE_MS, cut = new AbortController()) {
    this.label = label;
    this.patience = patience;
    this.cut = cut;
  }

  /** 붙잡은 일이 다 끝나면 풀린다(못 받아도 끝난다). 또 붙잡으면 새 약속이 된다. */
  get ready(): Promise<void> {
    return this.job;
  }

  get loaded(): boolean {
    return this.done;
  }

  /** 버린 장면이다: 늦게 온 것을 붙이지 않는다. */
  get dead(): boolean {
    return this.cut.signal.aborted;
  }

  /** 받는 곳마다 넘긴다 — 장면을 버리면 끊긴다. */
  get signal(): AbortSignal {
    return this.cut.signal;
  }

  /** work가 다 될 때까지 아직 다 선 것이 아니다. */
  hold(work: Promise<unknown>): void {
    const mine = Promise.all([this.job, work]).then(() => {
      if (this.job === mine) this.done = true;
    });
    this.job = mine;
    this.done = false;
  }

  /** 끝나거나 기다리는 상한(share = 그 몫만)이 지나면 풀린다. 늦으면 undefined. */
  within<T>(work: Promise<T>, share = 1): Promise<T | undefined> {
    let timer: ReturnType<typeof setTimeout>;
    const late = new Promise<undefined>((open) => (timer = setTimeout(() => open(undefined), this.patience * share)));
    return Promise.race([work, late]).finally(() => clearTimeout(timer));
  }

  /** 받는다. 끊기면 한 번 더 묻고, 그래도 안 되면 없이 간다(하나를 못 받아도 나머지는 세운다). */
  async grab<T>(what: string, get: () => Promise<T>): Promise<T | undefined> {
    for (let again = true; ; again = false) {
      try {
        return await get();
      } catch (e) {
        if (this.dead) return undefined;
        if (!again) {
          console.warn(`[${this.label}] ${what}: 받지 못했다`, e);
          return undefined;
        }
        await new Promise((next) => setTimeout(next, RETRY_MS));
        if (this.dead) return undefined;
      }
    }
  }

  /** 받던 것을 모두 끊는다(다음 장면이 받을 망을 나눠 쓰지 않게). */
  stop(): void {
    this.cut.abort();
  }
}
