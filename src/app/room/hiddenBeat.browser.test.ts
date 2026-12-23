import { afterEach, expect, it, vi } from 'vitest';
import { HiddenBeat } from './hiddenBeat';

/** 진짜 Worker가 울리나. 가린 탭에서는 페이지의 타이머가 1초에 한 번으로 묶여 이것이 판을 잇는데, 보이는 탭에서는 둘이 겹쳐 울려 빠져도 티가 나지 않는다. */

afterEach(() => void vi.unstubAllGlobals());

const wait = (ms: number): Promise<void> => new Promise((ok) => setTimeout(ok, ms));

it('페이지의 타이머가 멎어도 Worker가 이어 울리고, 멈추면 그친다', async () => {
  vi.stubGlobal('setInterval', () => 0);
  const beat = vi.fn(), hidden = new HiddenBeat(beat);
  hidden.run(true);
  await vi.waitFor(() => expect(beat.mock.calls.length).toBeGreaterThan(4), { timeout: 10_000 });
  const ended = vi.spyOn(Worker.prototype, 'terminate');
  hidden.run(false);
  expect(ended).toHaveBeenCalledTimes(1);
  beat.mockClear();
  await wait(400);
  expect(beat).not.toHaveBeenCalled();
  ended.mockRestore();
});
