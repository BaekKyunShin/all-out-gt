import { compressColor, compressCutout, compressLight, compressSlopes } from '../../../core/blockCompress';
import { reliefOf } from './relief';

/** 산 그림 한 묶음(층 count개를 세로로 이은 webp)을 받아 GPU 꼴로 바꾸는 일. 워커에서 돈다(못 쓰면 같은 함수를 그대로 부른다). */
export interface AtlasJob {
  id: number;
  /** color·light: 산과 땅 · rock: 절벽 색과 거기서 어림한 요철(색 층들 다음에 요철 층들) · cutout: 오려 낸 나무 색(알파) · plain: 화소 그대로(나무 노멀). */
  kind: 'color' | 'light' | 'rock' | 'cutout' | 'plain';
  url: string;
  side: number;
  count: number;
  /** 거짓이면 압축하지 않고 화소 그대로(블록 압축을 못 읽는 GPU). */
  compress: boolean;
  /** 빛: 이 묶음의 하늘 보임(side/2 크기 층들). */
  sky?: Uint8Array;
}

export interface AtlasResult {
  id: number;
  /** 층마다 밉 단계별 자료(압축 안 하면 원본 한 장: 색 RGBA, 빛 RG). */
  layers?: Uint8Array[][];
  error?: string;
}

/** 그림을 화소로(RGBA). 색 바꿈 없이 저장된 값 그대로. */
export async function pixels(url: string, signal?: AbortSignal): Promise<{ data: Uint8ClampedArray; width: number; height: number }> {
  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error(`${url}: ${res.status}`);
  const bmp = await createImageBitmap(await res.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  const { width, height } = bmp;
  const canvas = typeof OffscreenCanvas === 'function' ? new OffscreenCanvas(width, height) : Object.assign(document.createElement('canvas'), { width, height });
  const g = canvas.getContext('2d', { willReadFrequently: true }) as OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D;
  g.drawImage(bmp, 0, 0);
  bmp.close();
  return { data: g.getImageData(0, 0, width, height).data, width, height };
}

/** RGBA에서 한 채널만. */
export function channel(px: Uint8ClampedArray, from: number, count: number, c = 0): Uint8Array {
  const out = new Uint8Array(count);
  for (let k = 0; k < count; k++) out[k] = px[(from + k) * 4 + c]!;
  return out;
}

export async function runAtlasJob(job: AtlasJob, signal?: AbortSignal): Promise<Uint8Array[][]> {
  const { data, width, height } = await pixels(job.url, signal);
  if (job.kind === 'plain') return [[new Uint8Array(data)]];
  if (job.kind === 'cutout') return [job.compress ? compressCutout(data, width, height) : [new Uint8Array(data)]];
  const n = job.side * job.side;
  const out: Uint8Array[][] = [];
  const bumps: Uint8Array[][] = [];
  for (let l = 0; l < job.count; l++) {
    if (job.kind === 'rock') {
      const px = data.subarray(l * n * 4, (l + 1) * n * 4);
      out.push(job.compress ? compressColor(px, job.side) : [new Uint8Array(px)]);
      const { x, y } = reliefOf(px, job.side);
      if (job.compress) bumps.push(compressSlopes(x, y, job.side));
      else {
        const rg = new Uint8Array(n * 2);
        for (let k = 0; k < n; k++) {
          rg[k * 2] = x[k]!;
          rg[k * 2 + 1] = y[k]!;
        }
        bumps.push([rg]);
      }
      continue;
    }
    if (job.kind === 'color') {
      const px = data.subarray(l * n * 4, (l + 1) * n * 4);
      out.push(job.compress ? compressColor(px, job.side) : [new Uint8Array(px)]);
      continue;
    }
    const sun = channel(data, l * n, n);
    const sky = job.sky!.subarray((l * n) / 4, ((l + 1) * n) / 4);
    if (job.compress) out.push(compressLight(sun, sky, job.side));
    else {
      const rg = new Uint8Array(n * 2);
      const half = job.side / 2;
      for (let k = 0; k < n; k++) {
        rg[k * 2] = sun[k]!;
        rg[k * 2 + 1] = sky[(Math.floor(k / job.side) >> 1) * half + ((k % job.side) >> 1)]!;
      }
      out.push([rg]);
    }
  }
  return [...out, ...bumps];
}
