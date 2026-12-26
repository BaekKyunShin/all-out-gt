import { AmbientLight, Box3, DirectionalLight, FogExp2, FloatType, Matrix4, Mesh, MeshStandardMaterial, OrthographicCamera, PerspectiveCamera, PlaneGeometry, Scene, WebGLRenderer, WebGLRenderTarget, type BatchedMesh, type Vector4 } from 'three';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { resolveConditions, type TimeOfDay, type Weather } from '../../../../data/conditions';
import { ALPINE_CIRCUIT } from '../../../../data/tracks/alpine';
import { buildTrack, createTrackQuery } from '../../../../sim/track/track';
import { GLOBAL_UNIFORMS, patchMaterial } from '../../../core/materialPatch';
import { buildAlpineScenery, type AlpineScenery } from '.';

const W = 96;
const H = 54;
const errors: string[] = [];
let r: WebGLRenderer;
let target: WebGLRenderTarget;

beforeAll(() => {
  r = new WebGLRenderer({ canvas: document.createElement('canvas'), antialias: false });
  r.debug.onShaderError = (gl, program, vs, fs) => errors.push(`${gl.getShaderInfoLog(vs) ?? ''}${gl.getShaderInfoLog(fs) ?? ''}${gl.getProgramInfoLog(program) ?? ''}`);
  target = new WebGLRenderTarget(W, H, { type: FloatType });
});
afterAll(() => {
  GLOBAL_UNIFORMS.uSnow.value = 0;
  target.dispose();
  r.dispose();
});

function shoot(scene: Scene, cam: PerspectiveCamera): Float32Array {
  r.setRenderTarget(target);
  r.render(scene, cam);
  r.setRenderTarget(null);
  const px = new Float32Array(W * H * 4);
  r.readRenderTargetPixels(target, 0, 0, W, H, px);
  return px;
}

describe('지수 안개(TrackLook.hazeM)', () => {
  it('음수 밀도면 1 − exp(−거리 ÷ hazeM), 양수면 예전 제곱 지수 식 그대로다', () => {
    const scene = new Scene();
    const wall = new Mesh(new PlaneGeometry(4000, 4000), patchMaterial(new MeshStandardMaterial({ color: 0 }), { key: 'fog-test' }));
    wall.position.z = -1000;
    scene.add(wall);
    const cam = new PerspectiveCamera(20, W / H, 1, 5000);
    const middle = (density: number): number => {
      scene.fog = new FogExp2(0xffffff, density);
      return shoot(scene, cam)[((H / 2) * W + W / 2) * 4 + 1]!;
    };
    expect(middle(-1 / 2500)).toBeCloseTo(1 - Math.exp(-0.4), 2);
    expect(middle(0.0006)).toBeCloseTo(1 - Math.exp(-0.36), 2);
  });
});

