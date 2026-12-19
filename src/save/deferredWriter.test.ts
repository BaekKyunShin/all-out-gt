import { afterEach, describe, expect, expectTypeOf, it, vi } from 'vitest';
import { DeferredWriter } from './deferredWriter';

/** 주행 중 저장소 쓰기 미루기(설계 9-2). 일은 가짜 저장소에 키마다 setItem 한 번. */

/** 키마다 쓴 값과 쓴 횟수. */
function fakeStorage() {
  const values = new Map<string, string>();
  const writes = new Map<string, number>();
  return {
    values,
    writes,
    /** 그 키에 그 값을 쓰는 일. */
    job: (key: string, value: string) => () => {
      values.set(key, value);
      writes.set(key, (writes.get(key) ?? 0) + 1);
    },
    total: () => [...writes.values()].reduce((a, b) => a + b, 0),
  };
}

/** 주행 중인가를 바꿀 수 있는 쓰개. */
function setup(driving = false) {
  const state = { driving };
  const writer = new DeferredWriter(() => state.driving);
  return { state, writer, storage: fakeStorage() };
}

/** 문서(visibilityState)·창 이벤트를 흉내 낸다. */
function page() {
  const doc = Object.assign(new EventTarget(), { visibilityState: 'visible' as DocumentVisibilityState });
  const win = new EventTarget();
  return {
    doc,
    win,
    hide: () => {
      doc.visibilityState = 'hidden';
      doc.dispatchEvent(new Event('visibilitychange'));
    },
    show: () => {
      doc.visibilityState = 'visible';
      doc.dispatchEvent(new Event('visibilitychange'));
    },
    leave: () => win.dispatchEvent(new Event('pagehide')),
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('DeferredWriter', () => {
  it('주행 중이 아니면 바로 쓴다', () => {
    const { writer, storage } = setup();
    writer.write('a', storage.job('a', '1'));
    expect(storage.values.get('a')).toBe('1');
  });

  it('주행 중에는 한 번도 쓰지 않고, 끝나고 flush하면 키마다 한 번씩', () => {
    const { state, writer, storage } = setup(true);
    writer.write('a', storage.job('a', '1'));
    writer.write('b', storage.job('b', '1'));
    writer.write('a', storage.job('a', '2'));
    expect(storage.total()).toBe(0);
    state.driving = false;
    writer.flush();
    expect(Object.fromEntries(storage.writes)).toEqual({ a: 1, b: 1 });
    expect(Object.fromEntries(storage.values)).toEqual({ a: '2', b: '1' });
  });

  it('같은 키를 여러 번 쓰면 마지막 일 하나만 한다', () => {
    const { state, writer, storage } = setup(true);
    const first = vi.fn();
    writer.write('a', first);
    for (let i = 2; i <= 5; i++) writer.write('a', storage.job('a', String(i)));
    state.driving = false;
    writer.flush();
    expect(first).not.toHaveBeenCalled();
    expect(storage.writes.get('a')).toBe(1);
    expect(storage.values.get('a')).toBe('5');
  });

  it('flush를 다시 불러도 이미 한 일은 다시 하지 않는다', () => {
    const { writer, storage } = setup(true);
    writer.write('a', storage.job('a', '1'));
    writer.flush();
    writer.flush();
    expect(storage.writes.get('a')).toBe(1);
  });

  it('주행 중에도 flush하면 쓴다(페이지를 떠날 때)', () => {
    const { writer, storage } = setup(true);
    writer.write('a', storage.job('a', '1'));
    writer.flush();
    expect(storage.values.get('a')).toBe('1');
  });

  it('주행이 끝난 뒤 쓰기가 오면 밀려 있던 키도 함께 쓴다(flush를 놓쳐도 남지 않게)', () => {
    const { state, writer, storage } = setup(true);
    writer.write('a', storage.job('a', '1'));
    state.driving = false;
    writer.write('b', storage.job('b', '1'));
    expect(Object.fromEntries(storage.writes)).toEqual({ a: 1, b: 1 });
  });

  it('주행 중에 미룬 일보다 그 뒤 바로 한 쓰기가 새것 — 미룬 옛 일은 버린다', () => {
    const { state, writer, storage } = setup(true);
    writer.write('a', storage.job('a', '옛'));
    state.driving = false;
    writer.write('a', storage.job('a', '새'));
    writer.flush();
    expect(storage.writes.get('a')).toBe(1);
    expect(storage.values.get('a')).toBe('새');
  });

  it('flush 중 일 안에서 다시 쓰면 새 일이 남는다 — 아직 안 한 옛 일이 덮지 않고, 새 키도 같은 flush에서 한다', () => {
    const { state, writer, storage } = setup(true);
    writer.write('a', () => {
      storage.job('a', '1')();
      writer.write('b', storage.job('b', '새'));
      writer.write('c', storage.job('c', '1'));
    });
    writer.write('b', storage.job('b', '옛'));
    state.driving = false;
    writer.flush();
    expect(Object.fromEntries(storage.values)).toEqual({ a: '1', b: '새', c: '1' });
    expect(Object.fromEntries(storage.writes)).toEqual({ a: 1, b: 1, c: 1 });
  });

  it('한 일이 버그로 던져도 다른 키는 마저 쓴다 — 던진 일은 버리고(다시 하지 않는다) console.error로 남긴다', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { writer, storage } = setup(true);
    const bug = new Error('버그');
    writer.write('a', storage.job('a', '1'));
    writer.write('b', () => {
      throw bug;
    });
    writer.write('c', storage.job('c', '1'));
    expect(() => writer.flush()).not.toThrow();
    expect(Object.fromEntries(storage.writes)).toEqual({ a: 1, c: 1 });
    expect(error).toHaveBeenCalledTimes(1);
    expect(error.mock.calls[0]).toContain('b');
    expect(error.mock.calls[0]).toContain(bug);
    writer.flush();
    expect(error).toHaveBeenCalledTimes(1);
  });

  it('drop: 그 키의 미룬 일을 버린다(다른 키는 그대로 · 없는 키는 아무 일 없음)', () => {
    const { writer, storage } = setup(true);
    writer.write('a', storage.job('a', '1'));
    writer.write('b', storage.job('b', '1'));
    writer.drop('a');
    writer.drop('없는 키');
    writer.flush();
    expect(Object.fromEntries(storage.writes)).toEqual({ b: 1 });
  });

  it('drop: flush 중 앞선 일이 뒤의 일을 버리면 그 일은 하지 않는다(계정 사본을 닫는 일이 그 사본의 쓰기를 버림)', () => {
    const { writer, storage } = setup(true);
    writer.write('a', () => writer.drop('b'));
    writer.write('b', storage.job('b', '1'));
    writer.flush();
    expect(storage.total()).toBe(0);
  });

  it('바로 쓰는 일이 버그로 던져도 부른 쪽으로 나가지 않는다', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { writer } = setup();
    expect(() =>
      writer.write('a', () => {
        throw new Error('버그');
      }),
    ).not.toThrow();
  });
});

