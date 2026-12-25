import { unpackHeights, type Heights, type HeightsMeta } from '../land/heightCodec';
import { WorkPool } from '../land/workPool';
import { landParts, type LandParts, type LandPlace } from './landFile';

/** 구운 겉면과 높이를 푸는 일. 한 번에 0.1~0.3초가 걸려 워커에서 한다. */
export interface UnpackJob {
  file: Uint8Array;
  land?: { place: LandPlace; cell: number; side: number };
  heights?: HeightsMeta;
}
export interface Unpacked {
  land?: LandParts;
  heights?: Heights;
}

export async function runUnpack({ file, land, heights }: UnpackJob): Promise<Unpacked> {
  return { ...(land && { land: landParts(file, land.place, land.cell, land.side) }), ...(heights && { heights: unpackHeights(file, heights) }) };
}

/** 답에 든, 베끼지 않고 넘길 배열. */
export function buffersOf({ land, heights }: Unpacked): ArrayBufferLike[] {
  const arrays = [land && Object.values(land.wall), land && Object.values(land.soil), heights && Object.values(heights)].flatMap((v) => v ?? []);
  return arrays.filter((v) => ArrayBuffer.isView(v)).map((v) => v.buffer);
}

export class UnpackPool extends WorkPool<UnpackJob, Unpacked> {
  constructor(size: number, signal?: AbortSignal) {
    super({ size, signal, run: runUnpack, make: () => new Worker(new URL('./unpack.worker.ts', import.meta.url), { type: 'module' }) });
  }

  async land(file: Uint8Array<ArrayBuffer>, place: LandPlace, cell: number, side: number): Promise<LandParts> {
    return (await this.run({ file, land: { place, cell, side } }, [file.buffer])).land!;
  }

  async heights(file: Uint8Array<ArrayBuffer>, meta: HeightsMeta): Promise<Heights> {
    return (await this.run({ file, heights: meta }, [file.buffer])).heights!;
  }
}
