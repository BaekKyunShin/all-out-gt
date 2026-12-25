import { describe, expect, it } from 'vitest';
import { Foothold } from './foothold';
import type { LandPlace } from './landFile';

const place: LandPlace = { origin: [-100, -10, -100], scale: [1 / 32, 1 / 64, 1 / 32] };
/** 비탈 y = 0.25x + 0.1z + 5를 10m 격자로. 가운데 한 칸은 뚫려 있고, 위에 선반(y = 30)이 하나 얹혀 있다. */
function soil() {
  const pos: number[] = [];
  const normal: number[] = [];
  const sky: number[] = [];
  const index: number[] = [];
  const add = (x: number, y: number, z: number, open: number): number => {
    pos.push(Math.round((x + 100) * 32), Math.round((y + 10) * 64), Math.round((z + 100) * 32), 0);
    const l = Math.hypot(0.25, 1, 0.1);
    normal.push(Math.round((-0.25 / l) * 32704), Math.round((1 / l) * 32704), Math.round((-0.1 / l) * 32704), 0);
    sky.push(open, 0, 0, 0);
    return pos.length / 4 - 1;
  };
  const id: number[][] = [];
  for (let j = 0; j <= 8; j++) id.push(Array.from({ length: 9 }, (_, i) => add(-40 + i * 10, 0.25 * (-40 + i * 10) + 0.1 * (-40 + j * 10) + 5, -40 + j * 10, i * 30)));
  for (let j = 0; j < 8; j++) for (let i = 0; i < 8; i++) {
    if (i === 4 && j === 4) continue;
    index.push(id[j]![i]!, id[j + 1]![i]!, id[j]![i + 1]!, id[j]![i + 1]!, id[j + 1]![i]!, id[j + 1]![i + 1]!);
  }
  const s = [add(-35, 30, -35, 200), add(-35, 30, -25, 200), add(-25, 30, -35, 200)];
  index.push(...s);
  return { position: Uint16Array.from(pos), normal: Int16Array.from(normal), sky: Uint8Array.from(sky), index: Uint32Array.from(index), tiles: [] };
}
const foot = new Foothold(soil(), place);

describe('Foothold(땅 메시에서 발 디딜 곳 읽기)', () => {
  it('어느 자리에서나 그 삼각형의 높이 · 기울기 · 하늘을 준다', () => {
    for (const [x, z] of [[3.3, -21.7], [-39, 39], [22.5, 11], [-12, 12]] as const) {
      const f = foot.at(x, z)!;
      expect(f.y).toBeCloseTo(0.25 * x + 0.1 * z + 5, 1);
      expect(f.ny).toBeCloseTo(1 / Math.hypot(0.25, 1, 0.1), 2);
      expect(f.nx).toBeCloseTo(-0.25 / Math.hypot(0.25, 1, 0.1), 2);
      expect(f.open).toBeCloseTo((((x + 40) / 10) * 30) / 255, 2);
    }
  });

  it('겹친 곳은 위쪽 면을 고르고, 뚫린 곳과 바깥은 없다', () => {
    expect(foot.at(-33, -33)!.y).toBeCloseTo(30, 1);
    expect(foot.at(5, 5)).toBeUndefined();
    expect(foot.at(80, 0)).toBeUndefined();
  });
});
