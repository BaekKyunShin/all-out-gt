import { Color, DirectionalLight, Mesh, MeshStandardMaterial, PerspectiveCamera, Scene, WebGLRenderer, type Material, type Object3D, type Texture } from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CARS } from '../../data/cars';
import { Rehearsal } from './roomDepart';
import { sceneCar } from './sceneCar';

const spec = CARS.find((c) => c.id === 'audi-r8-v10')!;
let renderer: WebGLRenderer | undefined;
afterEach(() => {
  renderer?.dispose();
  renderer = undefined;
  vi.restoreAllMocks();
});
const texturesOf = (root: Object3D): Set<Texture> => {
  const out = new Set<Texture>();
  root.traverseVisible((o) => {
    if (!(o as Mesh).isMesh) return;
    for (const m of [(o as Mesh).material].flat()) for (const v of Object.values(m as MeshStandardMaterial)) if ((v as Texture | null)?.isTexture) out.add(v as Texture);
  });
  return out;
};

const materialsOf = (root: Object3D): Set<Material> => {
  const out = new Set<Material>();
  root.traverseVisible((o) => void ((o as Mesh).isMesh && out.add((o as Mesh).material as Material)));
  return out;
};

describe('대기실에 세울 차 받기', () => {
  it('셰이더와 텍스처를 모두 올린 뒤에 준다. 텍스처는 한 프레임에 하나씩', async () => {
    renderer = new WebGLRenderer();
    const warmed: unknown[] = [], up = vi.spyOn(renderer, 'initTexture'), at: number[] = [];
    up.mockImplementation(() => void at.push(frame));
    let frame = 0, on = true;
    const tick = (): void => { frame++; if (on) requestAnimationFrame(tick); };
    requestAnimationFrame(tick);
    const car = await sceneCar(renderer, (model) => { warmed.push(model); return Promise.resolve(); })(spec, 0x2366c4);
    on = false;
    expect(new Set(warmed)).toEqual(new Set([car]));
    const textures = texturesOf(car.root);
    expect(textures.size).toBeGreaterThan(3);
    expect(new Set(up.mock.calls.map(([t]) => t))).toEqual(textures);
    expect(new Set(at).size).toBe(at.length);
    car.dispose();
  });

  it('떠날 때 지우는 점무늬 셰이더까지 지어 준다: 받은 차는 온전하고, 지우기 시작해도 새로 짓지 않는다', async () => {
    renderer = new WebGLRenderer();
    const scene = new Scene(), camera = new PerspectiveCamera(), r = renderer;
    const car = await sceneCar(r, async (model) => void (await r.compileAsync(model.root, camera, scene)))(spec, 0x2366c4);
    const built = r.info.programs!.length;
    scene.add(car.root);
    r.render(scene, camera);
    expect(r.info.programs).toHaveLength(built);
    const whole = materialsOf(car.root);
    car.melt!(0.5);
    const dotted = materialsOf(car.root);
    expect([...dotted].filter((m) => whole.has(m)), '접지 그림자만 그대로다').toHaveLength(1);
    r.render(scene, camera);
    expect(r.info.programs).toHaveLength(built);
    car.dispose();
  });

  it('지우는 모습을 미리 그려 두는 동안 화면은 픽셀까지 그대로고, 그 뒤 처음 지우는 프레임에는 새로 짓는 셰이더가 없다(그림자까지)', async () => {
    renderer = new WebGLRenderer();
    const scene = new Scene(), camera = new PerspectiveCamera(40, 2, 0.1, 100), r = renderer, sun = new DirectionalLight(0xffffff, 3);
    r.setSize(320, 160, false);
    r.shadowMap.enabled = true;
    sun.castShadow = true;
    sun.position.set(-4, 6, 3);
    scene.background = new Color(0x7a8a99);
    camera.position.set(-3.6, 1.6, 5.6);
    camera.lookAt(0, 0.5, 0);
    const picture = (): Uint8Array => {
      r.render(scene, camera);
      const gl = r.getContext(), out = new Uint8Array(320 * 160 * 4);
      gl.readPixels(0, 0, 320, 160, gl.RGBA, gl.UNSIGNED_BYTE, out);
      return out;
    };
    const car = await sceneCar(r, async (model) => void (await r.compileAsync(model.root, camera, scene)))(spec, 0x2366c4), rehearsal = new Rehearsal();
    scene.add(sun, car.root, rehearsal.root);
    const still = picture(), dots = car.dots!();
    rehearsal.add(dots, true);
    let frames = 0;
    for (; rehearsal.root.children.length > 0; frames++) expect(picture()).toEqual(still);
    expect(frames, '부품마다가 아니라 셰이더마다').toBeGreaterThan(3);
    expect(frames).toBeLessThan(dots.length / 2);
    // 같은 차가 또 와도 새로 그릴 것이 없다
    const twin = await sceneCar(r, async (model) => void (await r.compileAsync(model.root, camera, scene)))(spec, null);
    rehearsal.add(twin.dots!(), true);
    expect(rehearsal.root.children).toHaveLength(0);
    twin.dispose();
    const built = r.info.programs!.length;
    car.melt!(0.5);
    expect(picture()).not.toEqual(still);
    expect(r.info.programs).toHaveLength(built);
    car.dispose();
  });

  it('못 받으면 거부한다(다른 차체로 대신하지 않는다)', async () => {
    renderer = new WebGLRenderer();
    await expect(sceneCar(renderer, () => Promise.resolve())({ ...spec, id: 'no-such-car' }, null)).rejects.toThrow();
  });
});
