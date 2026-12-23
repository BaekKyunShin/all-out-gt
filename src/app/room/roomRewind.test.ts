import { describe, expect, it, vi } from 'vitest';
import { trackById } from '../../data/tracks';
import { LINE, SheetBook, type Line, type News } from '../../online/room/sheet';
import { KEY } from '../../sim/room/keys';
import { putBehind, roll, worldOn } from '../../sim/room/worldTestKit';
import { RoomRewind } from './roomRewind';

const at = (tick: number): number => Math.ceil(tick / 0.12);
const always = (): boolean => true;

/** 바로 앞뒤로 달리는 두 PC(0번이 뒤)와 방의 장부. */
function pair(bump = true): { book: SheetBook; a: RoomRewind; b: RoomRewind; send: (from: RoomRewind, runner: number, now: number, cov?: number) => News | undefined } {
  const world = worldOn(trackById('proving')!, 2, 1, { bump });
  roll(world.cars[1]!, 25);
  putBehind(world, 0, 1, 9, 0, 32);
  const book = new SheetBook(0, 2, 0), a = new RoomRewind(world.copy(), 0, 0), b = new RoomRewind(world.copy(), 1, 1);
  /** 그 PC의 조작을 cov틱까지 now틱에 방이 받는다. */
  const send = (from: RoomRewind, runner: number, now: number, cov = from.world.tick): News | undefined => {
    const { cov: ack } = from.book.sheets[runner]!;
    return book.take(runner, { from: ack, cov, assists: from.book.sheets[runner]!.assists, mark: null, lines: from.mine.filter((l) => l.tick >= ack && l.tick < cov) }, at(now));
  };
  return { book, a, b, send };
}
/** 방이 알린 조각을 두 PC가 모두 듣고 다시 돈다. */
const tell = (to: RoomRewind[], ...news: (News | undefined)[]): void => {
  for (const r of to) {
    for (const n of news) r.hear(n!);
    r.settle(always);
  }
};
const go = (r: RoomRewind, ticks: number, keys?: (tick: number) => [Line['kind'], number] | undefined): void => {
  for (let k = 0; k < ticks; k++) {
    const line = keys?.(r.world.tick);
    if (line) r.write(...line);
    r.advance();
  }
};
const weave = (tick: number): [Line['kind'], number] | undefined => (tick % 40 === 0 ? [LINE.keys, KEY.gas | (tick % 80 ? KEY.left : KEY.right)] : undefined);
const gas = (tick: number): [Line['kind'], number] | undefined => (tick === 0 ? [LINE.keys, KEY.gas] : undefined);

describe('RoomRewind: 모두가 같은 레이스', () => {
  it('늦게 닿은 조작을 그 틱에 넣고 다시 돌면 두 PC의 판이 같다', () => {
    const { a, b, send } = pair();
    go(a, 120, weave);
    go(b, 120, gas);
    expect(a.world.printAll()).not.toBe(b.world.printAll());
    tell([a, b], send(a, 0, 125), send(b, 1, 126));
    expect(a.world.tick).toBe(120);
    expect(a.world.printAll()).toBe(b.world.printAll());
    expect(a.confirmed).toBe(120);
  });

  it('주행 보조 단계를 처음 알게 되면 처음부터 다시 돈다', () => {
    const { a, b, send } = pair();
    go(b, 60, weave);
    go(a, 60, gas);
    tell([a, b], send(b, 1, 62), send(a, 0, 62));
    expect(a.book.sheets[1]!.assists).toBe(1);
    expect(a.world.printAll()).toBe(b.world.printAll());
  });

  it('짐작이 맞았으면 다시 돌지 않는다', () => {
    const { a, b, send } = pair();
    go(b, 20, gas);
    a.hear(send(b, 1, 20)!);
    go(a, 45, gas);
    go(b, 24);
    a.hear(send(b, 1, 45)!);
    expect(a.settle(always)).toBe(false);
  });

  it('몫을 다 쓰면 다음에 이어 돌고, 그동안 옛 판이 계속 간다', () => {
    const { a, b, send } = pair();
    go(a, 200, weave);
    go(b, 200, weave);
    const first = send(b, 1, 201)!;
    a.hear(first);
    b.hear(first);
    expect(a.settle(() => false)).toBe(false);
    expect(a.confirmed).toBe(-1);
    let frames = 1, asked = 0;
    for (; !a.settle(() => asked++ % 2 === 0); frames++) go(a, 2); // 한 프레임에 여덟 틱
    expect(frames).toBeGreaterThan(10);
    go(b, a.world.tick - 200);
    tell([a, b], send(a, 0, 260), send(b, 1, 260));
    expect(a.world.printAll()).toBe(b.world.printAll());
  });
});

describe('RoomRewind: 늦음', () => {
  it('소식이 없는 사람은 지나가는 것으로 짐작하고, 늦게 온 조작은 모두에게 지나간 것이 된다', () => {
    const { a, b, send } = pair();
    go(a, 20, gas);
    tell([a, b], send(a, 0, 20));
    go(a, 90);
    a.guess(50);
    a.settle(always);
    expect(a.world.through[1]).toBe(true);
    go(b, 110, gas);
    const late = send(b, 1, 118)!;
    expect(late.late).toBe(true);
    tell([a, b], late, send(a, 0, 119));
    expect(a.world.through[1]).toBe(true);
    expect(a.world.printAll()).toBe(b.world.printAll());
  });

  it('확정된 틱은 소식이 끊긴 사람을 0.35초 넘게 기다리지 않는다', () => {
    const { a, send } = pair();
    go(a, 200, gas);
    a.hear(send(a, 0, 200)!);
    a.guess(50);
    a.settle(always);
    expect(a.confirmed).toBe(200 - 42);
    expect(a.known(0)).toBe(158);
    expect(a.known(1)).toBe(0);
  });
});

