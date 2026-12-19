import { describe, expect, it } from 'vitest';
import { trackById } from '../data/tracks';
import { bareFixtureEntry } from '../save/ghostTestKit';
import { buildTrack } from '../sim/track/track';
import { GhostRebuild } from './ghostRebuild';

const BUDGET_MS = 4;
/** 잰 값(조각 64틱): 가장 긴 한 번 4.0~4.2ms(시계가 0.1ms 단위) — 다른 일에 밀리는 몫까지 1ms. */
const MARGIN_MS = 1;

describe('GhostRebuild — 크로미움에서 나눠 되살리기', () => {
  it('예산 4ms로 돌리면 판 짓기 뒤 한 번의 advance가 5ms를 넘지 않는다(첫 회 JIT 포함)', () => {
    const entry = bareFixtureEntry();
    const track = buildTrack(trackById(entry.trackId)!.layout);
    const rebuild = new GhostRebuild(entry, track);
    const built = performance.now();
    expect(rebuild.advance(BUDGET_MS)).toBe(false);
    const setupMs = performance.now() - built;

    const calls: number[] = [];
    const start = performance.now();
    for (let done = false; !done; ) {
      const t = performance.now();
      done = rebuild.advance(BUDGET_MS);
      calls.push(performance.now() - t);
    }
    const totalMs = performance.now() - start;
    const longest = Math.max(...calls);
    console.log(
      `되살리기(크로미움, 해안 ${entry.carId}): 판 짓기 ${setupMs.toFixed(1)}ms · 그 뒤 advance ${calls.length}번 합 ${totalMs.toFixed(1)}ms` +
        ` · 가장 긴 한 번 ${longest.toFixed(2)}ms · 차례로 ${calls.map((c) => c.toFixed(2)).join('/')}ms(마지막 = 마무리)`,
    );
    expect(rebuild.result()).not.toBe('mismatch');
    expect(longest).toBeLessThanOrEqual(BUDGET_MS + MARGIN_MS);
  });
});
