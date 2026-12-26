import { unpackHeights, type Heights, type HeightsMeta } from '../land/heightCodec';
import { WorkPool } from '../land/workPool';
import { brushTiles, WIDE_CELL, type BrushTile } from './brushParts';
import { Foothold } from './foothold';
import { landParts, type LandParts, type LandPlace } from './landFile';
import { unpackRocks } from './rockFile';
import { rockParts, type RockParts } from './rockParts';
import { unpackSpots, type SpotBox } from './spotFile';

/** 땅에 심을 것: 덤불과 바위의 자리 파일(못 받은 것은 비운다)과 그 네모 · 길 가운데 점들(x·z) · 촘촘함(0~1). */
export interface Planting {
  plants?: Uint8Array;
  rocks?: Uint8Array;
  box: SpotBox;
  road: Float32Array;
  density: number;
  /** 코스 둘레 밖: 묶음을 크게 나눈다. */
  wide?: boolean;
}

/** 구운 겉면과 높이를 푸는 일. 한 번에 0.1~0.3초가 걸려 워커에서 한다. */
export interface UnpackJob {
  file: Uint8Array;
  land?: { place: LandPlace; cell: number; side: number; brush?: Planting };
  heights?: HeightsMeta;
}
export interface Unpacked {
  /** brush = 덤불과 작은 바위, rocks = 메시로 세울 바위. */
  land?: LandParts & { brush?: BrushTile[]; rocks?: Pick<RockParts, 'boulders' | 'shapes'> };
  heights?: Heights;
}

export async function runUnpack({ file, land, heights }: UnpackJob): Promise<Unpacked> {
  const out: Unpacked = {};
  if (land) {
    out.land = landParts(file, land.place, land.cell, land.side);
    if (land.brush) {
      const { brush } = land;
      const foot = new Foothold(out.land.soil, land.place);
      const ground = foot.at.bind(foot);
      const rocks = brush.rocks && rockParts(unpackRocks(brush.rocks, brush.box), ground, brush.road, brush.density);
      out.land.brush = brushTiles([...(brush.plants ? unpackSpots(brush.plants, brush.box) : []), ...(rocks?.pebbles ?? [])], ground, brush.road, brush.density, brush.wide ? WIDE_CELL : undefined);
      if (rocks) out.land.rocks = { boulders: rocks.boulders, shapes: rocks.shapes };
    }
  }
  if (heights) out.heights = unpackHeights(file, heights);
  return out;
}

/** 답에 든, 베끼지 않고 넘길 배열. */
export function buffersOf({ land, heights }: Unpacked): ArrayBufferLike[] {
  const arrays = [land && Object.values(land.wall), land && Object.values(land.soil), land?.brush?.flatMap((t) => Object.values(t)), land?.rocks?.shapes.flatMap((s) => Object.values(s)), heights && Object.values(heights)].flatMap((v) => v ?? []);
  return arrays.filter((v) => ArrayBuffer.isView(v)).map((v) => v.buffer);
}

export class UnpackPool extends WorkPool<UnpackJob, Unpacked> {
  constructor(size: number, signal?: AbortSignal) {
    super({ size, signal, run: runUnpack, make: () => new Worker(new URL('./unpack.worker.ts', import.meta.url), { type: 'module' }) });
  }

  /** first = 기다리는 줄의 맨 앞에(가장 오래 걸리는 것). */
  async land(file: Uint8Array<ArrayBuffer>, place: LandPlace, cell: number, side: number, brush?: Planting, first = false): Promise<NonNullable<Unpacked['land']>> {
    return (await this.run({ file, land: { place, cell, side, brush } }, [file.buffer], first)).land!;
  }

  async heights(file: Uint8Array<ArrayBuffer>, meta: HeightsMeta): Promise<Heights> {
    return (await this.run({ file, heights: meta }, [file.buffer])).heights!;
  }
}
