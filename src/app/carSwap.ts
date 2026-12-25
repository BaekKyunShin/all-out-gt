import type { Scene } from 'three';
import type { CarModel } from '../render/car/buildCar';
import type { CarView } from '../render/car/carView';

/**
 * 차 화면 모델을 멈칫하지 않고 바꾸는 도구(순수 로직 — 무엇을 받고 어떻게 그릴 준비를 하는지는 밖에서 준다).
 * - ModelSwap: 받기 → 그릴 준비(셰이더 미리 컴파일) → 교체. 준비가 끝날 때까지 지금 모델이 그대로 보인다.
 * - ModelCache: 방금 보던 차 모델을 잠깐 보관(차고에서 되돌아갈 때 다시 받아 손보지 않게).
 * - reusePlan: 레이스를 다시 세울 때 서 있던 상대 차의 화면 모델을 다시 쓰는 짝짓기.
 */
export interface SwapSteps {
  /** 새 모델을 받는다(실패하면 지금 모델을 그대로 둔다). */
  load(): Promise<CarModel>;
  /** 장면에 넣기 전에 그릴 준비를 한다(셰이더 컴파일 등). 실패해도 끼운다. */
  warm?(model: CarModel): Promise<void>;
  /** 밀려난 모델을 치운다(기본: dispose). */
  retire?(model: CarModel): void;
  /** 끼우지 못한 새 모델을 치운다(기본: dispose). */
  discard?(model: CarModel): void;
}

/** 차 한 대(뷰 하나)의 모델 교체 요청을 순서대로 관리한다: 마지막 요청만 끼운다. */
export class ModelSwap {
  private ticket = 0;
  /** 마지막 요청이 아직 끝나지 않았는지. */
  private running = false;
  /** 마지막 요청이 끝나면(끼웠든 못 받았든) 풀린다. 요청이 없었으면 이미 풀려 있다. */
  done: Promise<unknown> = Promise.resolve();

  /** 받고 있는 요청이 있으면 끼우지 않게 한다. */
  cancel(): void {
    this.ticket++;
    this.running = false;
  }

  /** 마지막 요청을 아직 받거나 준비하는 중인지(끝나면 — 끼웠든 못 받았든 — 거짓). 취소하면 곧바로 거짓. */
  get busy(): boolean {
    return this.running;
  }

  /**
   * 새 모델을 받아 그릴 준비를 마친 뒤 뷰의 지금 모델 자리에 끼운다. 끼웠으면 true.
   * 그 사이 더 새 요청이 왔거나, 취소됐거나, 지금 모델이 장면에서 빠졌으면 받은 모델을 버리고 false.
   */
  request(view: CarView, scene: Scene, steps: SwapSteps): Promise<boolean> {
    const ticket = ++this.ticket;
    this.running = true;
    const all = this.run(view, scene, steps, ticket).finally(() => {
      if (ticket === this.ticket) this.running = false;
    });
    this.done = all;
    return all;
  }

  private async run(view: CarView, scene: Scene, steps: SwapSteps, ticket: number): Promise<boolean> {
    const stale = (): boolean => ticket !== this.ticket || !view.model.root.parent;
    let next: CarModel;
    try {
      next = await steps.load();
    } catch {
      return false;
    }
    const drop = (): false => {
      (steps.discard ?? ((m: CarModel) => m.dispose()))(next);
      return false;
    };
    if (stale()) return drop();
    try {
      await steps.warm?.(next);
    } catch {
      // 미리 컴파일을 못 해도(컨텍스트 손실 등) 처음 그릴 때 컴파일되므로 그대로 끼운다.
    }
    if (stale()) return drop();
    const old = view.model;
    next.root.position.copy(old.root.position);
    next.root.quaternion.copy(old.root.quaternion);
    next.root.visible = old.root.visible;
    scene.remove(old.root);
    scene.add(next.root);
    view.model = next;
    (steps.retire ?? ((m: CarModel) => m.dispose()))(old);
    return true;
  }
}

/**
 * 받기 순서 문: 먼저 받을 것(플레이어 차)이 끝날 때까지 다른 받기(상대 차 원본)를 미뤄 둔다.
 * 느린 망에서 첫 화면이 기다리는 플레이어 차가 쓰지도 않는 상대 차들과 대역폭을 나누지 않게 한다.
 * 먼저 것이 실패해도 열고, 최대 대기(ms)가 지나도 연다.
 */
export class LoadGate {
  private open: Promise<unknown> = Promise.resolve();

  /** until이 끝날 때까지(최대 maxMs) 막는다. */
  hold(until: Promise<unknown>, maxMs: number): void {
    const settled = until.then(
      () => undefined,
      () => undefined,
    );
    this.open = Promise.race([settled, new Promise<void>((done) => setTimeout(done, maxMs))]);
  }

