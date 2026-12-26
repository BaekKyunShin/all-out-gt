import { DataTexture, DirectionalLight, LinearSRGBColorSpace, Mesh, MeshLambertMaterial, OrthographicCamera, PCFShadowMap, PlaneGeometry, RGFormat, Scene, UnsignedByteType, Vector3, WebGLRenderer } from 'three';
import { describe, expect, it } from 'vitest';
import type { FloodUniforms } from './floodlights';
import { bakedShade, hillShade, type ShadeTest } from './hillShade';

const SIZE = 64;

/** 평평한 땅(80m) 위 2m에 뜬 판 둘을 위에서 본다. 왼쪽(x < 0) 땅은 산 그늘, 오른쪽은 햇빛. 해는 북쪽 낮은 곳(7°). */
function shoot(on: boolean, near?: { test?: ShadeTest }): { shaded: number; lit: number; glError: number } {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = SIZE;
  const renderer = new WebGLRenderer({ canvas, preserveDrawingBuffer: true });
  renderer.setSize(SIZE, SIZE, false);
  renderer.outputColorSpace = LinearSRGBColorSpace;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFShadowMap;
  // near: 땅은 모두 그늘이고 작다(20m). 판은 해 쪽으로 40m 앞, 땅에 그늘을 드리우는 절벽의 볕 드는 면이다.
  const map = new DataTexture(new Uint8Array(near ? [0, 0, 0, 0, 0, 0, 0, 0] : [0, 0, 0, 255, 0, 0, 0, 255]), 2, 2, RGFormat, UnsignedByteType);
  map.needsUpdate = true;
  const floods: FloodUniforms = { floodMap: { value: map }, floodBox: { value: new Vector3(-40, -40, 80) } };
  const dir = new Vector3(0, Math.sin(0.122), -Math.cos(0.122));
  const scene = new Scene();
  const ground = new PlaneGeometry(near ? 20 : 80, near ? 20 : 80, 8, 8).rotateX(-Math.PI / 2);
  const shade = hillShade(ground, near?.test ?? bakedShade(floods));
  if (on) shade.sun.copy(dir);
  scene.add(shade.mesh);
  // 해를 마주 보게 세운 판(차 옆면).
  const wall = new PlaneGeometry(6, 2).rotateY(Math.PI);
  const paint = new MeshLambertMaterial({ color: 0xffffff });
  for (const x of [-20, 20]) {
    const m = new Mesh(wall, paint);
    if (near) m.position.set(x / 4, 5, -40);
    else m.position.set(x, 1.2, 0);
    m.receiveShadow = true;
    scene.add(m);
  }
  const sun = new DirectionalLight(0xffffff, 2);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  Object.assign(sun.shadow.camera, { left: -45, right: 45, top: 45, bottom: -45, near: 1, far: 700 });
  sun.position.copy(dir).multiplyScalar(350);
  scene.add(sun, sun.target);
  const camera = new OrthographicCamera(-32, 32, 32, -32, 0.1, 100);
  camera.position.set(0, near ? 5 : 1.2, -50);
  camera.lookAt(0, near ? 5 : 1.2, 0);
  renderer.render(scene, camera);
  const gl = renderer.getContext();
  const px = new Uint8Array(SIZE * SIZE * 4);
  gl.readPixels(0, 0, SIZE, SIZE, gl.RGBA, gl.UNSIGNED_BYTE, px);
  const row = SIZE / 2;
  const at = (x: number): number => {
    // 카메라가 +z를 보므로 화면 왼쪽이 +x다.
    const col = Math.round(SIZE / 2 - x);
    return px[(row * SIZE + col) * 4]!;
  };
  const out = { shaded: at(near ? -5 : -20), lit: at(near ? 5 : 20), glError: gl.getError() };
  shade.dispose();
  renderer.dispose();
  return out;
}

describe('산 그늘을 차에도 드리우는 막(hillShade)', () => {
  it('산 그늘 칸 위에 선 것만 햇빛을 잃고, 막 자체는 화면에 보이지 않는다', () => {
    const off = shoot(false);
    expect(off.shaded).toBeGreaterThan(100);
    const on = shoot(true);
    expect(on.glError).toBe(0);
    expect(on.lit).toBe(off.lit);
    expect(on.shaded).toBeLessThan(5);
  });

  it('그늘을 드리우는 절벽이 막보다 가까우면, 땅의 그늘로 물을 때는 막이 절벽 앞에 서서 볕 드는 면까지 가리고 막이 놓인 자리에서 물으면 가리지 않는다', () => {
    const off = shoot(false, {});
    expect(off.lit).toBeGreaterThan(100);
    expect(shoot(true, {}).lit).toBeLessThan(5);
    // 절벽(해 쪽 40m)보다 해 쪽으로 나온 막은 볕에 있다.
    const own = { key: 'test', uniforms: {}, pars: '', lit: 'vShadeTop.z < -40.0' };
    expect(shoot(true, { test: own }).lit).toBe(off.lit);
  });
});
