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

/** 물은 파일(차례대로)과, 워커에 맡긴 일 · 켠 워커 · 내보낸 워커의 수를 적는다. broken = 처음 한 번 못 받게 할 파일. */
function watch(broken?: string): { asked: string[]; jobs: () => number; living: () => number } {
  const asked: string[] = [];
  const name = (url: string): string => url.split('/').at(-1)!;
  const real = globalThis.fetch;
  vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => {
    const file = name(String(input));
    asked.push(file);
    return file === broken && asked.filter((f) => f === file).length === 1 ? Promise.resolve(new Response(null, { status: 404 })) : real(input, init);
  });
  const post = vi.spyOn(Worker.prototype, 'postMessage');
  const ended = vi.spyOn(Worker.prototype, 'terminate');
  let made = 0;
  const Real = Worker;
  vi.stubGlobal('Worker', class extends Real {
    constructor(...a: ConstructorParameters<typeof Worker>) {
      super(...a);
      made++;
    }
  });
  return { asked, jobs: () => post.mock.calls.length, living: () => made - new Set(ended.mock.contexts).size };
}

describe('CanyonFiles(협곡 자료 받기)', () => {
  it('만들자마자 모든 자료를 받기 시작하고, 나중에 묻는 쪽은 하던 일을 넘겨받는다(두 번 받지 않는다)', async () => {
    const { asked, jobs, living } = watch();
    const files = new CanyonFiles(r, { level: 'low' });
    const bins = ['near_lite.bin', 'plants.bin', 'rocks.bin', 'plants_far.bin', 'far.bin', 'floor.bin', 'probe.bin', 'under.bin', 'height.bin', 'height_far.bin'];
    const { layers } = CANYON_META.wall;
    // 줄 선 그림까지 모두 바로 받기 시작한다.
    const pictures = ['ground_color', 'far_color', 'skyline', 'detail_ratio', 'detail_normal', 'brush_color', 'brush_normal', ...Array.from({ length: layers }, (_, l) => `wall_${l}`)];
    const all = [...bins, ...pictures.map((f) => `${f}.webp`)];
    expect([...asked].sort()).toEqual([...all].sort());
    const walls = Array.from({ length: layers }, (_, l) => files.wall(l));
    const [ground, far, color, normal, bin, blob] = await Promise.all([files.ground(), files.far(), files.brush('color'), files.brush('normal'), files.bytes('floor.bin'), files.blob('skyline.webp'), ...walls]);
    // 절벽과 땅은 색과 요철, 먼 땅은 층마다 색.
    for (const w of await Promise.all(walls)) expect(w).toHaveLength(2);
    expect(ground).toHaveLength(2);
    expect(far).toHaveLength(CANYON_META.far.cells.length);
    expect(color.length * normal.length).toBe(1);
    expect(bin.length * blob.size).toBeGreaterThan(0);
    expect(asked).toHaveLength(all.length);
    // 절벽은 층마다, 땅은 띠 넷, 먼 땅은 층마다, 덤불은 두 장.
    expect(jobs()).toBe(layers + 4 + CANYON_META.far.cells.length + 2);
    expect(living()).toBeGreaterThan(2);
    files.close();
    expect(living()).toBe(0);
  }, 60_000);

  it('못 받은 것은 다시 물으면 새로 받는다', async () => {
    const { asked } = watch('floor.bin');
    const files = new CanyonFiles(r, { level: 'low' });
    await expect(files.bytes('floor.bin')).rejects.toThrow('404');
    expect((await files.bytes('floor.bin')).length).toBeGreaterThan(0);
    expect(asked.filter((f) => f === 'floor.bin')).toHaveLength(2);
    files.stop();
  }, 60_000);

  it('멈추면 받던 것도 앞으로 묻는 것도 끊기고, 워커와 아무도 받지 않은 실패가 남지 않는다', async () => {
    const { living } = watch();
    const leaked = vi.fn();
    window.addEventListener('unhandledrejection', leaked);
    const files = new CanyonFiles(r, { level: 'high' });
    const wall = files.wall(3);
    expect(living()).toBeGreaterThan(2);
    files.stop();
    expect(living()).toBe(0);
    await expect(wall).rejects.toThrow();
    await expect(files.wall(4)).rejects.toThrow();
    await expect(files.ground()).rejects.toThrow();
    await expect(files.bytes('far.bin')).rejects.toThrow();
    await new Promise((next) => setTimeout(next, 100));
    window.removeEventListener('unhandledrejection', leaked);
    expect(leaked).not.toHaveBeenCalled();
  }, 60_000);
});
