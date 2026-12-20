import { describe, expect, it } from 'vitest';
import { afterFirstPaint, type PaintClock } from './bootScreen';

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
