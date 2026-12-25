import { unpackHeights, type Heights, type HeightsMeta } from '../land/heightCodec';
import { WorkPool } from '../land/workPool';
import { brushTiles, type BrushTile } from './brushParts';
import { Foothold } from './foothold';
import { landParts, type LandParts, type LandPlace } from './landFile';
import { unpackSpots, type SpotBox } from './spotFile';

/** 땅에 심을 것: 자리 파일과 그 네모 · 길 가운데 점들(x·z) · 촘촘함(0~1). */
export interface Planting {
  file: Uint8Array;
  box: SpotBox;
  road: Float32Array;
  density: number;
}

/** 구운 겉면과 높이를 푸는 일. 한 번에 0.1~0.3초가 걸려 워커에서 한다. */
export interface UnpackJob {
  file: Uint8Array;
  land?: { place: LandPlace; cell: number; side: number; brush?: Planting };
  heights?: HeightsMeta;
}
export interface Unpacked {
  land?: LandParts & { brush?: BrushTile[] };
  heights?: Heights;
}

export async function runUnpack({ file, land, heights }: UnpackJob): Promise<Unpacked> {
  const out: Unpacked = {};
  if (land) {
    out.land = landParts(file, land.place, land.cell, land.side);
    if (land.brush) {
      const { brush } = land;
      const foot = new Foothold(out.land.soil, land.place);
      out.land.brush = brushTiles(unpackSpots(brush.file, brush.box), (x, z) => foot.at(x, z), brush.road, brush.density);
    }
  }
  if (heights) out.heights = unpackHeights(file, heights);
  return out;
}

/** 답에 든, 베끼지 않고 넘길 배열. */
export function buffersOf({ land, heights }: Unpacked): ArrayBufferLike[] {
  const arrays = [land && Object.values(land.wall), land && Object.values(land.soil), land?.brush?.flatMap((t) => Object.values(t)), heights && Object.values(heights)].flatMap((v) => v ?? []);
  return arrays.filter((v) => ArrayBuffer.isView(v)).map((v) => v.buffer);
}

export class UnpackPool extends WorkPool<UnpackJob, Unpacked> {
  constructor(size: number, signal?: AbortSignal) {
    super({ size, signal, run: runUnpack, make: () => new Worker(new URL('./unpack.worker.ts', import.meta.url), { type: 'module' }) });
  }

  async land(file: Uint8Array<ArrayBuffer>, place: LandPlace, cell: number, side: number, brush?: Planting): Promise<NonNullable<Unpacked['land']>> {
    return (await this.run({ file, land: { place, cell, side, brush } }, [file.buffer])).land!;
  }

  async heights(file: Uint8Array<ArrayBuffer>, meta: HeightsMeta): Promise<Heights> {
    return (await this.run({ file, heights: meta }, [file.buffer])).heights!;
  }
}
