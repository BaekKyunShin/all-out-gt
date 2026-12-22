import { Group, Scene } from 'three';
import { describe, expect, it, vi } from 'vitest';
import type { CarModel } from '../render/car/buildCar';
import { CarView } from '../render/car/carView';
import { LoadGate, LoadLine, ModelCache, ModelSwap, reusePlan } from './carSwap';

/** 시험용 차 모델: 뿌리 노드와 dispose 기록만 있다. */
function fake(name: string): CarModel & { disposed: boolean } {
  const root = new Group();
  root.name = name;
  const m = { root, body: new Group(), disposed: false, dispose: () => void (m.disposed = true) };
  return m as unknown as CarModel & { disposed: boolean };
}

/** 밖에서 끝내는 약속. */
function gate<T>(): { promise: Promise<T>; open: (v: T) => void; fail: (e: unknown) => void } {
  let open!: (v: T) => void;
  let fail!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    open = res;
    fail = rej;
  });
  return { promise, open, fail };
}

function staged(): { scene: Scene; view: CarView; first: CarModel & { disposed: boolean } } {
  const scene = new Scene();
  const first = fake('first');
  first.root.position.set(3, 0.2, -40);
  first.root.rotation.y = 1.1;
  scene.add(first.root);
  return { scene, view: new CarView(first), first };
}

describe('차 모델 바꿔 끼우기(받기 → 그릴 준비 → 교체)', () => {
  it('그릴 준비(셰이더 미리 컴파일)가 끝난 뒤에 끼운다: 그 전까지는 지금 모델이 그대로 보인다', async () => {
    const { scene, view, first } = staged();
    const next = fake('next');
    const warm = gate<void>();
    const swap = new ModelSwap();
    const done = swap.request(view, scene, { load: () => Promise.resolve(next), warm: () => warm.promise });
    await Promise.resolve();
    await Promise.resolve();
    expect(view.model).toBe(first);
    expect(next.root.parent).toBeNull();
    warm.open();
    expect(await done).toBe(true);
    expect(view.model).toBe(next);
    expect(next.root.parent).toBe(scene);
    expect(first.root.parent).toBeNull();
  });

  it('같은 자리·같은 방향에 끼우고, 밀려난 모델은 정해 준 대로 치운다', async () => {
    const { scene, view, first } = staged();
    const next = fake('next');
    const retired: CarModel[] = [];
    await new ModelSwap().request(view, scene, { load: () => Promise.resolve(next), retire: (m) => retired.push(m) });
    expect(next.root.position.toArray()).toEqual([3, 0.2, -40]);
    expect(next.root.quaternion.equals(first.root.quaternion)).toBe(true);
    expect(retired).toEqual([first]);
    // retire를 안 주면 dispose한다.
    const third = fake('third');
    await new ModelSwap().request(view, scene, { load: () => Promise.resolve(third) });
    expect(next.disposed).toBe(true);
  });

  it('빠르게 여러 번 바꾸면 마지막 요청만 끼운다(먼저 도착한 옛 요청은 버린다)', async () => {
    const { scene, view, first } = staged();
    const swap = new ModelSwap();
    const a = fake('a');
    const b = fake('b');
    const loadA = gate<CarModel>();
    const loadB = gate<CarModel>();
    const dropped: CarModel[] = [];
    const doneA = swap.request(view, scene, { load: () => loadA.promise, discard: (m) => dropped.push(m) });
    const doneB = swap.request(view, scene, { load: () => loadB.promise, discard: (m) => dropped.push(m) });
    // 나중 요청이 먼저 도착해도, 먼저 요청이 나중에 도착해도 결과는 b다.
    loadB.open(b);
    expect(await doneB).toBe(true);
    loadA.open(a);
    expect(await doneA).toBe(false);
    expect(view.model).toBe(b);
    expect(dropped).toEqual([a]);
    expect(first.root.parent).toBeNull();
  });

  it('받는 사이 차가 장면에서 빠졌으면(레이스 종료·다른 차로 교체) 받은 모델은 버린다', async () => {
    const { scene, view, first } = staged();
    const next = fake('next');
    const load = gate<CarModel>();
    const done = new ModelSwap().request(view, scene, { load: () => load.promise });
    scene.remove(first.root);
    load.open(next);
    expect(await done).toBe(false);
    expect(next.disposed).toBe(true);
    expect(next.root.parent).toBeNull();
  });

  it('못 받으면 지금 모델을 그대로 두고 false, 그릴 준비가 실패해도 끼우기는 한다', async () => {
    const { scene, view, first } = staged();
    const swap = new ModelSwap();
    expect(await swap.request(view, scene, { load: () => Promise.reject(new Error('404')) })).toBe(false);
    expect(view.model).toBe(first);
    const next = fake('next');
    expect(await swap.request(view, scene, { load: () => Promise.resolve(next), warm: () => Promise.reject(new Error('context lost')) })).toBe(true);
    expect(view.model).toBe(next);
  });

  it('취소하면 받고 있던 요청은 끼우지 않는다', async () => {
    const { scene, view, first } = staged();
    const swap = new ModelSwap();
    const load = gate<CarModel>();
    const done = swap.request(view, scene, { load: () => load.promise });
    swap.cancel();
    load.open(fake('late'));
    expect(await done).toBe(false);
    expect(view.model).toBe(first);
  });

  it('busy: 마지막 요청이 끝날 때까지(끼웠든 못 받았든) 참, 취소하면 곧바로 거짓', async () => {
    const { scene, view } = staged();
    const swap = new ModelSwap();
    expect(swap.busy).toBe(false);
    const a = gate<CarModel>();
    const first = swap.request(view, scene, { load: () => a.promise });
    expect(swap.busy).toBe(true);
    a.open(fake('a'));
    await first;
    expect(swap.busy).toBe(false);

    const fail = swap.request(view, scene, { load: () => Promise.reject(new Error('404')) });
    expect(swap.busy).toBe(true);
    await fail;
    expect(swap.busy).toBe(false);

    const c = gate<CarModel>();
    void swap.request(view, scene, { load: () => c.promise });
    swap.cancel();
    expect(swap.busy).toBe(false);
  });

  it('busy: 옛 요청이 끝나도 더 새 요청이 받는 중이면 참이다', async () => {
    const { scene, view } = staged();
    const swap = new ModelSwap();
    const old = gate<CarModel>();
    const newer = gate<CarModel>();
    const oldDone = swap.request(view, scene, { load: () => old.promise });
    const newDone = swap.request(view, scene, { load: () => newer.promise });
    old.open(fake('old'));
    expect(await oldDone).toBe(false);
    expect(swap.busy).toBe(true);
    newer.open(fake('new'));
    expect(await newDone).toBe(true);
    expect(swap.busy).toBe(false);
  });
});

