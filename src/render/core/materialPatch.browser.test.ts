import { BufferAttribute, DataArrayTexture, DataTexture, DirectionalLight, FogExp2, HalfFloatType, Mesh, MeshStandardMaterial, OrthographicCamera, PlaneGeometry, RGBAFormat, RGFormat, Scene, UnsignedByteType, WebGLRenderer, WebGLRenderTarget, type Texture } from 'three';
import { afterAll, describe, expect, it } from 'vitest';
import { SKY_PHOTO_UNIFORMS } from '../env/sky';
import { createMountainMaterial } from '../track/scenery/alpine/mountains';
import { createVeil } from '../track/scenery/alpine/veil';
import { patchMaterial } from './materialPatch';

/** 안개 낮의 공기층(HAZE_MUL.fog ÷ hazeM). 음수 = 지수 안개. */
const HAZE = -0.006;

const renderer = new WebGLRenderer({ canvas: document.createElement('canvas') });
afterAll(() => renderer.dispose());

/** 안개 거리(vFogDepth)를 depth로 못 박고 한 색으로 채워 그린 가운데 픽셀(하프 플로트 비트). */
function shoot(material: MeshStandardMaterial, density: number, depth: number): number[] {
  const compile = material.onBeforeCompile;
  material.onBeforeCompile = (shader, r) => {
    compile.call(material, shader, r);
    shader.vertexShader = shader.vertexShader.replace('#include <fog_vertex>', `vFogDepth = ${depth.toFixed(1)};`);
  };
  material.customProgramCacheKey = () => `haze-test-${material.name}-${depth}`;
  const scene = new Scene();
  scene.fog = new FogExp2(0x336699, density);
  const sun = new DirectionalLight(0xffffff, 2);
  sun.position.set(0, 0, 1);
  const g = new PlaneGeometry(2, 2);
  g.setAttribute('aTile', new BufferAttribute(new Float32Array(8), 2));
  g.setAttribute('aFace', new BufferAttribute(new Float32Array([0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0]), 4));
  scene.add(sun, new Mesh(g, material));
  const camera = new OrthographicCamera(-1, 1, 1, -1, 0.1, 10);
  camera.position.z = 1;
  const target = new WebGLRenderTarget(4, 4, { type: HalfFloatType });
  renderer.setRenderTarget(target);
  renderer.render(scene, camera);
  const px = new Uint16Array(4);
  renderer.readRenderTargetPixels(target, 1, 1, 1, 1, px);
  renderer.setRenderTarget(null);
  target.dispose();
  g.dispose();
  material.dispose();
  return [...px.subarray(0, 3)];
}

const broken = (bits: number[]): boolean => bits.some((b) => (b & 0x7c00) === 0x7c00);

function flat<T extends Texture>(t: T): T {
  t.needsUpdate = true;
  return t;
}

function mountain(): MeshStandardMaterial {
  const veil = createVeil();
  const { material, uniforms } = createMountainMaterial(veil.uniforms);
  material.name = 'mountain';
  const color = new DataArrayTexture(new Uint8Array([120, 120, 120, 255]), 1, 1, 1);
  color.format = RGBAFormat;
  const light = new DataArrayTexture(new Uint8Array([255, 255]), 1, 1, 1);
  light.format = RGFormat;
  uniforms.farColor.value = flat(color);
  uniforms.farLight.value = flat(light);
  veil.set({ veil: 1, ceil: 1e6 });
  SKY_PHOTO_UNIFORMS.skyMix.value = 1;
  SKY_PHOTO_UNIFORMS.skyMap.value = flat(new DataTexture(new Uint8Array([90, 110, 150, 255]), 1, 1, RGBAFormat, UnsignedByteType));
  return material;
}

const plain = (): MeshStandardMaterial => {
  const m = patchMaterial(new MeshStandardMaterial({ color: 0x808080 }), { key: 'haze-plain' });
  m.name = 'plain';
  return m;
};

/**
 * 안티앨리어싱(MSAA)은 삼각형에 살짝 걸친 픽셀도 그 삼각형 밖인 픽셀 한가운데 값으로 칠한다. 스치듯 보이는 얇은 비탈에서는
 * 이때 안개 거리가 큰 음수로 튀고, 지수 안개는 무한대가 된다. 그 한 픽셀이 빛 번짐을 타고 화면 대부분을 검게 덮었다.
 */
describe('지수 안개(공기층)는 거리가 음수로 튀어도 멀쩡하다', () => {
  for (const [name, make] of [['보통 재질', plain], ['먼 산', mountain]] as const) {
    it(name, () => {
      const near = shoot(make(), HAZE, 0);
      expect(broken(near)).toBe(false);
      expect(shoot(make(), HAZE, -40000)).toEqual(near);
      expect(broken(shoot(make(), HAZE, 40000))).toBe(false);
    });
  }
});
