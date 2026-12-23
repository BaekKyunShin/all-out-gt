import { AmbientLight, DirectionalLight, FogExp2, FloatType, Mesh, MeshStandardMaterial, PerspectiveCamera, PlaneGeometry, Scene, WebGLRenderer, WebGLRenderTarget } from 'three';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { resolveConditions, type TimeOfDay, type Weather } from '../../../../data/conditions';
import { ALPINE_CIRCUIT } from '../../../../data/tracks/alpine';
import { buildTrack } from '../../../../sim/track/track';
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
  const cam = new PerspectiveCamera(60, W / H, 0.2, 9000);

  beforeAll(async () => {
    alps = buildAlpineScenery(track, r, { level: 'high' });
    alps.applyConditions(at('day'));
    await alps.ready;
    const sun = new DirectionalLight(0xffffff, 3);
    sun.position.set(-1, 1, 0);
    scene.add(alps.group, new AmbientLight(0xffffff, 0.4), sun);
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
    const { textures, geometries } = r.info.memory;
    const late = buildAlpineScenery(track, r, { level: 'high' });
    late.applyConditions(at('day'));
    late.dispose();
    await late.ready;
    expect(late.group.children).toHaveLength(0);
    expect(r.info.memory.textures).toBe(textures);
    expect(r.info.memory.geometries).toBe(geometries);
    expect(textures).toBeLessThanOrEqual(2);
  }, 60_000);
});