  /** 문이 열리면 load를 시작한다. */
  run<T>(load: () => Promise<T>): Promise<T> {
    return this.open.then(load);
  }
}

/**
 * 한 번에 하나씩 받는 줄(친구 방의 차). 원본 하나를 푸는 데 화면이 0.1초쯤 멈추므로, 판이 도는 동안에는
 * 붙잡아 둔다(hold): 받던 것은 마저 받고 다음 것은 놓아 줄 때(release) 시작한다.
 */
export class LoadLine {
  /** 하나가 이만큼(ms) 걸리면 기다리지 않고 다음을 시작한다. */
  private readonly maxMs: number;
  private last: Promise<unknown> = Promise.resolve();
  private held: { promise: Promise<void>; open: () => void } | undefined;

  constructor(maxMs: number) {
    this.maxMs = maxMs;
  }

  hold(): void {
    if (this.held) return;
    let open!: () => void;
    const promise = new Promise<void>((done) => (open = done));
    this.held = { promise, open };
  }

  release(): void {
    this.held?.open();
    this.held = undefined;
  }

  /** wanted = 차례가 왔을 때 아직 쓸 것인가. 아니면 받지 않고 거부하며 다음으로 넘어간다(기다리는 동안 차를 여러 번 바꾸면 마지막 것만 받게). */
  run<T>(load: () => Promise<T>, wanted: () => boolean = () => true): Promise<T> {
    const turn = this.last.then(async () => {
      while (this.held) await this.held.promise; // 놓자마자 다시 붙잡았을 수 있다
    });
    const loading = turn.then(() => {
      if (!wanted()) throw new Error('기다리는 동안 쓰지 않게 되어 받지 않았다');
      return load();
    });
    const settled = loading.then(
      () => undefined,
      () => undefined,
    );
    this.last = turn.then(() => Promise.race([settled, new Promise<void>((done) => setTimeout(done, this.maxMs))]));
    return loading;
  }
}

/**
 * 방금 쓰던 차 모델 몇 개를 열쇠(차·색)로 보관한다. 자리가 차면 가장 오래된 것부터 치운다.
 * 고정한 열쇠 하나는 자리 수에 들지 않고 밀려나지 않는다.
 */
export class ModelCache {
  private readonly size: number;
  private readonly items = new Map<string, CarModel>();
  private pinned?: string;

  constructor(size: number) {
    this.size = size;
  }

  /** 이 열쇠의 모델은 밀어내지 않는다(한 번에 하나, undefined면 고정 없음). */
  pin(key: string | undefined): void {
    this.pinned = key;
    this.trim();
  }

  /** 보관한다(장면에서는 이미 뺀 모델). */
  put(key: string, model: CarModel): void {
    this.items.get(key)?.dispose();
    this.items.delete(key);
    this.items.set(key, model);
    this.trim();
  }

  private trim(): void {
    const loose = (): string[] => [...this.items.keys()].filter((k) => k !== this.pinned);
    for (let keys = loose(); keys.length > this.size; keys = loose()) {
      this.items.get(keys[0]!)?.dispose();
      this.items.delete(keys[0]!);
    }
  }

  /** 꺼낸다(보관함에서는 빠진다). 없으면 undefined. */
  take(key: string): CarModel | undefined {
    const m = this.items.get(key);
    if (m) this.items.delete(key);
    return m;
  }

  clear(): void {
    for (const m of this.items.values()) m.dispose();
    this.items.clear();
  }
}

/**
 * 새 그리드의 각 자리에 다시 쓸 기존 차의 번호(없으면 -1). 같은 차종·같은 색이어야 하고, 한 대는 한 번만 쓴다.
 * 같은 자리에 서 있던 차를 먼저 짝짓는다(다시 시작처럼 그리드가 그대로면 아무것도 옮기지 않는다).
 */
export function reusePlan(old: readonly { id: string; paint: number }[], next: readonly { id: string; paint: number }[]): number[] {
  const same = (a: { id: string; paint: number }, b: { id: string; paint: number }): boolean => a.id === b.id && a.paint === b.paint;
  const used = new Array<boolean>(old.length).fill(false);
  const plan = next.map((n, i) => {
    if (i < old.length && same(old[i]!, n)) {
      used[i] = true;
      return i;
    }
    return -1;
  });
  next.forEach((n, i) => {
    if (plan[i] !== -1) return;
    const k = old.findIndex((o, j) => !used[j] && same(o, n));
    if (k < 0) return;
    used[k] = true;
    plan[i] = k;
  });
  return plan;
}