describe('본 차 모델 잠깐 보관(차고에서 되돌아갈 때 다시 받지 않게)', () => {
  it('넣어 둔 모델은 같은 열쇠로 한 번 꺼낸다', () => {
    const cache = new ModelCache(2);
    const a = fake('a');
    cache.put('a', a);
    expect(cache.take('a')).toBe(a);
    expect(cache.take('a')).toBeUndefined();
    expect(a.disposed).toBe(false);
  });

  it('자리가 차면 가장 오래된 것부터 치운다(dispose)', () => {
    const cache = new ModelCache(2);
    const [a, b, c] = [fake('a'), fake('b'), fake('c')];
    cache.put('a', a);
    cache.put('b', b);
    cache.put('c', c);
    expect(a.disposed).toBe(true);
    expect(cache.take('a')).toBeUndefined();
    expect(cache.take('b')).toBe(b);
    expect(cache.take('c')).toBe(c);
  });

  it('같은 열쇠로 또 넣으면 먼저 것은 치운다', () => {
    const cache = new ModelCache(2);
    const [a1, a2] = [fake('a1'), fake('a2')];
    cache.put('a', a1);
    cache.put('a', a2);
    expect(a1.disposed).toBe(true);
    expect(cache.take('a')).toBe(a2);
  });

  it('고정한 열쇠는 자리가 차도 밀려나지 않는다(차고에 들어올 때 타던 차: 둘러보다 되돌아가면 바로 나온다)', () => {
    const cache = new ModelCache(2);
    const [own, a, b, c] = [fake('own'), fake('a'), fake('b'), fake('c')];
    cache.pin('own');
    cache.put('own', own);
    cache.put('a', a);
    cache.put('b', b);
    cache.put('c', c);
    expect(own.disposed).toBe(false);
    expect(a.disposed).toBe(true);
    expect(cache.take('own')).toBe(own);
    // 고정을 옮기면 예전 것은 보통 순서대로 밀려난다.
    cache.put('own', own);
    cache.pin('b');
    cache.put('d', fake('d'));
    cache.put('e', fake('e'));
    expect(own.disposed).toBe(true);
    expect(cache.take('b')).toBe(b);
  });

  it('비우면 모두 치운다', () => {
    const cache = new ModelCache(3);
    const [a, b] = [fake('a'), fake('b')];
    cache.put('a', a);
    cache.put('b', b);
    cache.clear();
    expect([a.disposed, b.disposed]).toEqual([true, true]);
    expect(cache.take('b')).toBeUndefined();
  });
});

describe('상대 차 다시 쓰기(레이스를 다시 세울 때 화면 모델을 새로 만들지 않는다)', () => {
  const car = (id: string, paint: number): { id: string; paint: number } => ({ id, paint });

  it('같은 차종·같은 색으로 서 있던 차를 다시 쓴다. 같은 자리의 차를 먼저', () => {
    const grid = [car('gtr', 1), car('r8', 2), car('gtr', 3)];
    expect(reusePlan(grid, grid)).toEqual([0, 1, 2]);
  });

  it('상대 수가 줄면 앞에서부터 그대로, 늘면 새 자리만 새로 만든다(-1)', () => {
    const seven = [car('a', 1), car('b', 2), car('c', 3), car('a', 4), car('b', 5), car('c', 6), car('a', 7)];
    expect(reusePlan(seven, seven.slice(0, 3))).toEqual([0, 1, 2]);
    expect(reusePlan(seven.slice(0, 3), seven)).toEqual([0, 1, 2, -1, -1, -1, -1]);
    expect(reusePlan([], seven.slice(0, 2))).toEqual([-1, -1]);
  });

  it('자리가 바뀌어도 같은 차종·같은 색이면 찾아 쓰고, 한 대를 두 번 쓰지 않는다', () => {
    const old = [car('gtr', 1), car('r8', 2), car('gtr', 1)];
    expect(reusePlan(old, [car('r8', 2), car('gtr', 1), car('gtr', 1), car('gtr', 1)])).toEqual([1, 0, 2, -1]);
  });

  it('차종이나 색이 다르면 다시 쓰지 않는다', () => {
    expect(reusePlan([car('gtr', 1)], [car('gtr', 2), car('r8', 1)])).toEqual([-1, -1]);
  });
});

