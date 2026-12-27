import { DirectionalLight, LinearSRGBColorSpace, Mesh, MeshLambertMaterial, OrthographicCamera, PCFShadowMap, PlaneGeometry, Scene, WebGLRenderer } from 'three';
import { describe, expect, it } from 'vitest';
import { resolveConditions } from '../../../../data/conditions';
import { sunDirection } from '../../../env/environment';
import type { Heights } from '../land/heightCodec';
import { hillShade } from '../land/hillShade';
import { CanyonLight, canyonShadeTest } from './light';
import { ribbonLift } from './shadeRibbon';

/** 평평한 땅(1m 격자, 한 변 200m)에 해를 가로막는 벽 하나: 해 쪽으로 near ~ far(m) 사이가 높이 tall. */
function field(near: number, far: number, tall: number, toSun: readonly [number, number]): Heights {
  const n = 201;
  const data = new Float32Array(n * n);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const d = (i - 100) * toSun[0] + (j - 100) * toSun[1];
    if (d > near && d < far) data[j * n + i] = tall;
  }
  return { data, w: n, h: n, x0: -100, z0: -100, step: 1 };
}

/** 노을의 해를 마주 보게 세운 판 하나(해 쪽으로 at, 땅에서 up)의 밝기. */
function shoot(on: boolean, wall: readonly [near: number, far: number, tall: number], at: number, up: number): { light: number; glError: number } {
  const c = resolveConditions('sunset', 'clear', { sunAzimuthDeg: { sunset: 180 }, sunElevationDeg: { sunset: 7 } });
  const dir = sunDirection(c.sunElevationDeg, c.sunAzimuthDeg);
  const toSun = [0, -1] as const; // 방위 180° = −z
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 16;
  const renderer = new WebGLRenderer({ canvas, preserveDrawingBuffer: true });
  renderer.outputColorSpace = LinearSRGBColorSpace;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFShadowMap;
  const light = new CanyonLight();
  const land = field(...wall, toSun);
  light.setHeights(land, land);
  light.apply(c);
  const road = new PlaneGeometry(60, 60, 4, 4).rotateX(-Math.PI / 2);
  const shade = hillShade(road, canyonShadeTest(light.uniforms));
  shade.lift.value = ribbonLift(c.sunElevationDeg);
  if (on) shade.sun.copy(dir);
  const scene = new Scene();
  const panel = new Mesh(new PlaneGeometry(6, 0.6).rotateY(Math.PI), new MeshLambertMaterial({ color: 0xffffff }));
  panel.position.set(0, up, -at);
  panel.receiveShadow = true;
  const sun = new DirectionalLight(0xffffff, 2);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  Object.assign(sun.shadow.camera, { left: -45, right: 45, top: 45, bottom: -45, near: 1, far: 700 });
  sun.position.copy(dir).multiplyScalar(350);
  scene.add(shade.mesh, panel, sun, sun.target);
  const camera = new OrthographicCamera(-0.2, 0.2, 0.2, -0.2, 0.1, 100);
  camera.position.set(0, up, -at - 5);
  camera.lookAt(0, up, 0);
  renderer.setSize(16, 16, false);
  renderer.render(scene, camera);
  const gl = renderer.getContext();
  const px = new Uint8Array(4);
  gl.readPixels(8, 8, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
  const out = { light: px[0]!, glError: gl.getError() };
  shade.dispose();
  light.dispose();
  renderer.dispose();
  return out;
}

describe('협곡의 차 그늘 막(노을)', () => {
  it('절벽 그늘 속에서는 지붕 높이(1.3m)까지 햇빛이 들지 않는다', () => {
    const cliff = [40, 90, 60] as const;
    expect(shoot(false, cliff, 0, 1.3).light).toBeGreaterThan(100);
    const on = shoot(true, cliff, 0, 1.3);
    expect(on.glError).toBe(0);
    expect(on.light).toBeLessThan(5);
  });

  it('길옆의 얇은 둔덕이 그늘을 드리워도, 둔덕 너머의 볕 드는 면은 가리지 않는다', () => {
    const bank = [6, 10, 3] as const;
    const off = shoot(false, bank, 12, 0.8).light;
    expect(off).toBeGreaterThan(100);
    expect(shoot(true, bank, 12, 0.8).light).toBe(off);
  });
});
