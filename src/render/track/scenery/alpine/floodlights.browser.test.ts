import { DataTexture, DirectionalLight, LinearSRGBColorSpace, Mesh, MeshStandardMaterial, OrthographicCamera, PlaneGeometry, PointLight, RGFormat, Scene, UnsignedByteType, Vector3, WebGLRenderer } from 'three';
import { afterEach, describe, expect, it } from 'vitest';
import { GLOBAL_UNIFORMS, patchMaterial } from '../../../core/materialPatch';
import { FLOOD, floodlit, type FloodUniforms } from './floodlights';

const SIZE = 32;

/** 위에서 내려다본 8m × 8m 바닥. 빛 그림은 왼쪽 절반이 0(불빛 없음 · 산 그늘), 오른쪽 절반이 1(불빛 · 햇빛). */
function floor(opts: { sun?: boolean; shade?: boolean; point?: boolean; flood?: boolean; upright?: boolean }): { left: number; right: number; glError: number } {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = SIZE;
  const renderer = new WebGLRenderer({ canvas, preserveDrawingBuffer: true });
  renderer.setSize(SIZE, SIZE, false);
  renderer.outputColorSpace = LinearSRGBColorSpace;
  const map = new DataTexture(new Uint8Array([0, 0, 255, 255, 0, 0, 255, 255]), 2, 2, RGFormat, UnsignedByteType);
  map.needsUpdate = true;
  const u: FloodUniforms = { floodMap: { value: map }, floodBox: { value: new Vector3(-4, -4, 8) } };
  const material = patchMaterial(new MeshStandardMaterial({ color: 0x404040, roughness: 1 }), { key: 'flood-test' });
  if (opts.flood !== false) floodlit(material, u, opts.shade);
  const scene = new Scene();
  const plane = new Mesh(new PlaneGeometry(8, 8), material);
  const camera = new OrthographicCamera(-4, 4, 4, -4, 0.1, 50);
  if (opts.upright) camera.position.set(0, 0, 10);
  else {
    plane.rotation.x = -Math.PI / 2;
    camera.position.set(0, 10, 0);
    camera.up.set(0, 0, -1);
  }
  camera.lookAt(0, 0, 0);
  scene.add(plane);
  const sun = new DirectionalLight(0xffffff, opts.sun ? 3 : 0);
  sun.position.set(0, 1, 0);
  scene.add(sun);
  const point = new PointLight(0xffffff, opts.point ? 400 : 0, 0, 2);
  point.position.set(0, opts.upright ? 0 : 5, opts.upright ? 5 : 0);
  scene.add(point);
  renderer.render(scene, camera);
  const gl = renderer.getContext();
  const px = new Uint8Array(SIZE * SIZE * 4);
  gl.readPixels(0, 0, SIZE, SIZE, gl.RGBA, gl.UNSIGNED_BYTE, px);
  const at = (x: number): number => px[(16 * SIZE + x) * 4]!;
  const out = { left: at(4), right: at(27), glError: gl.getError() };
  plane.geometry.dispose();
  material.dispose();
  map.dispose();
  renderer.dispose();
  return out;
}

describe('투광등 빛을 읽는 재질(floodlit)', () => {
  afterEach(() => {
    GLOBAL_UNIFORMS.uStreetLights.value = 0;
  });

  it('밤에는 빛 그림대로 밝고(색 × 밝기), 낮에는 꺼진다', () => {
    GLOBAL_UNIFORMS.uStreetLights.value = 0.25;
    const night = floor({});
    expect(night.glError).toBe(0);
    expect(night.left).toBe(0);
    // 0x40 = 선형 0.0513
    expect(night.right / 255).toBeCloseTo(0.0513 * FLOOD.max * 0.25 * FLOOD.color[0], 1.9);
    GLOBAL_UNIFORMS.uStreetLights.value = 0;
    expect(floor({}).right).toBe(0);
  });

  it('선 면은 바닥보다 덜 밝다', () => {
    GLOBAL_UNIFORMS.uStreetLights.value = 1;
    const wall = floor({ upright: true }).right;
    expect(wall).toBeGreaterThan(5);
    expect(wall).toBeLessThan(floor({}).right * 0.4);
  });

  it('차에 켜는 점광원은 이 재질을 두 번 비추지 않는다', () => {
    expect(floor({ point: true, flood: false }).right).toBeGreaterThan(10);
    expect(floor({ point: true }).right).toBe(0);
  });

  it('산 그늘(shade): 그늘진 칸은 햇빛을 받지 않는다. 끄면(땅 — 제 그림이 있다) 그대로 받는다', () => {
    const dusk = floor({ sun: true, shade: true });
    expect(dusk.right).toBeGreaterThan(8);
    expect(dusk.left).toBe(0);
    const ground = floor({ sun: true });
    expect(ground.left).toBe(ground.right);
  });
});
