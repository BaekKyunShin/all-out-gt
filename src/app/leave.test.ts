import { describe, expect, it, vi } from 'vitest';
import { releaseOnLeave } from './leave';

/** 게임에서 나간 뒤 그래픽 메모리가 묶여 남지 않는다(랜딩에서 다시 시작하면 두 벌이 된다). */
describe('페이지를 떠날 때 그래픽 메모리 내놓기(releaseOnLeave)', () => {
  const go = (win: EventTarget, type: string, persisted: boolean): void => void win.dispatchEvent(Object.assign(new Event(type), { persisted }));
  const watch = () => {
    const win = new EventTarget();
    const release = vi.fn();
    const reload = vi.fn();
    releaseOnLeave(win, release, reload);
    return { win, calls: () => [release.mock.calls.length, reload.mock.calls.length] };
  };

  it('브라우저가 페이지를 통째로 간직하면(뒤로 가기 캐시) 내놓고, 되돌아오면 새로 연다', () => {
    const { win, calls } = watch();
    go(win, 'pagehide', true);
    expect(calls()).toEqual([1, 0]);
    go(win, 'pageshow', true);
    expect(calls()).toEqual([1, 1]);
  });

  it('그냥 떠나거나 처음 열 때는 아무 일도 하지 않는다(떠난 페이지의 것은 브라우저가 치운다)', () => {
    const { win, calls } = watch();
    go(win, 'pageshow', false);
    go(win, 'pagehide', false);
    expect(calls()).toEqual([0, 0]);
  });
});