describe('알프스 땅과 산', () => {
  const track = buildTrack(ALPINE_CIRCUIT.layout);
  const at = (time: TimeOfDay, weather: Weather = 'clear') => resolveConditions(time, weather, ALPINE_CIRCUIT.look);
  let alps: AlpineScenery;
  const scene = new Scene();
  const sun = new DirectionalLight(0xffffff, 3);
  const cam = new PerspectiveCamera(60, W / H, 0.2, 9000);

  beforeAll(async () => {
    alps = buildAlpineScenery(track, ALPINE_CIRCUIT, r, { level: 'high', sceneryDensity: 1 }, 7);
    alps.applyConditions(at('day'));
    await alps.ready;
    // 나무의 그림자 재질까지 컴파일한다.
    sun.position.set(track.px[0]! - 60, track.py[0]! + 60, track.pz[0]!);
    sun.target.position.set(track.px[0]!, track.py[0]!, track.pz[0]!);
    sun.castShadow = true;
    Object.assign(sun.shadow.camera, { left: -90, right: 90, top: 90, bottom: -90, far: 400 });
    r.shadowMap.enabled = true;
    scene.add(alps.group, new AmbientLight(0xffffff, 0.4), sun, sun.target);
    // 출발선에서 베터호른(동쪽)을 본다.
    cam.position.set(track.px[0]!, track.py[0]! + 2, track.pz[0]!);
    cam.lookAt(4600, 1700, 0);
    cam.updateMatrixWorld();
  }, 60_000);

  it('셰이더가 오류 없이 돌고, 산이 화면 가운데를 채운다', () => {
    const px = shoot(scene, cam);
    expect(errors).toEqual([]);
    let filled = 0;
    for (let k = 0; k < W * H; k++) if (px[k * 4 + 1]! > 0.005) filled++;
    expect(filled / (W * H)).toBeGreaterThan(0.4);
    for (const v of px) expect(Number.isFinite(v)).toBe(true);
  });

  it('숲: 길가 묶음만 그림자를 드리우고, 나무가 실제로 화면에 그려진다', () => {
    const forest = alps.group.getObjectByName('forest')!;
    const meshes = forest.children as Mesh[];
    expect(meshes.length).toBeGreaterThan(5);
    expect(meshes.length).toBeLessThanOrEqual(21);
    expect(meshes.filter((m) => m.castShadow)).toHaveLength(1);
    // 길가에 가문비나무가 늘어선 자리(1.1km)에서 앞을 본다.
    const k = Math.round(1100 / track.spacing);
    const level = cam.clone();
    level.position.set(track.px[k]!, track.py[k]! + 2, track.pz[k]!);
    level.lookAt(track.px[k + 20]!, track.py[k + 20]! + 2, track.pz[k + 20]!);
    level.updateMatrixWorld();
    const shown = shoot(scene, level);
    forest.visible = false;
    const hidden = shoot(scene, level);
    forest.visible = true;
    let changed = 0;
    for (let k = 0; k < W * H; k++) if (Math.abs(shown[k * 4 + 1]! - hidden[k * 4 + 1]!) > 0.01) changed++;
    expect(changed).toBeGreaterThan(60);
    expect(errors).toEqual([]);
  });

  it('바위: 한 묶음으로 서고, 어느 바위도 길과 벽에 닿지 않으며 절반쯤 땅에 묻힌다', () => {
    const rocks = alps.group.getObjectByName('rocks') as BatchedMesh;
    expect(rocks.instanceCount).toBeGreaterThan(300);
    const m = new Matrix4();
    const box = new Box3();
    const q = createTrackQuery();
    for (let id = 0; id < rocks.instanceCount; id++) {
      rocks.getMatrixAt(id, m);
      rocks.getBoundingBoxAt(rocks.getGeometryIdAt(id), box)!.applyMatrix4(m);
      const [x, z] = [(box.min.x + box.max.x) / 2, (box.min.z + box.max.z) / 2];
      const reach = Math.hypot(box.max.x - box.min.x, box.max.z - box.min.z) / 2;
      let near = Infinity;
      for (let k = 0; k < track.count; k += 4) near = Math.min(near, (track.px[k]! - x) ** 2 + (track.pz[k]! - z) ** 2);
      if (near > 60 ** 2) continue;
      track.query(x, m.elements[13]!, z, q);
      expect(Math.abs(q.lateral) - reach).toBeGreaterThan(track.halfWidth[q.index]! + 1);
    }
    expect(errors).toEqual([]);
  });

  it('풀: 위에서 보면 도로와 연석에는 한 포기도 없고 길 밖에는 있으며, 카메라가 옮겨 가도 같은 자리의 풀은 그대로다', () => {
    const grass = alps.group.getObjectByName('grass') as Mesh;
    const only = new Scene();
    const parent = grass.parent!;
    only.add(grass, new AmbientLight(0xffffff, 3));
    // 1.1km 둘레 48m 네모를 위에서.
    const k = Math.round(1100 / track.spacing);
    const [cx, cz] = [track.px[k]!, track.pz[k]!];
    const side = 48;
    const n = 240;
    const plan = new WebGLRenderTarget(n, n, { type: FloatType });
    const top = new OrthographicCamera(-side / 2, side / 2, side / 2, -side / 2, 1, 900);
    top.position.set(cx, track.py[k]! + 400, cz);
    top.rotation.x = -Math.PI / 2;
    top.updateMatrixWorld();
    const uniforms = (grass.material as MeshStandardMaterial).userData['grass'] as { uGrassAt: { value: Vector4 } };
    const before = grass.onBeforeRender;
    const seen = (dx: number): Float32Array => {
      grass.onBeforeRender = () => void uniforms.uGrassAt.value.set(cx + dx, cz, cx + dx, cz);
      const px = new Float32Array(n * n * 4);
      r.setClearAlpha(0);
      r.setRenderTarget(plan);
      r.render(only, top);
      r.setRenderTarget(null);
      r.readRenderTargetPixels(plan, 0, 0, n, n, px);
      return px;
    };
    const a = seen(0);
    // 가까운 곳의 풀은 거리(키 줄임)와 상관없이 자리가 같다: 칸 하나보다 작게 옮겨 견준다.
    const b = seen(0.3);
    let onRoad = 0;
    let outside = 0;
    let moved = 0;
    const at = createTrackQuery();
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) {
        const q = (j * n + i) * 4;
        const on = a[q + 1]! > 0.001;
        if (on !== b[q + 1]! > 0.001) moved++;
        if (!on) continue;
        const x = cx + ((i + 0.5) / n - 0.5) * side;
        const z = cz - ((j + 0.5) / n - 0.5) * side;
        track.query(x, track.py[k]!, z, at, k);
        if (Math.abs(at.lateral) < track.halfWidth[at.index]!) onRoad++;
        else outside++;
      }
    }
    grass.onBeforeRender = before;
    parent.add(grass);
    plan.dispose();
    expect(onRoad).toBe(0);
    // 선 판을 위에서 보므로 포기마다 한두 화소만 보인다.
    expect(outside).toBeGreaterThan(100);
    expect(moved / outside).toBeLessThan(0.5);
    expect(errors).toEqual([]);
  });

  it('시간대·날씨가 바뀌어도 프로그램과 텍스처 수가 그대로고(재컴파일·누수 없음), 바뀐 뒤 한 번 알린다', async () => {
    shoot(scene, cam);
    const programs = r.info.programs!.length;
    const textures = r.info.memory.textures;
    for (const c of [at('sunset'), at('night'), at('day', 'snow'), at('day')]) {
      const changed = vi.fn();
      alps.onChange = changed;
      GLOBAL_UNIFORMS.uSnow.value = c.weather === 'snow' ? 1 : 0;
      alps.applyConditions(c);
      await vi.waitFor(() => expect(changed).toHaveBeenCalledOnce(), { timeout: 20_000, interval: 50 });
      shoot(scene, cam);
      expect(r.info.programs!.length).toBe(programs);
      // 바로 앞의 빛 한 벌은 되돌아올 때 쓰려고 들고 있는다.
      expect(r.info.memory.textures).toBeLessThanOrEqual(textures + 1);
      alps.release();
      expect(r.info.memory.textures).toBe(textures);
    }
    expect(errors).toEqual([]);
  }, 90_000);

  it('받아 둔 조건으로 바꾸면 그 자리에서 산까지 다 바뀐다: 뒤늦게 다시 알리지 않고, 다 선 채로다', async () => {
    const look = (c: ReturnType<typeof at>): Float32Array => {
      GLOBAL_UNIFORMS.uSnow.value = c.snowCover;
      alps.applyConditions(c);
      return shoot(scene, cam);
    };
    const changed = vi.fn();
    alps.onChange = changed;
    const snow = at('day', 'snow');
    const before = look(at('day'));
    await alps.prepare(snow);
    // 받아 두기만 해서는 화면이 그대로다.
    expect(shoot(scene, cam)).toEqual(before);
    const after = look(snow);
    expect(alps.loaded).toBe(true);
    expect(after).not.toEqual(before);
    await new Promise((done) => setTimeout(done, 1000));
    expect(shoot(scene, cam)).toEqual(after);
    // 바로 앞의 빛은 들고 있다: 되돌아갈 때는 받지 않아도 한 번에 바뀐다.
    expect(look(at('day'))).toEqual(before);
    expect(alps.loaded).toBe(true);
    expect(changed).not.toHaveBeenCalled();
    alps.release();
  }, 40_000);

  it('빠르게 여러 번 바꾸면 마지막 조건의 빛만 남는다', async () => {
    const changed = vi.fn();
    alps.onChange = changed;
    alps.applyConditions(at('sunset'));
    alps.applyConditions(at('night'));
    await vi.waitFor(() => expect(changed).toHaveBeenCalled(), { timeout: 20_000, interval: 50 });
    await new Promise((done) => setTimeout(done, 1000));
    expect(changed).toHaveBeenCalledOnce();
  }, 40_000);

  it('버리면 텍스처와 지오메트리가 모두 풀리고, 받는 도중에 버려도 늦게 붙지 않는다', async () => {
    scene.remove(alps.group);
    alps.dispose();
    sun.shadow.dispose();
    const { textures, geometries } = r.info.memory;
    const late = buildAlpineScenery(track, ALPINE_CIRCUIT, r, { level: 'high', sceneryDensity: 1 }, 7);
    // 출발 직선(관중석·피트·게이트)만 처음부터 있다.
    const start = late.group.children.length;
    late.applyConditions(at('day'));
    late.dispose();
    await late.ready;
    expect(late.group.children).toHaveLength(start);
    expect(r.info.memory.textures).toBe(textures);
    expect(r.info.memory.geometries).toBe(geometries);
    // 관중 그림 두 장은 모든 코스가 같이 쓴다(버리지 않는다).
    expect(textures).toBeLessThanOrEqual(4);
  }, 60_000);

  /** 어떤 파일을 받지 못한 채 세운다(워커가 받는 큰 그림은 가로채지 못한다 — 이 스레드가 받는 것으로 고른다). answer: 몇 번째로 묻는지에 따라 답을 고른다(없으면 진짜). */
  async function without(what: RegExp, run: (alps: AlpineScenery, warn: ReturnType<typeof vi.spyOn>) => Promise<void>, answer: (nth: number, real: () => Promise<Response>) => Promise<Response> | undefined = () => Promise.resolve(new Response(null, { status: 404 })), patience?: number): Promise<void> {
    const real = globalThis.fetch;
    const asked = new Map<string, number>();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (!what.test(url)) return real(input, init);
      asked.set(url, (asked.get(url) ?? 0) + 1);
      return answer(asked.get(url)!, () => real(input, init)) ?? real(input, init);
    });
    const bare = buildAlpineScenery(track, ALPINE_CIRCUIT, r, { level: 'high', sceneryDensity: 1 }, 7, patience);
    try {
      bare.applyConditions(at('day'));
      await run(bare, warn);
    } finally {
      bare.dispose();
      vi.unstubAllGlobals();
      warn.mockRestore();
    }
  }
  const names = (a: AlpineScenery): string[] => a.group.children.filter((o) => o.visible).map((o) => o.name);

  it('나무·풀·바위·집을 받지 못해도 땅과 산은 선다', () => without(/(trees|boulders|houses)\.bin|grass\.webp/, async (bare, warn) => {
    await bare.ready;
    expect(names(bare)).toEqual(expect.arrayContaining(['near', 'far', 'verge']));
    for (const n of ['grass', 'rocks', 'houses', 'spare']) expect(names(bare)).not.toContain(n);
    expect(warn).toHaveBeenCalledTimes(4);
  }), 60_000);

  it('한 번 끊긴 것은 다시 물어 받는다', () => without(/ground_full\.bin|trees\.bin/, async (bare, warn) => {
    await bare.ready;
    expect(names(bare)).toEqual(expect.arrayContaining(['near', 'far', 'forest']));
    expect(warn).not.toHaveBeenCalled();
  }, (nth) => (nth === 1 ? Promise.reject(new TypeError('끊김')) : undefined)), 60_000);

  it('받는 동안에는 대신 까는 땅이 길 옆에 있고, 땅이 오면 물러난다', async () => {
    const wait = buildAlpineScenery(track, ALPINE_CIRCUIT, r, { level: 'high', sceneryDensity: 1 }, 7);
    wait.applyConditions(at('day'));
    expect(names(wait)).toContain('spare');
    expect(wait.loaded).toBe(false);
    await wait.ready;
    expect(wait.loaded).toBe(true);
    expect(names(wait)).not.toContain('spare');
    wait.dispose();
  }, 60_000);

  it('자세한 땅만 없으면 성긴 땅으로, 땅이 아예 없으면 대신 까는 땅 위에 산만 선다', async () => {
    await without(/ground_full\.bin/, async (bare) => {
      await bare.ready;
      expect(names(bare)).toEqual(expect.arrayContaining(['near', 'far', 'verge', 'forest']));
      expect(names(bare)).not.toContain('spare');
    });
    await without(/ground_kind\.webp/, async (bare, warn) => {
      await bare.ready;
      expect(names(bare)).toEqual(expect.arrayContaining(['spare', 'far']));
      // 땅에 얹는 것은 땅 없이 세우지 않는다(허공에 뜬 나무와 집).
      for (const n of ['near', 'forest', 'rocks', 'houses', 'grass']) expect(names(bare)).not.toContain(n);
      expect(warn).toHaveBeenCalled();
    });
  }, 90_000);

  it('산을 받지 못하면 땅과 숲만, 아무것도 받지 못해도 대신 까는 땅이 그려진다', async () => {
    await without(/far_sky\.webp/, async (bare) => {
      await bare.ready;
      expect(names(bare)).toEqual(expect.arrayContaining(['near', 'verge', 'forest']));
      expect(names(bare)).not.toContain('far');
    });
    await without(/assets\/alps\//, async (bare) => {
      await bare.ready;
      expect(bare.loaded).toBe(true);
      const plain = new Scene();
      plain.add(bare.group, new AmbientLight(0xffffff, 2));
      const px = shoot(plain, cam);
      let filled = 0;
      for (let k = 0; k < W * H; k++) if (px[k * 4 + 1]! > 0.005) filled++;
      expect(filled / (W * H)).toBeGreaterThan(0.3);
      expect(errors).toEqual([]);
      // 조건을 바꿔도 던지지 않는다.
      bare.applyConditions(at('night', 'snow'));
      await bare.ready;
    });
  }, 90_000);

  it('하나가 끝나지 않아도 정한 시간이 지나면 온 것으로 서고, 뒤늦게 온 것은 그때 붙는다', async () => {
    let release!: () => void;
    const gate = new Promise<void>((done) => (release = done));
    await without(/houses\.bin/, async (bare) => {
      await bare.ready;
      expect(bare.loaded).toBe(true);
      expect(names(bare)).toEqual(expect.arrayContaining(['near', 'far', 'verge', 'forest', 'rocks', 'grass']));
      expect(names(bare)).not.toContain('houses');
      const changed = vi.fn();
      bare.onChange = changed;
      release();
      await vi.waitFor(() => expect(names(bare)).toContain('houses'), { timeout: 20_000, interval: 50 });
      expect(changed).toHaveBeenCalledOnce();
      // 먼저 선 것을 두 번 붙이지 않는다.
      expect(names(bare).filter((n) => n === 'forest')).toHaveLength(1);
    }, (_nth, real) => gate.then(real), 6000);
  }, 60_000);

  it('땅이 늦으면 대신 까는 땅 위에 산만 먼저 서고, 땅이 오면 땅과 그 위의 것이 함께 선다', async () => {
    let release!: () => void;
    const gate = new Promise<void>((done) => (release = done));
    await without(/ground_(full|probe)\.bin/, async (bare) => {
      await bare.ready;
      expect(names(bare)).toEqual(expect.arrayContaining(['spare', 'far']));
      for (const n of ['near', 'forest', 'houses']) expect(names(bare)).not.toContain(n);
      release();
      await vi.waitFor(() => expect(names(bare)).toEqual(expect.arrayContaining(['near', 'verge', 'forest', 'houses', 'rocks', 'grass'])), { timeout: 20_000, interval: 50 });
      expect(names(bare)).not.toContain('spare');
    }, (_nth, real) => gate.then(real), 6000);
  }, 60_000);

  it('버리면 받던 것을 끊고 다시 묻지 않는다', async () => {
    const real = globalThis.fetch;
    const signals: (AbortSignal | null | undefined)[] = [];
    vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => {
      if (/assets\/alps\/(?!chalet)/.test(String(input))) signals.push(init?.signal);
      return real(input, init);
    });
    try {
      const gone = buildAlpineScenery(track, ALPINE_CIRCUIT, r, { level: 'high', sceneryDensity: 1 }, 7);
      gone.applyConditions(at('day'));
      await vi.waitFor(() => expect(signals.length).toBeGreaterThan(8));
      const asked = signals.length;
      gone.dispose();
      await gone.ready;
      expect(signals.every((s) => s?.aborted)).toBe(true);
      await new Promise((done) => setTimeout(done, 1200));
      expect(signals).toHaveLength(asked);
    } finally {
      vi.unstubAllGlobals();
    }
  }, 60_000);

  it('산의 빛을 받다가 끊겨도, 그사이 같은 빛의 다른 날씨로 바뀌었으면 다시 물어 끼운다', async () => {
    // 워커가 없으면 이 스레드가 받는다 → 산의 빛 요청을 가로챌 수 있다.
    vi.stubGlobal('Worker', undefined);
    await without(/far_\d_night\.webp/, async (bare, warn) => {
      await bare.ready;
      const changed = vi.fn();
      bare.onChange = changed;
      bare.applyConditions(at('night'));
      bare.applyConditions(at('night', 'fog'));
      await bare.ready;
      expect(changed).toHaveBeenCalledOnce();
      expect(warn).not.toHaveBeenCalled();
    }, (nth) => (nth === 1 ? Promise.reject(new TypeError('끊김')) : undefined));
  }, 90_000);

  it('빛이 정한 시간보다 늦게 와도 기다림은 풀리고, 온 때 끼운다', async () => {
    vi.stubGlobal('Worker', undefined);
    let release!: () => void;
    const gate = new Promise<void>((done) => (release = done));
    await without(/far_0_night\.webp/, async (bare) => {
      await bare.ready;
      const changed = vi.fn();
      bare.onChange = changed;
      await bare.prepare(at('night'));
      bare.applyConditions(at('night'));
      await bare.ready;
      expect(bare.loaded).toBe(true);
      expect(changed).not.toHaveBeenCalled();
      release();
      await vi.waitFor(() => expect(changed).toHaveBeenCalledOnce(), { timeout: 20_000, interval: 50 });
    }, (_nth, real) => gate.then(real), 6000);
  }, 90_000);

  it('앞서 고른 빛이 나중에 와도 마지막에 고른 빛을 밀어내지 않고, 내놓은(release) 뒤에 온 빛은 올리지 않는다', async () => {
    vi.stubGlobal('Worker', undefined);
    let release!: () => void;
    let gate = new Promise<void>((done) => (release = done));
    await without(/far_0_snow\.webp/, async (bare) => {
      await bare.ready;
      const changed = vi.fn();
      bare.onChange = changed;
      const late = bare.prepare(at('day', 'snow'));
      await bare.prepare(at('night'));
      release();
      await late;
      bare.applyConditions(at('night'));
      expect(bare.loaded, '밤 빛을 그대로 들고 있다').toBe(true);
      expect(changed).not.toHaveBeenCalled();
      bare.release();
      // 눈을 골랐다가 되돌리고 메뉴를 떠난다.
      gate = new Promise<void>((done) => (release = done));
      const upload = vi.spyOn(r, 'initTexture');
      const gone = bare.prepare(at('day', 'snow'));
      bare.release();
      release();
      await gone;
      expect(upload).not.toHaveBeenCalled();
      upload.mockRestore();
    }, (_nth, real) => gate.then(real));
  }, 90_000);

  it('빛을 갈아 끼우는 동안은 아직 다 선 것이 아니다', async () => {
    const a = buildAlpineScenery(track, ALPINE_CIRCUIT, r, { level: 'low', sceneryDensity: 0.3 }, 7);
    a.applyConditions(at('day'));
    await a.ready;
    a.applyConditions(at('day', 'fog'));
    expect(a.loaded, '같은 빛').toBe(true);
    a.applyConditions(at('night'));
    expect(a.loaded).toBe(false);
    await a.ready;
    expect(a.loaded).toBe(true);
    a.dispose();
  }, 60_000);

  it('빛을 받아 두지 못해도 받아 두기는 끝나고, 바꾸면 다시 물어 끼운다', async () => {
    vi.stubGlobal('Worker', undefined);
    await without(/far_0_night\.webp/, async (bare, warn) => {
      await bare.ready;
      await bare.prepare(at('night'));
      expect(warn).toHaveBeenCalledOnce();
      const changed = vi.fn();
      bare.onChange = changed;
      bare.applyConditions(at('night'));
      expect(bare.loaded).toBe(false);
      await bare.ready;
      expect(changed).toHaveBeenCalledOnce();
    }, (nth) => (nth <= 2 ? Promise.reject(new TypeError('끊김')) : undefined));
  }, 90_000);

  it('붙이기 전에 셰이더를 짓게 넘긴다(warm): 짓는 동안에는 아직 보이지 않는다', async () => {
    const a = buildAlpineScenery(track, ALPINE_CIRCUIT, r, { level: 'low', sceneryDensity: 0.3 }, 7);
    const seen: boolean[] = [];
    a.warm = async (root) => {
      let count = 0;
      root.traverse(() => void count++);
      seen.push(count > 20, names(a).includes('near'), a.loaded);
    };
    a.applyConditions(at('day'));
    await a.ready;
    expect(seen).toEqual([true, false, false]);
    expect(names(a)).toContain('near');
    a.dispose();
  }, 60_000);
});
