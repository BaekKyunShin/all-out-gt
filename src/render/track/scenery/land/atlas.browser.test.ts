import { describe, expect, it } from 'vitest';
import { runAtlasJob } from './atlas';
import { RELIEF } from './relief';

const N = 128;
/** 바위 결 그림(무손실 PNG로 담아 풀린 값이 그대로다). */
async function picture(): Promise<string> {
  const c = new OffscreenCanvas(N, N);
  const g = c.getContext('2d')!;
  const img = g.createImageData(N, N);
  for (let k = 0; k < N * N; k++) {
    const v = 120 + 60 * Math.sin((k % N) * 0.31) * Math.cos(Math.floor(k / N) * 0.17) + ((k * 37) % 41);
    img.data.set([v, v * 0.7, v * 0.5, 255], k * 4);
  }
  g.putImageData(img, 0, 0);
  return URL.createObjectURL(await c.convertToBlob({ type: 'image/png' }));
}

describe('그림을 띠로 나눠 풀기(큰 그림 한 장을 여러 워커가)', () => {
  it('띠를 이어 붙이면 통째로 푼 것과 같다: 색은 그대로, 요철은 한 눈금 안', async () => {
    const url = await picture();
    const [color, tilt] = await runAtlasJob({ kind: 'rock', url, side: N, count: 1, compress: true });
    const rows = N / 4;
    const parts = await Promise.all([0, 1, 2, 3].map((k) => runAtlasJob({ kind: 'rock', url, side: N, count: 1, compress: true, strip: { from: k * rows, rows, reach: RELIEF.reach } })));
    // 띠의 짧은 변이 4칸이 될 때까지만 줄인다: 32칸 띠는 네 단계.
    expect(parts[0]![0]).toHaveLength(4);
    const join = (which: 0 | 1, m: number): Uint8Array => Uint8Array.from(parts.flatMap((p) => [...p[which]![m]!]));
    for (let m = 0; m < 4; m++) expect(join(0, m), `색 ${m}`).toEqual(color![m]);
    // 요철 블록의 두 끝(위 · 아래)만 견준다: 번호는 끝이 한 눈금만 달라도 바뀐다.
    const [whole, cut] = [tilt![0]!, join(1, 0)];
    for (let b = 0; b < whole.length; b += 8) for (const e of [0, 1]) expect(Math.abs(whole[b + e]! - cut[b + e]!)).toBeLessThanOrEqual(1);
  });

  it('층이 있는 두 채널 그림을 압축해 받지 않는 브라우저에는 색만 압축하고 요철은 화소 그대로', async () => {
    const job = { kind: 'rock', url: await picture(), side: N, count: 1, compress: true } as const;
    const [color, tilt] = await runAtlasJob({ ...job, pairs: false });
    expect(color).toEqual((await runAtlasJob(job))[0]);
    expect(tilt!.map((m) => m.length)).toEqual([N * N * 2]);
  });

  it('압축을 못 읽는 GPU에서는 화소 그대로 띠만큼', async () => {
    const [color, tilt] = await runAtlasJob({ kind: 'rock', url: await picture(), side: N, count: 1, compress: false, strip: { from: 32, rows: 32, reach: RELIEF.reach } });
    expect(color![0]).toHaveLength(N * 32 * 4);
    expect(tilt![0]).toHaveLength(N * 32 * 2);
  });
});
