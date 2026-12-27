import { describe, expect, it } from 'vitest';
import { SweepWatch } from './sweepWatch';

/** 버린 것을 시험이 정한 때에 치우는 브라우저. */
function browser() {
  const gone = new Set<object>();
  const dropped: object[] = [];
  let calls = 0;
  const sweep = (): void => dropped.forEach((o) => gone.add(o));
  const watch = new SweepWatch({
    weak: (o) => {
      dropped.push(o);
      return { deref: () => (gone.has(o) ? undefined : o) };
    },
    litter: () => {
      calls++;
      sweep();
    },
  });
  return { sweep, watch, calls: () => calls };
}

describe('SweepWatch — 사파리의 청소가 끊기면 다시 돌린다', () => {
  it('저절로 치워지면(30초마다) 아무 일도 하지 않는다', () => {
    const b = browser();
    for (let t = 0; t < 600; t += 60) {
      b.watch.drop({}, t);
      b.sweep();
    }
    expect(b.calls()).toBe(0);
  });

  it('앞서 버린 장면이 35초 넘게 남아 있으면 다음 장면을 버릴 때 한 번 치우게 한다', () => {
    const b = browser();
    b.watch.drop({}, 0);
    expect(b.calls()).toBe(0);
    b.watch.drop({}, 90);
    expect(b.calls()).toBe(1);
    b.sweep();
    b.watch.drop({}, 180);
    expect(b.calls()).toBe(1);
  });

  it('서킷을 빠르게 넘겨 보는 동안에는 기다린다(아직 청소할 때가 안 됐을 뿐이다)', () => {
    const b = browser();
    for (const t of [0, 5, 10, 15, 20, 25, 30, 35]) b.watch.drop({}, t);
    expect(b.calls()).toBe(0);
    b.watch.drop({}, 36);
    expect(b.calls()).toBe(1);
  });

  it('진짜 빈 배열을 만들어도 던지지 않는다', () => {
    const watch = new SweepWatch();
    const kept = {};
    watch.drop(kept, 0);
    expect(() => watch.drop({}, 100)).not.toThrow();
    expect(kept).toBeDefined();
  });
});
