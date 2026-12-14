import { describe, expect, it } from 'vitest';
import { trackById } from '../data/tracks';
import { bareFixtureEntry } from '../save/ghostTestKit';
import { buildTrack } from '../sim/track/track';
import { GhostRebuild } from './ghostRebuild';

describe('GhostRebuild — 크로미움에서 나눠 되살리기', () => {
  it('예산 4ms로 돌리면 한 번의 advance가 8ms를 넘지 않는다(첫 회 JIT 포함)', () => {
    const entry = bareFixtureEntry();
    const track = buildTrack(trackById(entry.trackId)!.layout);
    const built = performance.now();
    const rebuild = new GhostRebuild(entry, track);
    const buildMs = performance.now() - built;

    const calls: number[] = [];
    const start = performance.now();
    for (let done = false; !done; ) {
      const t = performance.now();
      done = rebuild.advance(4);
      calls.push(performance.now() - t);
    }
    const totalMs = performance.now() - start;
    const longest = Math.max(...calls);
    console.log(
      `되살리기(크로미움, 해안 ${entry.carId}): 만들기 ${buildMs.toFixed(1)}ms · advance ${calls.length}번 합 ${totalMs.toFixed(1)}ms` +
        ` · 가장 긴 한 번 ${longest.toFixed(2)}ms · 앞 다섯 번 ${calls.slice(0, 5).map((c) => c.toFixed(2)).join('/')}ms`,
    );
    expect(rebuild.result()).not.toBe('mismatch');
    expect(longest).toBeLessThanOrEqual(8);
  });
});
