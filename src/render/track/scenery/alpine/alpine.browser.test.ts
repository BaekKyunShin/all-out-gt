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
      expect(r.info.memory.textures).toBe(textures);
    }
    expect(errors).toEqual([]);
  }, 90_000);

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

  it('나무·풀·바위·집을 받지 못해도 땅과 산은 선다', async () => {
    const real = globalThis.fetch;
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) =>
      /(trees|boulders|houses)\.bin|grass\.webp/.test(String(input)) ? Promise.resolve(new Response(null, { status: 404 })) : real(input, init));
    const bare = buildAlpineScenery(track, ALPINE_CIRCUIT, r, { level: 'high', sceneryDensity: 1 }, 7);
    try {
      bare.applyConditions(at('day'));
      await bare.ready;
      const names = bare.group.children.map((o) => o.name);
      expect(names).toEqual(expect.arrayContaining(['near', 'far', 'verge']));
      for (const n of ['grass', 'rocks', 'houses']) expect(names).not.toContain(n);
      expect(warn).toHaveBeenCalledTimes(4);
    } finally {
      bare.dispose();
      vi.unstubAllGlobals();
      warn.mockRestore();
    }
  }, 60_000);
});
