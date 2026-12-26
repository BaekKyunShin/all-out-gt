import { AmbientLight, BufferAttribute, BufferGeometry, Color, DataArrayTexture, DataTexture, DoubleSide, FloatType, LinearFilter, Mesh, OrthographicCamera, RepeatWrapping, Scene, SRGBColorSpace, Vector3, WebGLRenderer, WebGLRenderTarget, type MeshStandardMaterial } from 'three';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { GLOBAL_UNIFORMS } from '../../../core/materialPatch';
import { createCurbMaterial, createRoadMaterial, photoTexture } from '../../trackMaterials';
import { sandy, type SandUniforms } from './roadSand';

const W = 140;
const H = 64;
const errors: string[] = [];
let r: WebGLRenderer;
let target: WebGLRenderTarget;
const cam = new OrthographicCamera(-7, 7, 16, -16, 0.1, 10);
cam.position.set(0, 5, 0);
cam.lookAt(0, 0, 0);

/** 폭 14m · 길이 32m의 길(가로 = x). */
function strip(): BufferGeometry {
  const g = new BufferGeometry();
  const at = [[-7, 16], [7, 16], [-7, -16], [7, -16]] as const;
  g.setAttribute('position', new BufferAttribute(Float32Array.from(at.flatMap(([x, z]) => [x, 0, z])), 3));
  g.setAttribute('normal', new BufferAttribute(Float32Array.from(at.flatMap(() => [0, 1, 0])), 3));
  g.setAttribute('uv', new BufferAttribute(Float32Array.from(at.flatMap(([x, z]) => [x / 2, z / 2])), 2));
  g.setAttribute('aRoad', new BufferAttribute(Float32Array.from(at.flatMap(([x, z]) => [200 + z, x, 7])), 3));
  g.setAttribute('color', new BufferAttribute(Float32Array.from(at.flatMap(() => [0.6, 0.6, 0.6])), 3));
  g.setIndex([0, 1, 2, 2, 1, 3]);
  return g;
}
const soil = new DataTexture(new Uint8Array([196, 120, 84, 255]), 1, 1);
soil.colorSpace = SRGBColorSpace;
soil.magFilter = soil.minFilter = LinearFilter;
soil.needsUpdate = true;
const detail = new DataArrayTexture(new Uint8Array(4 * 4).fill(128), 1, 1, 4);
detail.wrapS = detail.wrapT = RepeatWrapping;
detail.needsUpdate = true;
const uniforms: SandUniforms = { soilColor: { value: soil }, soilBox: { value: new Vector3(-100, -100, 200) }, canyonDetail: { value: detail }, roadSand: { value: 1 } };

function shoot(m: MeshStandardMaterial): Float32Array {
  m.side = DoubleSide;
  const scene = new Scene();
  scene.background = new Color(0);
  scene.add(new Mesh(strip(), m), new AmbientLight(0xffffff, 3));
  r.setRenderTarget(target);
  r.render(scene, cam);
  r.setRenderTarget(null);
  const px = new Float32Array(W * H * 4);
  r.readRenderTargetPixels(target, 0, 0, W, H, px);
  return px;
}
/** 길 가운데에서 from~to(m) 떨어진 띠의 붉은 기(R 합 ÷ B 합). */
function red(px: Float32Array, from: number, to: number): number {
  let [a, b] = [0, 0];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const d = Math.abs(((x + 0.5) / W) * 14 - 7);
    if (d < from || d > to) continue;
    const k = (y * W + x) * 4;
    a += px[k]!;
    b += px[k + 2]!;
  }
  return a / b;
}

beforeAll(async () => {
  // 아스팔트 사진이 오기 전에는 노면이 까맣다.
  await vi.waitFor(() => expect((['color', 'normal', 'orm'] as const).every((m) => (photoTexture('asphalt', m).image as HTMLImageElement | null)?.width)).toBe(true), { timeout: 15_000, interval: 50 });
  r = new WebGLRenderer({ canvas: document.createElement('canvas'), antialias: false });
  r.debug.onShaderError = (gl, program, vs, fs) => errors.push(`${gl.getShaderInfoLog(vs) ?? ''}${gl.getShaderInfoLog(fs) ?? ''}${gl.getProgramInfoLog(program) ?? ''}`);
  target = new WebGLRenderTarget(W, H, { type: FloatType });
});
afterAll(() => {
  GLOBAL_UNIFORMS.uSnow.value = 0;
  target.dispose();
  r.dispose();
});

describe('길가의 모래', () => {
  it('가장자리는 붉은 흙이 덮고, 달리는 가운데는 아스팔트 그대로다', () => {
    const px = shoot(sandy('road', createRoadMaterial(0), uniforms));
    expect(errors).toEqual([]);
    expect(red(px, 6.7, 7)).toBeGreaterThan(1.8);
    expect(red(px, 6.7, 7)).toBeGreaterThan(red(px, 4.5, 5.5) * 1.3);
    expect(red(px, 0.4, 2.5)).toBeLessThan(1.25);
  });

  it('땅 그림이 오기 전에는(세기 0) 원래 도로와 한 화소도 다르지 않다', () => {
    uniforms.roadSand.value = 0;
    const plain = shoot(createRoadMaterial(0));
    expect(shoot(sandy('road', createRoadMaterial(0), uniforms))).toEqual(plain);
    uniforms.roadSand.value = 1;
  });

  it('연석에도 흙먼지가 얼룩지고, 눈이 오면 모래가 눈 아래로 사라진다', () => {
    expect(red(shoot(sandy('curb', createCurbMaterial(), uniforms)), 0, 7)).toBeGreaterThan(1.1);
    GLOBAL_UNIFORMS.uSnow.value = 1;
    const snow = red(shoot(sandy('road', createRoadMaterial(0), uniforms)), 6.7, 7);
    GLOBAL_UNIFORMS.uSnow.value = 0;
    expect(snow).toBeLessThan(1.5);
    expect(errors).toEqual([]);
  });
});
