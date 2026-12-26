import { beforeEach, describe, expect, it, vi } from 'vitest';

/** 랜딩이 끝나면(게임이 이 문서를 이어받으면) 이 문서에 건 것이 모두 사라진다. 실제 랜딩으로 보는 것은 e2e/site.spec.ts. */
describe('랜딩의 수명', () => {
  let life: typeof import('./life');
  beforeEach(async () => {
    vi.resetModules();
    life = await import('./life');
  });

  it('묶은 대상에 건 리스너는 끝나면 듣지 않는다 — 옵션을 어떻게 주었든(없음 · 참 · 객체)', () => {
    const on = new EventTarget();
    life.tieListeners(on);
    const heard: string[] = [];
    on.addEventListener('ping', () => heard.push('없음'));
    on.addEventListener('ping', () => heard.push('참'), true);
    on.addEventListener('ping', () => heard.push('객체'), { passive: true });
    on.dispatchEvent(new Event('ping'));
    expect(heard).toEqual(['없음', '참', '객체']);
    life.endLanding();
    on.dispatchEvent(new Event('ping'));
    expect(heard).toHaveLength(3);
  });

  it('건 리스너를 제 손으로 거둘 수도 있고, 한 번만 듣기(once)와 따로 준 signal도 그대로 듣는다', () => {
    const on = new EventTarget();
    life.tieListeners(on);
    const fn = vi.fn();
    on.addEventListener('ping', fn, true);
    on.removeEventListener('ping', fn, { capture: true });
    const once = vi.fn();
    on.addEventListener('ping', once, { once: true });
    const own = new AbortController();
    const mine = vi.fn();
    on.addEventListener('ping', mine, { signal: own.signal });
    on.dispatchEvent(new Event('ping'));
    own.abort();
    on.dispatchEvent(new Event('ping'));
    expect([fn, once, mine].map((f) => f.mock.calls.length)).toEqual([0, 1, 1]);
  });

  it('끝난 뒤에 거는 것(게임)은 랜딩과 상관없다', () => {
    const on = new EventTarget();
    life.tieListeners(on);
    life.endLanding();
    expect(Object.hasOwn(on, 'addEventListener')).toBe(false);
    const game = vi.fn();
    on.addEventListener('ping', game);
    on.dispatchEvent(new Event('ping'));
    expect(game).toHaveBeenCalledTimes(1);
  });

  it('정리 함수는 건 차례대로 한 번씩 돈다', () => {
    const ran: number[] = [];
    life.onEnd(() => ran.push(1));
    life.onEnd(() => ran.push(2));
    life.endLanding();
    life.endLanding();
    expect(ran).toEqual([1, 2]);
  });
});
