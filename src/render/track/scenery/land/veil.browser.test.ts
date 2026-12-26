import { BufferAttribute, DataArrayTexture, DataTexture, FogExp2, HalfFloatType, DataUtils, LinearFilter, Mesh, MeshStandardMaterial, PerspectiveCamera, PlaneGeometry, RGBAFormat, RGFormat, Scene, UnsignedByteType, Vector3, WebGLRenderer, WebGLRenderTarget, type Texture } from 'three';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { patchMaterial } from '../../../core/materialPatch';
import { SKY_PHOTO_UNIFORMS } from '../../../env/sky';
import { createMountainMaterial } from '../alpine/mountains';
import { createVeil, veiled, veilOf } from './veil';

const renderer = new WebGLRenderer({ canvas: document.createElement('canvas') });
afterAll(() => renderer.dispose());

const flat = <T extends Texture>(t: T): T => {
  t.needsUpdate = true;
  return t;
};

/** 방위와 고도에 따라 색이 다른 하늘. */
beforeAll(() => {
  const n = 16;
  const data = new Uint8Array(n * n * 4);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) data.set([40 + x * 12, 60 + y * 10, 200 - x * 8, 255], (y * n + x) * 4);
  const sky = new DataTexture(data, n, n, RGBAFormat, UnsignedByteType);
  sky.magFilter = sky.minFilter = LinearFilter;
  SKY_PHOTO_UNIFORMS.skyMap.value = flat(sky);
  SKY_PHOTO_UNIFORMS.skyMix.value = 1;
  return () => {
    SKY_PHOTO_UNIFORMS.skyMap.value = null;
    SKY_PHOTO_UNIFORMS.skyMix.value = 0;
  };
});

const HAZE = -0.006;

/** 눈(0, 0, 0)에서 at을 정면으로 보고 그 자리에 세운 판의 가운데 픽셀. */
function shoot(material: MeshStandardMaterial, at: Vector3, density: number): number[] {
  const scene = new Scene();
  scene.fog = new FogExp2(0x336699, density);
  const size = at.length();
  const g = new PlaneGeometry(size, size);
  g.setAttribute('aTile', new BufferAttribute(new Float32Array(8), 2));
  g.setAttribute('aFace', new BufferAttribute(new Float32Array([0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0]), 4));
  const mesh = new Mesh(g, material);
  mesh.position.copy(at);
  mesh.lookAt(0, 0, 0);
  scene.add(mesh);
  const camera = new PerspectiveCamera(20, 1, 1, 50000);
  camera.lookAt(at);
  const target = new WebGLRenderTarget(9, 9, { type: HalfFloatType });
  renderer.setRenderTarget(target);
  renderer.render(scene, camera);
  const px = new Uint16Array(4);
  renderer.readRenderTargetPixels(target, 4, 4, 1, 1, px);
  renderer.setRenderTarget(null);
  target.dispose();
  g.dispose();
  return [...px.subarray(0, 3)].map((b) => DataUtils.fromHalfFloat(b));
}

const veil = createVeil();
const plain = (): MeshStandardMaterial => patchMaterial(new MeshStandardMaterial({ color: 0x203010 }), { key: 'veil-plain' });
const tree = veiled(plain(), veil.uniforms);
const mountain = ((): MeshStandardMaterial => {
  const { material, uniforms } = createMountainMaterial(veil.uniforms);
  const color = new DataArrayTexture(new Uint8Array([200, 200, 200, 255]), 1, 1, 1);
  color.format = RGBAFormat;
  const light = new DataArrayTexture(new Uint8Array([255, 255]), 1, 1, 1);
  light.format = RGFormat;
  uniforms.farColor.value = flat(color);
  uniforms.farLight.value = flat(light);
  return material;
})();

const close = (a: number[], b: number[]): void => a.forEach((v, k) => expect(v).toBeCloseTo(b[k]!, 2));

describe('비·안개에는 산과 그 위의 나무·땅·집이 같은 색으로 사라진다', () => {
  const FAR: [string, Vector3][] = [
    ['왼쪽 앞', new Vector3(-3000, 200, -3000)],
    ['오른쪽 위', new Vector3(4000, 1500, -500)],
    ['눈높이 아래', new Vector3(500, -400, 4000)],
  ];
  for (const [name, at] of FAR) {
    it(`안개: ${name}`, () => {
      veil.set(veilOf({ weather: 'fog' }));
      close(shoot(tree, at, HAZE), shoot(mountain, at, HAZE));
    });
  }

  it('방향이 다르면 사라지는 색도 그쪽 하늘을 따른다', () => {
    veil.set(veilOf({ weather: 'fog' }));
    const [a, b] = [shoot(tree, FAR[0]![1], HAZE), shoot(tree, FAR[1]![1], HAZE)];
    expect(Math.max(...a.map((v, k) => Math.abs(v - b[k]!)))).toBeGreaterThan(0.05);
  });

  it('비: 구름 위로 솟은 곳은 가까워도 산과 똑같이 잠긴다', () => {
    veil.set(veilOf({ weather: 'rain' }));
    const at = new Vector3(300, 1200, -300);
    close(shoot(tree, at, -1e-6), shoot(mountain, at, -1e-6));
  });

  it('맑은 날과 눈 오는 날은 덧씌우기 전과 똑같다', () => {
    for (const weather of ['clear', 'snow'] as const) {
      veil.set(veilOf({ weather }));
      const at = new Vector3(-600, 100, -600);
      expect(shoot(tree, at, HAZE)).toEqual(shoot(plain(), at, HAZE));
    }
  });
});
