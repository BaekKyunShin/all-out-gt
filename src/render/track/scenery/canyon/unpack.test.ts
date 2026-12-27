import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CANYON_META, LAND_CELL } from './meta';
import { runUnpack, type Planting } from './unpack';

const file = (name: string, share = 1): Uint8Array => {
  const b = readFileSync(`public/assets/canyon/${name}.bin`);
  return new Uint8Array(b.subarray(0, Math.floor(b.length * share)));
};
const [cx, cz] = [CANYON_META.land.lite.origin[0]! + 600, CANYON_META.land.lite.origin[2]! + 600];
const unpack = (brush: Partial<Planting>) =>
  runUnpack({ file: file('near_lite'), land: { place: CANYON_META.land.lite, cell: LAND_CELL.lite, side: CANYON_META.wall.side, brush: { box: CANYON_META.spots, road: Float32Array.from([cx, cz]), density: 0.3, ...brush } } });

afterEach(() => vi.restoreAllMocks());

describe('땅과 거기 심을 것 풀기', () => {
  it('자리 파일이 받다가 잘렸으면 그것만 빠진다: 땅과 절벽까지 못 서게 하지 않는다', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const whole = (await unpack({ plants: file('plants'), rocks: file('rocks') })).land!;
    expect(whole.brush!.length).toBeGreaterThan(0);
    expect(whole.rocks).toBeDefined();
    const noPlants = (await unpack({ plants: file('plants', 0.9), rocks: file('rocks') })).land!;
    expect(noPlants.soil.index).toHaveLength(whole.soil.index.length);
    expect(noPlants.rocks!.boulders).toHaveLength(whole.rocks!.boulders.length);
    const noRocks = (await unpack({ plants: file('plants'), rocks: file('rocks', 0.9) })).land!;
    expect(noRocks.wall.index).toHaveLength(whole.wall.index.length);
    expect(noRocks.brush!.length).toBeGreaterThan(0);
    expect(noRocks.rocks).toBeUndefined();
    expect(warn).toHaveBeenCalledTimes(2);
  }, 20_000);
});