describe('받기 순서 문(플레이어 차를 먼저 받고 상대 차는 그 뒤에)', () => {
  it('막지 않았으면 곧바로 받는다', async () => {
    const door = new LoadGate();
    let called = 0;
    expect(await door.run(() => Promise.resolve(++called))).toBe(1);
  });

  it('막아 두면 그 약속이 끝날 때까지 받기를 시작하지 않는다(실패로 끝나도 연다)', async () => {
    const door = new LoadGate();
    const first = gate<void>();
    door.hold(first.promise, 60_000);
    let called = 0;
    const done = door.run(() => Promise.resolve(++called));
    await Promise.resolve();
    await Promise.resolve();
    expect(called).toBe(0);
    first.fail(new Error('404'));
    expect(await done).toBe(1);
  });

  it('너무 오래 걸리면(최대 대기) 기다리지 않고 받는다', async () => {
    vi.useFakeTimers();
    try {
      const door = new LoadGate();
      door.hold(new Promise(() => {}), 8000);
      let called = 0;
      const done = door.run(() => Promise.resolve(++called));
      await vi.advanceTimersByTimeAsync(7999);
      expect(called).toBe(0);
      await vi.advanceTimersByTimeAsync(2);
      expect(await done).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('한 대씩 받는 줄(친구 방)', () => {
  const settle = async (): Promise<void> => {
    for (let k = 0; k < 20; k++) await Promise.resolve();
  };
  /** 줄에 셋을 세운다. asked = 받기 시작한 차례. */
  function three(line: LoadLine): { asked: number[]; loads: ReturnType<typeof gate<number>>[]; done: Promise<number>[] } {
    const asked: number[] = [], loads = [0, 1, 2].map(() => gate<number>());
    const done = loads.map((load, i) => line.run(() => {
      asked.push(i);
      return load.promise;
    }));
    return { asked, loads, done };
  }

  it('앞의 것이 끝나야 다음을 시작한다(실패해도 이어 가고, 실패는 부른 쪽에 알린다)', async () => {
    const { asked, loads, done } = three(new LoadLine(60_000));
    await settle();
    expect(asked).toEqual([0]);
    loads[0]!.fail(new Error('404'));
    await expect(done[0]).rejects.toThrow('404');
    await settle();
    expect(asked).toEqual([0, 1]);
    loads[1]!.open(7);
    expect(await done[1]).toBe(7);
    await settle();
    expect(asked).toEqual([0, 1, 2]);
  });

  it('붙잡아 두면 받던 것만 마저 받고, 놓아야 다음을 시작한다. 놓자마자 다시 붙잡으면 그대로 멈춰 있다', async () => {
    const line = new LoadLine(60_000), { asked, loads, done } = three(line);
    await settle();
    line.hold();
    loads[0]!.open(1);
    expect(await done[0]).toBe(1);
    await settle();
    expect(asked).toEqual([0]);
    line.release();
    line.hold(); // 판에서 곧바로 다음 판으로
    await settle();
    expect(asked).toEqual([0]);
    line.release();
    await settle();
    expect(asked).toEqual([0, 1]);
  });

  it('차례가 왔을 때 더 쓰지 않는 것은 받지 않고 바로 다음으로 넘어간다', async () => {
    const line = new LoadLine(60_000), first = gate<number>(), asked: number[] = [];
    let want = 1;
    void line.run(() => first.promise);
    const done = [1, 2, 3].map((i) => line.run(() => {
      asked.push(i);
      return Promise.resolve(i);
    }, () => want === i));
    const skipped = Promise.allSettled(done.slice(0, 2));
    await settle();
    want = 3; // 앞의 것을 받는 동안 마음을 바꿨다
    first.open(0);
    expect(await done[2]).toBe(3);
    expect(asked).toEqual([3]);
    expect((await skipped).map((r) => r.status)).toEqual(['rejected', 'rejected']);
  });

  it('하나가 끝없이 걸려도 줄이 막히지 않는다', async () => {
    vi.useFakeTimers();
    try {
      const { asked } = three(new LoadLine(8000));
      await vi.advanceTimersByTimeAsync(7999);
      expect(asked).toEqual([0]);
      await vi.advanceTimersByTimeAsync(2);
      expect(asked).toEqual([0, 1]);
    } finally {
      vi.useRealTimers();
    }
  });
});