describe('DeferredWriter.listen — 페이지를 떠날 때', () => {
  it('탭이 숨겨지면(visibilitychange hidden) 주행 중이어도 모두 쓴다', () => {
    const { writer, storage } = setup(true);
    const p = page();
    writer.listen(p.doc, p.win);
    writer.write('a', storage.job('a', '1'));
    writer.write('b', storage.job('b', '1'));
    p.show();
    expect(storage.total()).toBe(0);
    p.hide();
    expect(Object.fromEntries(storage.writes)).toEqual({ a: 1, b: 1 });
  });

  it('페이지를 떠나면(pagehide) 모두 쓴다', () => {
    const { writer, storage } = setup(true);
    const p = page();
    writer.listen(p.doc, p.win);
    writer.write('a', storage.job('a', '1'));
    p.leave();
    expect(storage.writes.get('a')).toBe(1);
  });

  it('끊으면 더는 듣지 않는다', () => {
    const { writer, storage } = setup(true);
    const p = page();
    const stop = writer.listen(p.doc, p.win);
    stop();
    writer.write('a', storage.job('a', '1'));
    p.hide();
    p.leave();
    expect(storage.total()).toBe(0);
  });

  it('브라우저 document·window를 그대로 넘길 수 있다', () => {
    expectTypeOf<Document>().toExtend<Parameters<DeferredWriter['listen']>[0]>();
    expectTypeOf<Window>().toExtend<Parameters<DeferredWriter['listen']>[1]>();
  });
});