describe('RoomRewind: 그림', () => {
  it('잠깐 늦은 것으로는 반투명해지지 않고, 0.1초 더 조용하면 반투명해진다', () => {
    const { a, b, send } = pair();
    go(b, 1);
    go(a, 1, gas);
    a.hear(send(b, 1, 1)!);
    a.hear(send(a, 0, 1)!);
    const tick = (n: number): void => {
      go(a, n);
      a.hear(send(a, 0, a.world.tick)!);
      a.guess(50);
      a.settle(always);
    };
    a.world.cars[0]!.placeAt(a.world.rules.track, a.world.cars[0]!.q.s - 40, 0);
    tick(55);
    expect(a.world.through[1]).toBe(true);
    expect(a.passing(1)).toBe(false);
    tick(15);
    expect(a.passing(1)).toBe(true);
    expect(a.passing(2)).toBe(false); // AI
  });

  it('통과 방의 친구는 늘 반투명하고 AI는 단단하다', () => {
    const { a } = pair(false);
    expect([a.passing(1), a.passing(2)]).toEqual([true, false]);
  });

  it('내가 복귀하면 내 화면에서는 모두가 반투명하고, 끝나기 0.15초 전에 단단해진다', () => {
    const { a, send } = pair();
    a.write(LINE.recover);
    a.write(LINE.keys, KEY.gas);
    go(a, 1);
    expect([a.passing(1), a.passing(2)]).toEqual([true, true]);
    go(a, 338);
    tell([a], send(a, 0, 340));
    expect(a.passing(2)).toBe(true);
    go(a, 4);
    expect(a.world.through[0]).toBe(true);
    expect(a.passing(2)).toBe(false);
  });
});

describe('RoomRewind: 끝', () => {
  it('판이 닫히면 방이 받은 데까지만 쓰고 모두 멈춘다', () => {
    const { a, b, send } = pair();
    go(a, 100, weave);
    go(b, 100, gas);
    tell([a, b], send(a, 0, 101), send(b, 1, 101));
    go(a, 60, weave); // 방에 닿지 못한 조작
    go(b, 80);
    for (const r of [a, b]) {
      r.close();
      go(r, 300 - r.world.tick);
      r.settle(always);
    }
    expect(a.world.printAll()).toBe(b.world.printAll());
    expect(a.world.done(0) && a.world.done(1)).toBe(true);
  });

  it('방이 나를 그만둔 것으로 치면 내 조작도 거기서 끝난다', () => {
    const { a, b, book, send } = pair();
    go(a, 60, gas);
    go(b, 60, gas);
    tell([a, b], send(a, 0, 60), send(b, 1, 60));
    go(a, 1, () => [LINE.keys, 0]); // 끝과 같은 수의 줄이 남는 때
    go(b, 1);
    tell([a, b], book.quit(0, at(70)), send(b, 1, 71));
    go(a, 60);
    go(b, 60);
    tell([a, b], send(b, 1, 122));
    expect(a.world.printAll()).toBe(b.world.printAll());
  });
});

describe('RoomRewind: 다시 이음', () => {
  it('끊긴 사이의 장부로 바꾸고 달라진 데부터 다시 돈다', () => {
    const { a, b, book, send } = pair();
    go(b, 300, weave);
    for (let t = 20; t <= 300; t += 20) b.hear(send(b, 1, t, t)!);
    go(a, 300, gas);
    expect(a.renew({ seq: book.seq, at: book.at, gathering: false, sheets: structuredClone(book.sheets) })).toBe(true);
    a.settle(always);
    b.hear(send(a, 0, 301)!);
    b.settle(always);
    a.hear({ runner: 0, at: 301, from: 0, cov: 300, assists: 0, mark: null, late: true, lines: a.mine.slice() });
    a.settle(always);
    expect(a.world.printAll()).toBe(b.world.printAll());
  });

  it('다시 시작한 방의 빈 장부는 받지 않는다: 내 것을 보내야 한다', () => {
    const { a, send } = pair();
    go(a, 50, gas);
    a.hear(send(a, 0, 50)!);
    expect(a.renew(new SheetBook(0, 2, at(60)))).toBe(false);
    expect(a.book.sheets[0]!.cov).toBe(50);
    expect(a.renew({ ...new SheetBook(0, 2, at(60)), gathering: false } as SheetBook)).toBe(true);
    expect(a.book.sheets[0]!.cov).toBe(0);
    expect(a.mine).toHaveLength(1); // 내 조작은 버리지 않는다
  });
});

describe('RoomRewind: 지문', () => {
  it('5초마다 지문을 내고, 다른 PC와 다르면 한 번 경고한다', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { a, b, send } = pair();
    const both = (t: number): void => {
      tell([a, b], send(a, 0, t), send(b, 1, t));
      a.tidy();
      b.tidy();
    };
    for (let t = 20; t <= 640; t += 20) {
      go(a, 20, weave);
      go(b, 20, gas);
      both(t);
    }
    expect(a.mark).toEqual(b.mark);
    expect(a.mark!.tick).toBe(600);
    b.hear({ runner: 0, at: 640, from: 640, cov: 641, assists: 0, late: false, lines: [], mark: a.mark });
    expect(warn).not.toHaveBeenCalled();
    b.hear({ runner: 0, at: 641, from: 641, cov: 642, assists: 0, late: false, lines: [], mark: { tick: 600, hash: 1 } });
    b.hear({ runner: 0, at: 642, from: 642, cov: 643, assists: 0, late: false, lines: [], mark: { tick: 600, hash: 2 } });
    expect(warn).toHaveBeenCalledOnce();
    expect(b.split).toBe(true);
    warn.mockRestore();
  });
});
