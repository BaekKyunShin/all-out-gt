import { compressColor, compressCutout, compressLight, compressSlopes } from '../../../core/blockCompress';
import { reliefOf } from './relief';

/** 산 그림 한 묶음(층 count개를 세로로 이은 webp)을 받아 GPU 꼴로 바꾸는 일. 워커에서 돈다(못 쓰면 같은 함수를 그대로 부른다). */
export interface AtlasJob {
  /** color·light: 산과 땅 · rock: 절벽 색과 거기서 어림한 요철(색 층들 다음에 요철 층들) · cutout: 오려 낸 나무 색(알파) · plain: 화소 그대로(나무 노멀). */
  kind: 'color' | 'light' | 'rock' | 'cutout' | 'plain';
  /** 받을 주소, 또는 이미 받은 파일(한 장을 여러 일이 나눠 풀 때 — 저마다 받으면 브라우저에 따라 여러 번 내려받는다). */
  url: string | Blob;
  side: number;
  count: number;
  /** 거짓이면 압축하지 않고 화소 그대로(블록 압축을 못 읽는 GPU). */
  compress: boolean;
  /** rock: 거짓이면 색만 압축하고 요철은 화소 그대로(층이 있는 두 채널 그림을 압축해 받지 않는 브라우저 — core/pairArrays.ts). */
  pairs?: boolean;
  /** 빛: 이 묶음의 하늘 보임(side/2 크기 층들). */
  sky?: Uint8Array;
  /** color·rock: 그림에서 이 띠(줄)만 푼다 — 큰 그림 한 장을 여러 워커가 나눠 풀고, 부르는 쪽이 띠를 차례로 이어 붙인다(joinStrips). reach = 요철이 위아래로 더 읽을 줄(정사각 한 장일 때만). */
  strip?: { from: number; rows: number; reach?: number };
}

export async function download(url: string, signal?: AbortSignal): Promise<Blob> {
  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error(`${url}: ${res.status}`);
  return res.blob();
}

/** 그림을 화소로(RGBA). 색 바꿈 없이 저장된 값 그대로. rows = 이 줄들만(너비 w칸). */
export async function pixels(from: string | Blob, signal?: AbortSignal, rows?: { w: number; from: number; to: number }): Promise<{ data: Uint8ClampedArray; width: number; height: number }> {
  const blob = typeof from === 'string' ? await download(from, signal) : from;
  const as: ImageBitmapOptions = { colorSpaceConversion: 'none', premultiplyAlpha: 'none' };
  const bmp = await (rows ? createImageBitmap(blob, 0, rows.from, rows.w, rows.to - rows.from, as) : createImageBitmap(blob, as));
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

/** 면의 기울기 둘 → BC5, 또는 화소 그대로. */
function bump(x: Uint8Array, y: Uint8Array, w: number, h: number, compress: boolean): Uint8Array[] {
  if (compress) return compressSlopes(x, y, w, h);
  const rg = new Uint8Array(x.length * 2);
  for (let k = 0; k < x.length; k++) {
    rg[k * 2] = x[k]!;
    rg[k * 2 + 1] = y[k]!;
  }
  return [rg];
}

/** 띠 하나: 색은 띠만, 요철은 이웃 줄까지 읽고 어림한 뒤 띠만 남긴다. */
async function runStrip({ kind, url, side, compress }: AtlasJob, { from, rows, reach = 0 }: NonNullable<AtlasJob['strip']>, signal?: AbortSignal): Promise<Uint8Array[][]> {
  // 층을 세로로 이은 그림에서 한 층을 떼는 데도 쓴다(reach 0) → 이웃까지 읽을 때만 그림 끝에서 자른다.
  const [lo, hi] = reach ? [Math.max(0, from - reach), Math.min(side, from + rows + reach)] : [from, from + rows];
  const { data } = await pixels(url, signal, { w: side, from: lo, to: hi });
  const px = data.subarray((from - lo) * side * 4, (from - lo + rows) * side * 4);
  const color = compress ? compressColor(px, side, rows) : [new Uint8Array(px)];
  if (kind === 'color') return [color];
  const { x, y } = reliefOf(data, side, hi - lo);
  const cut = (a: Uint8Array): Uint8Array => a.subarray((from - lo) * side, (from - lo + rows) * side);
  return [color, bump(cut(x), cut(y), side, rows, compress)];
}

export async function runAtlasJob(job: AtlasJob, signal?: AbortSignal): Promise<Uint8Array[][]> {
  if (job.strip) return runStrip(job, job.strip, signal);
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
      bumps.push(bump(x, y, job.side, job.side, job.compress && job.pairs !== false));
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

/** 띠마다의 답 → 통째로 푼 것과 같은 꼴(밉은 띠의 짧은 변이 4칸이 될 때까지). */
export const joinStrips = (parts: readonly Uint8Array[][][]): Uint8Array[][] => parts[0]!.map((mips, k) => mips.map((_, m) => joined(parts.map((p) => p[k]![m]!))));

/** 바이트를 차례로 이어 붙인다. */
export function joined(list: readonly Uint8Array[]): Uint8Array {
  const out = new Uint8Array(list.reduce((a, d) => a + d.length, 0));
  let at = 0;
  for (const d of list) {
    out.set(d, at);
    at += d.length;
  }
  return out;
}
