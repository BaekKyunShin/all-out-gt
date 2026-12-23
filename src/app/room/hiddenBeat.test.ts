import { afterEach, describe, expect, it, vi } from 'vitest';
import { HIDDEN_BEAT_MS, HiddenBeat } from './hiddenBeat';

/** 타이머 흉내: 만든 것마다 울리고, 멈췄는지 본다. */
function timers() {
  const made: { ring(): void; stopped: boolean; ms: number }[] = [];
  const start = (ring: () => void, ms: number): (() => void) => {
    const timer = { ring, ms, stopped: false };
    made.push(timer);
    return () => void (timer.stopped = true);
  };
  return { made, start };
}

describe('HiddenBeat — 창을 가린 동안 판을 잇는 박자', () => {
  it('가린 동안만 울린다. 이미 도는 중이면 타이머를 또 만들지 않는다', () => {
    const { made, start } = timers(), beat = vi.fn();
    const hidden = new HiddenBeat(beat, start);
    hidden.run(false);
    expect(made).toHaveLength(0);
    hidden.run(true);
    hidden.run(true);
    expect(made.map((t) => t.ms)).toEqual([HIDDEN_BEAT_MS]);
    made[0]!.ring();
    made[0]!.ring();
    expect(beat).toHaveBeenCalledTimes(2);
    hidden.run(false);
    expect(made[0]!.stopped).toBe(true);
    hidden.run(true);
    expect(made).toHaveLength(2);
  });

  it('멈춘 뒤에 닿은 박자는 버린다: 타이머가 보낸 것이 아직 줄에 서 있을 수 있다', () => {
    const { made, start } = timers(), beat = vi.fn();
    const hidden = new HiddenBeat(beat, start);
    hidden.run(true);
    hidden.run(false);
    made[0]!.ring();
    hidden.run(true);
    made[0]!.ring();
    expect(beat).not.toHaveBeenCalled();
  });

  describe('일꾼 스레드가 막힌 PC', () => {
    afterEach(() => {
      vi.useRealTimers();
      vi.unstubAllGlobals();
    });

    it.each([
      ['만들 때 던진다', class { constructor() { throw new Error('막힘'); } }],
      ['아무 답도 없다', class { terminate(): void {} }],
    ])('%s: 페이지의 타이머로 잇고, 멈추면 함께 멈춘다', (_how, fake) => {
      vi.useFakeTimers();
      vi.stubGlobal('Worker', fake);
      const beat = vi.fn(), hidden = new HiddenBeat(beat);
      hidden.run(true);
      vi.advanceTimersByTime(1000);
      expect(beat).toHaveBeenCalled();
      hidden.run(false);
      beat.mockClear();
      vi.advanceTimersByTime(1000);
      expect(beat).not.toHaveBeenCalled();
    });
  });
});
