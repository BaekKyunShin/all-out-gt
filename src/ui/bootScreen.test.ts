import { describe, expect, it } from 'vitest';
import { afterFirstPaint, supportsWebGL2, type PaintClock } from './bootScreen';

/** 시계 흉내: rAF·setTimeout을 부른 순서대로 쌓아 두고, 시험이 하나씩 돌린다. */
function fakeClock(): PaintClock & { frame(): void; elapse(ms: number): void; pending(): number } {
  let now = 0;
  let frames: (() => void)[] = [];
  let timers: { at: number; cb: () => void }[] = [];
  const runDue = (): void => {
    for (;;) {
      timers.sort((a, b) => a.at - b.at);
      const t = timers[0];
      if (!t || t.at > now) return;
      timers.shift();
      t.cb();
    }
  };
  return {
    raf: (cb) => frames.push(cb),
    timeout: (cb, ms) => timers.push({ at: now + ms, cb }),
    frame() {
      const due = frames;
      frames = [];
      for (const cb of due) cb();
      runDue();
    },
    elapse(ms) {
      now += ms;
      runDue();
    },
    pending: () => frames.length + timers.length,
  };
}

describe('afterFirstPaint — 무거운 시작을 첫 그림(로딩 화면) 뒤로 미루기', () => {
  it('곧바로 부르지 않고, 다음 프레임이 그려진 뒤(그 프레임의 rAF 다음 작업)에 한 번 부른다', () => {
    const clock = fakeClock();
    let calls = 0;
    afterFirstPaint(() => calls++, clock, 100);
    expect(calls).toBe(0);
    clock.frame();
    expect(calls).toBe(1);
    // 늦게 오는 대비책(타이머)은 다시 부르지 않는다.
    clock.elapse(1000);
    clock.frame();
    expect(calls).toBe(1);
  });

  it('rAF가 돌지 않으면(숨은 탭·캡처 스크립트가 rAF를 쥔 페이지) 대비 시간 뒤에 한 번 부른다', () => {
    const clock = fakeClock();
    let calls = 0;
    afterFirstPaint(() => calls++, clock, 100);
    clock.elapse(99);
    expect(calls).toBe(0);
    clock.elapse(1);
    expect(calls).toBe(1);
    // 뒤늦게 rAF가 돌아도 다시 부르지 않는다.
    clock.frame();
    expect(calls).toBe(1);
  });
});

describe('supportsWebGL2 — 시작하지 못한 까닭이 브라우저(3D를 못 그림)인지', () => {
  /** 캔버스 하나를 만들어 주는 문서 흉내: getContext('webgl2')가 돌려줄 것을 정한다. */
  function fakeDoc(webgl2: () => unknown): { doc: Pick<Document, 'createElement'>; lost: number } {
    const out = { lost: 0, doc: undefined as unknown as Pick<Document, 'createElement'> };
    out.doc = {
      createElement: (() => ({
        getContext: (kind: string) => (kind === 'webgl2' ? webgl2() : null),
      })) as unknown as Document['createElement'],
    };
    return out;
  }

  it('webgl2 문맥을 만들 수 있으면 참 — 시험한 문맥은 바로 놓아 준다', () => {
    const f = fakeDoc(() => ({ getExtension: (n: string) => (n === 'WEBGL_lose_context' ? { loseContext: () => f.lost++ } : null) }));
    expect(supportsWebGL2(f.doc)).toBe(true);
    expect(f.lost).toBe(1);
  });

  it('못 만들거나(null) 만들다 던지면 거짓', () => {
    expect(supportsWebGL2(fakeDoc(() => null).doc)).toBe(false);
    expect(
      supportsWebGL2(
        fakeDoc(() => {
          throw new Error('막힘');
        }).doc,
      ),
    ).toBe(false);
  });
});
