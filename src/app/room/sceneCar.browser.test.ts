import { Mesh, MeshStandardMaterial, WebGLRenderer, type Object3D, type Texture } from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CARS } from '../../data/cars';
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

describe('대기실에 세울 차 받기', () => {
  it('셰이더와 텍스처를 모두 올린 뒤에 준다. 텍스처는 한 프레임에 하나씩', async () => {
    renderer = new WebGLRenderer();
    const compiled: Object3D[] = [], up = vi.spyOn(renderer, 'initTexture'), at: number[] = [];
    up.mockImplementation(() => void at.push(frame));
    let frame = 0, on = true;
    const tick = (): void => { frame++; if (on) requestAnimationFrame(tick); };
    requestAnimationFrame(tick);
    const car = await sceneCar(renderer, (root) => { compiled.push(root); return Promise.resolve(); })(spec, 0x2366c4);
    on = false;
    expect(compiled).toEqual([car.root]);
    const textures = texturesOf(car.root);
    expect(textures.size).toBeGreaterThan(3);
    expect(new Set(up.mock.calls.map(([t]) => t))).toEqual(textures);
    expect(new Set(at).size).toBe(at.length);
    car.dispose();
  });

  it('못 받으면 거부한다(다른 차체로 대신하지 않는다)', async () => {
    renderer = new WebGLRenderer();
    await expect(sceneCar(renderer, () => Promise.resolve())({ ...spec, id: 'no-such-car' }, null)).rejects.toThrow();
  });
});
