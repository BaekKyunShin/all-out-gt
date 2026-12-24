import { AmbientLight, DirectionalLight, Fog, Mesh, PerspectiveCamera, Scene, WebGLRenderer, WebGLRenderTarget, FloatType, type InstancedMesh, type MeshStandardMaterial } from 'three';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import housesJson from '../../../../data/alpsHouses.json';
import { resolveConditions } from '../../../../data/conditions';
import { ALPINE_CIRCUIT } from '../../../../data/tracks/alpine';
import { GLOBAL_UNIFORMS } from '../../../core/materialPatch';
import { loadHouses, type Houses } from './houses';

const W = 96;
const H = 64;

describe('알프스의 집', () => {
  const errors: string[] = [];
  const at = (time: 'day' | 'sunset' | 'night', weather: 'clear' | 'rain' | 'snow' = 'clear') => resolveConditions(time, weather, ALPINE_CIRCUIT.look);
  const scene = new Scene();
  const cam = new PerspectiveCamera(40, W / H, 0.5, 4000);
  const sun = new DirectionalLight(0xffffff, 3);
  let r: WebGLRenderer;
  let target: WebGLRenderTarget;
  let houses: Houses;

  const shoot = (): Float32Array => {
    r.setRenderTarget(target);
    r.render(scene, cam);
    r.setRenderTarget(null);
    const px = new Float32Array(W * H * 4);
    r.readRenderTargetPixels(target, 0, 0, W, H, px);
    return px;
  };
  const mean = (px: Float32Array, c: number): number => {
    let sum = 0;
    for (let k = 0; k < W * H; k++) sum += px[k * 4 + c]!;
    return sum / (W * H);
  };

  beforeAll(async () => {
    r = new WebGLRenderer({ canvas: document.createElement('canvas'), antialias: false });
    r.info.autoReset = false;
    r.debug.onShaderError = (gl, program, vs, fs) => errors.push(`${gl.getShaderInfoLog(vs) ?? ''}${gl.getShaderInfoLog(fs) ?? ''}${gl.getProgramInfoLog(program) ?? ''}`);
    target = new WebGLRenderTarget(W, H, { type: FloatType });
    houses = await loadHouses();
    houses.applyConditions(at('day'));
    // 길에서 가장 가까운 샬레를 앞에서 비스듬히 올려다본다.
    const mesh = houses.group.getObjectByName('chalet') as InstancedMesh;
    const m = mesh.instanceMatrix.array;
    const o = [m[12]!, m[13]!, m[14]!] as const;
    const front = [m[8]!, m[10]!] as const;
    const l = Math.hypot(...front);
    cam.position.set(o[0] + ((front[0] + front[1] * 0.5) / l) * 26, o[1] + 14, o[2] + ((front[1] - front[0] * 0.5) / l) * 26);
    cam.lookAt(o[0], o[1] + 5, o[2]);
    cam.updateMatrixWorld();
    sun.position.set(cam.position.x, o[1] + 60, cam.position.z);
    sun.target.position.set(...o);
    sun.castShadow = true;
    Object.assign(sun.shadow.camera, { left: -60, right: 60, top: 60, bottom: -60, far: 200 });
    r.shadowMap.enabled = true;
    scene.fog = new Fog(0x8899aa, 10, 5000);
    scene.add(houses.group, sun, sun.target, new AmbientLight(0xffffff, 0.5));
  }, 60_000);

  afterAll(() => {
    for (const u of ['uSnow', 'uWetness', 'uWindowLights'] as const) GLOBAL_UNIFORMS[u].value = 0;
    target.dispose();
    r.dispose();
  });

  it('모든 집을 세 번 안에 그리고, 삼각형은 15만 개를 넘지 않는다', () => {
    sun.castShadow = false;
    r.info.reset();
    shoot();
    expect(errors).toEqual([]);
    expect(r.info.render.calls).toBeLessThanOrEqual(3);
    expect(r.info.render.triangles).toBeLessThan(150_000);
    sun.castShadow = true;
    const meshes = houses.group.children as InstancedMesh[];
    expect(meshes.reduce((n, m) => n + m.count, 0)).toBe(housesJson.spots.count);
    expect(meshes.every((m) => m.receiveShadow && m.userData['probeWorthy'] === false)).toBe(true);
  });

  it('그림자는 길가 집만 드리우고, 그린 뒤에는 모든 집이 돌아온다', () => {
    const drawn: number[] = [];
    const meshes = houses.group.children as InstancedMesh[];
    const after = meshes.map((m) => m.onAfterShadow);
    meshes.forEach((m, k) => {
      m.onAfterShadow = (...a) => {
        drawn.push(m.count);
        after[k]!.apply(m, a);
      };
    });
    const full = meshes.map((m) => m.count);
    shoot();
    meshes.forEach((m, k) => (m.onAfterShadow = after[k]!));
    expect(drawn.length).toBeGreaterThan(0);
    expect(drawn.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(housesJson.spots.near);
    expect(meshes.map((m) => m.count)).toEqual(full);
    expect(errors).toEqual([]);
  });

  it('눈이 오면 지붕이 하얘지고, 비가 오면 어두워지고, 밤에는 창에 불이 켜진다', () => {
    const day = shoot();
    GLOBAL_UNIFORMS.uSnow.value = 1;
    const snow = shoot();
    GLOBAL_UNIFORMS.uSnow.value = 0;
    GLOBAL_UNIFORMS.uWetness.value = 1;
    const rain = shoot();
    GLOBAL_UNIFORMS.uWetness.value = 0;
    expect(mean(snow, 2)).toBeGreaterThan(mean(day, 2) * 1.1);
    expect(mean(rain, 1)).toBeLessThan(mean(day, 1));
    // 빛이 하나도 없을 때 남는 것은 창의 불빛뿐이다.
    const lights = scene.children.filter((o) => 'isLight' in o);
    const { fog } = scene;
    for (const l of lights) l.visible = false;
    scene.fog = null;
    GLOBAL_UNIFORMS.uWindowLights.value = 1;
    const lit = shoot();
    GLOBAL_UNIFORMS.uWindowLights.value = 0;
    const dark = shoot();
    for (const l of lights) l.visible = true;
    scene.fog = fog;
    expect(mean(dark, 0)).toBeLessThan(1e-4);
    expect(mean(lit, 0)).toBeGreaterThan(1e-3);
    expect(mean(lit, 0)).toBeGreaterThan(mean(lit, 2) * 1.5);
  });

  it('산 그늘: 해가 닿지 않는 시간대에는 햇빛만 빠진다', () => {
    const mesh = houses.group.getObjectByName('chalet') as InstancedMesh;
    const lit = mesh.geometry.getAttribute('aHouse');
    const was = lit.getX(0);
    lit.setX(0, 0);
    lit.needsUpdate = true;
    houses.applyConditions(at('day'));
    const shade = mean(shoot(), 1);
    lit.setX(0, 1);
    lit.needsUpdate = true;
    const sunny = mean(shoot(), 1);
    lit.setX(0, was);
    lit.needsUpdate = true;
    expect(sunny).toBeGreaterThan(shade * 1.2);
    expect(shade).toBeGreaterThan(0);
  });

  it('시간대·날씨가 바뀌어도 다시 컴파일하지 않는다', () => {
    shoot();
    const programs = r.info.programs!.length;
    for (const c of [at('sunset'), at('night'), at('day', 'snow'), at('day', 'rain'), at('day')]) {
      GLOBAL_UNIFORMS.uSnow.value = c.weather === 'snow' ? 1 : 0;
      houses.applyConditions(c);
      shoot();
      expect(r.info.programs!.length).toBe(programs);
    }
    expect(errors).toEqual([]);
  });

  it('버리면 텍스처와 지오메트리가 모두 풀리고, 다시 지었다 버려도 쌓이지 않는다', async () => {
    const disposed: string[] = [];
    for (const m of houses.group.children as Mesh[]) (m.material as MeshStandardMaterial).addEventListener('dispose', () => disposed.push(m.name));
    scene.remove(houses.group);
    houses.dispose();
    expect(disposed.sort()).toEqual(['barn', 'chalet', 'farm']);
    expect(r.info.memory.geometries).toBe(0);
    const { textures } = r.info.memory;
    houses = await loadHouses();
    scene.add(houses.group);
    shoot();
    // 집 모델마다 그림 한 장.
    expect(r.info.memory.textures).toBe(textures + 3);
    scene.remove(houses.group);
    houses.dispose();
    expect(r.info.memory.textures).toBe(textures);
    expect(r.info.memory.geometries).toBe(0);
    sun.shadow.dispose();
  });
});
