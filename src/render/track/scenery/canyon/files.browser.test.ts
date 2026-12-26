import { WebGLRenderer } from 'three';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { CanyonFiles } from './files';
import { CANYON_META } from './meta';

let r: WebGLRenderer;
beforeAll(() => void (r = new WebGLRenderer({ canvas: document.createElement('canvas') })));
afterAll(() => r.dispose());
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** 이 스레드가 물은 파일과 워커에 맡긴 그림(파일 이름)을 차례대로 적는다. broken = 처음 한 번 못 받게 할 파일. */
function watch(broken?: string): { asked: string[]; posted: string[] } {
  const [asked, posted]: [string[], string[]] = [[], []];
  const name = (url: string): string => url.split('/').at(-1)!;
  const real = globalThis.fetch;
  vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => {
    const file = name(String(input));
    asked.push(file);
    return file === broken && asked.filter((f) => f === file).length === 1 ? Promise.resolve(new Response(null, { status: 404 })) : real(input, init);
  });
  const post = Worker.prototype.postMessage;
  vi.spyOn(Worker.prototype, 'postMessage').mockImplementation(function (this: Worker, ...a: unknown[]) {
    const url = (a[0] as { job?: { url?: unknown } }).job?.url;
    if (typeof url === 'string') posted.push(name(url));
    return (post as (...a: unknown[]) => void).apply(this, a);
  });
  return { asked, posted };
}

describe('CanyonFiles(협곡 자료 받기)', () => {
  it('만들자마자 모든 자료를 받기 시작하고, 나중에 묻는 쪽은 하던 일을 넘겨받는다(두 번 받지 않는다)', async () => {
    const { asked, posted } = watch();
    const files = new CanyonFiles(r, { level: 'low' });
    const bins = ['near_lite.bin', 'plants.bin', 'rocks.bin', 'plants_far.bin', 'far.bin', 'floor.bin', 'probe.bin', 'under.bin', 'height.bin', 'height_far.bin'];
    expect(asked).toEqual(expect.arrayContaining([...bins, 'ground_color.webp', 'far_color.webp', 'skyline.webp', 'detail_ratio.webp', 'detail_normal.webp']));
    expect(asked).not.toContain('near_full.bin');
    expect(posted).toContain('wall_0.webp');
    const walls = Array.from({ length: CANYON_META.wall.layers }, (_, l) => files.wall(l));
    const [ground, far, color, normal, bin, blob] = await Promise.all([files.ground(), files.far(), files.brush('color'), files.brush('normal'), files.bytes('floor.bin'), files.blob('skyline.webp'), ...walls]);
    // 절벽과 땅은 색과 요철, 먼 땅은 층마다 색.
    for (const w of await Promise.all(walls)) expect(w).toHaveLength(2);
    expect(ground).toHaveLength(2);
    expect(far).toHaveLength(CANYON_META.far.cells.length);
    expect(color.length * normal.length).toBe(1);
    expect(bin.length * blob.size).toBeGreaterThan(0);
    for (const list of [asked, posted]) expect(new Set(list).size).toBe(list.length);
    expect(posted.filter((f) => f.startsWith('wall_'))).toHaveLength(CANYON_META.wall.layers);
    files.close();
  }, 60_000);

  it('못 받은 것은 다시 물으면 새로 받는다', async () => {
    const { asked } = watch('floor.bin');
    const files = new CanyonFiles(r, { level: 'low' });
    await expect(files.bytes('floor.bin')).rejects.toThrow('404');
    expect((await files.bytes('floor.bin')).length).toBeGreaterThan(0);
    expect(asked.filter((f) => f === 'floor.bin')).toHaveLength(2);
    files.stop();
  }, 60_000);

  it('멈추면 받던 것도 앞으로 묻는 것도 끊기고, 아무도 받지 않은 실패가 새어 나오지 않는다', async () => {
    const leaked = vi.fn();
    window.addEventListener('unhandledrejection', leaked);
    const files = new CanyonFiles(r, { level: 'high' });
    const wall = files.wall(3);
    files.stop();
    await expect(wall).rejects.toThrow();
    await expect(files.wall(4)).rejects.toThrow();
    await expect(files.ground()).rejects.toThrow();
    await expect(files.bytes('far.bin')).rejects.toThrow();
    await new Promise((next) => setTimeout(next, 100));
    window.removeEventListener('unhandledrejection', leaked);
    expect(leaked).not.toHaveBeenCalled();
  }, 60_000);
});
