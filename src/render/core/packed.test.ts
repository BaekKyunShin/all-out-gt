import { deflateSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchPacked, inflate, isPacked } from './packed';

/** 되풀이와 잡음이 섞인 자료(압축해도 여러 덩이가 되는 크기). */
const original = Uint8Array.from({ length: 300_000 }, (_, k) => (k % 7 === 0 ? (k * 2654435761) >>> 24 : k & 31));
const packed = new Uint8Array(deflateSync(original));

const CHUNK = 20_000;
function streamOf(bytes: Uint8Array<ArrayBuffer>): ReadableStream<Uint8Array<ArrayBuffer>> {
  let at = 0;
  return new ReadableStream({
    pull(c) {
      if (at >= bytes.length) return c.close();
      c.enqueue(bytes.slice(at, (at += CHUNK)));
    },
  });
}

const reply = (bytes: Uint8Array<ArrayBuffer>, headers: Record<string, string> = { 'Content-Length': String(bytes.length) }): Response => new Response(streamOf(bytes), { headers });

// 다시 묻기 전에 쉬는 시간(src/core/askAgain.ts)을 기다리지 않는다.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  vi.setTimerTickMode('nextTimerAsync');
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('inflate(담은 것 풀기)', () => {
  it('풀면 원래 바이트 그대로다', async () => {
    expect(Buffer.from(await inflate(streamOf(packed))).equals(Buffer.from(original))).toBe(true);
  });

  it('브라우저에 푸는 기능이 없어도(사파리 16.3·파이어폭스 112까지) 같다', async () => {
    vi.stubGlobal('DecompressionStream', undefined);
    expect(Buffer.from(await inflate(streamOf(packed))).equals(Buffer.from(original))).toBe(true);
  });

  it('깨진 자료는 거절한다', async () => {
    await expect(inflate(streamOf(new TextEncoder().encode('<!doctype html><title>404</title>')))).rejects.toThrow();
  });
});

it('담아 둔 파일(.z)은 주소에 지문이 붙어도 알아본다(배포의 주소 — src/core/assetUrl.ts)', () => {
  for (const url of ['/assets/cars/a.glb.z', '/assets/cars/a.glb.z?v=aB3_-9']) expect(isPacked(url), url).toBe(true);
  for (const url of ['/dev-assets/a.glb', '/assets/props/a.glb?v=aB3.z9']) expect(isPacked(url), url).toBe(false);
});

describe('fetchPacked(받아서 풀기)', () => {
  it('받은 몫을 알리며 받아 푼다: 늘기만 하고 1에서 끝난다', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => reply(packed)));
    const seen: number[] = [];
    const bytes = await fetchPacked('/a.z', (done) => seen.push(done));
    expect(Buffer.from(bytes).equals(Buffer.from(original))).toBe(true);
    expect(seen.length).toBeGreaterThan(2);
    expect(seen).toEqual([...seen].sort((a, b) => a - b));
    expect(seen.at(-1)).toBe(1);
  });

  it('서버가 크기를 알려 주지 않으면 몫을 부르지 않는다', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => reply(packed, {})));
    const seen = vi.fn();
    await fetchPacked('/b.z', seen);
    expect(seen).not.toHaveBeenCalled();
  });

  it('알려 준 크기가 실제보다 작아도(중간에서 한 번 더 압축해 보낸 응답) 몫은 1을 넘지 않는다', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => reply(packed, { 'Content-Length': String(Math.floor(packed.length / 3)) })));
    const seen: number[] = [];
    expect((await fetchPacked('/small.z', (done) => seen.push(done))).byteLength).toBe(original.length);
    expect(Math.max(...seen)).toBe(1);
  });

  it('받다가 끊기거나 뒤가 잘린 자료는 거절한다', async () => {
    let sent = 0;
    const broken = new ReadableStream<Uint8Array<ArrayBuffer>>({
      pull(c) {
        if (sent++ < 2) c.enqueue(packed.slice(0, CHUNK));
        else c.error(new TypeError('network error'));
      },
    });
    vi.stubGlobal('fetch', vi.fn(async () => new Response(broken)));
    await expect(fetchPacked('/cut.z')).rejects.toThrow();
    vi.stubGlobal('fetch', vi.fn(async () => reply(packed.slice(0, packed.length - 4000))));
    await expect(fetchPacked('/short.z')).rejects.toThrow();
  });

  it('같은 파일을 한꺼번에 물으면 한 번만 받고, 둘 다 몫을 듣는다. 다 받은 뒤에는 다시 받는다', async () => {
    const ask = vi.fn(async () => reply(packed));
    vi.stubGlobal('fetch', ask);
    const [first, second] = [vi.fn(), vi.fn()];
    const both = await Promise.all([fetchPacked('/c.z', first), fetchPacked('/c.z', second)]);
    expect(ask).toHaveBeenCalledTimes(1);
    expect(both[0].byteLength).toBe(original.length);
    expect(both[1].byteLength).toBe(original.length);
    expect(first).toHaveBeenLastCalledWith(1);
    expect(second).toHaveBeenLastCalledWith(1);
    await fetchPacked('/c.z');
    expect(ask).toHaveBeenCalledTimes(2);
  });

  it('받다가 끊기면 한 번 더 받는다 — 내 차가 임시 차로 남지 않는다. 알린 몫은 뒤로 가지 않는다', async () => {
    let sent = 0;
    const cut = new ReadableStream<Uint8Array<ArrayBuffer>>({
      pull(c) {
        if (sent++ < 3) c.enqueue(packed.slice(0, CHUNK));
        else c.error(new TypeError('network error'));
      },
    });
    const ask = vi.fn<() => Promise<Response>>().mockResolvedValueOnce(new Response(cut, { headers: { 'Content-Length': String(packed.length) } })).mockResolvedValueOnce(reply(packed));
    vi.stubGlobal('fetch', ask);
    const seen: number[] = [];
    expect(Buffer.from(await fetchPacked('/again.z', (done) => seen.push(done))).equals(Buffer.from(original))).toBe(true);
    expect(ask).toHaveBeenCalledTimes(2);
    expect(seen).toEqual([...seen].sort((a, b) => a - b));
    expect(seen.at(-1)).toBe(1);
  });

  it('두 번 다 받지 못하면(없는 파일 · 오래 끊김) 거절하고, 다음에 물으면 다시 받는다', async () => {
    const missing = (): Response => new Response('', { status: 404 });
    const ask = vi.fn<() => Promise<Response>>().mockResolvedValueOnce(missing()).mockResolvedValueOnce(missing()).mockRejectedValueOnce(new TypeError('Failed to fetch')).mockRejectedValueOnce(new TypeError('Failed to fetch')).mockResolvedValueOnce(reply(packed));
    vi.stubGlobal('fetch', ask);
    await expect(fetchPacked('/d.z')).rejects.toThrow('404');
    await expect(fetchPacked('/d.z')).rejects.toThrow('Failed to fetch');
    expect((await fetchPacked('/d.z')).byteLength).toBe(original.length);
    expect(ask).toHaveBeenCalledTimes(5);
  });
});
