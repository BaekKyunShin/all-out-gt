import { BufferAttribute, BufferGeometry, Color, DataArrayTexture, DataTexture, DirectionalLight, FogExp2, LinearSRGBColorSpace, Mesh, NoToneMapping, PerspectiveCamera, RepeatWrapping, RGBAFormat, RGFormat, Scene, UnsignedByteType, WebGLRenderer } from 'three';
import { describe, expect, it } from 'vitest';
import { resolveConditions, WEATHERS } from '../../../../data/conditions';
import { ALPINE_CIRCUIT } from '../../../../data/tracks/alpine';
import { Sky } from '../../../env/sky';
import { createMountainMaterial } from './mountains';
import { createVeil, veilOf } from '../land/veil';

const SIZE = 64;
const FAR = 3000;

/** 방위·고도마다 색이 다른 하늘 사진. */
function photo(): DataTexture {
  const w = 16, h = 8;
  const data = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data.set([60 + x * 8, 90 + y * 12, 150 - x * 4, 255], (y * w + x) * 4);
  const t = new DataTexture(data, w, h, RGBAFormat, UnsignedByteType);
  t.wrapS = RepeatWrapping;
  t.needsUpdate = true;
  return t;
}

function array(format: typeof RGBAFormat | typeof RGFormat, px: number[]): DataArrayTexture {
  const t = new DataArrayTexture(new Uint8Array(px), 1, 1, 1);
  t.format = format;
  t.needsUpdate = true;
  return t;
}

/** 카메라 앞 3km에 화면 왼쪽 절반을 덮는 절벽(발밑 −3km ~ 위 3km)을 세우고 하늘과 같이 그린다. */
function shoot(opts: { density: number; veil: number; ceil: number }): { cliff(row: number): number[]; sky(row: number): number[]; programs: number; glError: number } {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = SIZE;
  const renderer = new WebGLRenderer({ canvas, preserveDrawingBuffer: true });
  renderer.setSize(SIZE, SIZE, false);
  renderer.outputColorSpace = LinearSRGBColorSpace;
  renderer.toneMapping = NoToneMapping;
  const scene = new Scene();
  scene.fog = new FogExp2(0x804020, 0);
  (scene.fog as FogExp2).density = opts.density;
  const sky = new Sky(100);
  sky.setPhoto(photo(), 1, new Color(1, 0.9, 0.8), new Color(0.7, 0.8, 1), 0.5, 0.4, new Color(0.3, 0.3, 0.32), 0.4, 0.5);
  scene.add(sky.mesh, new DirectionalLight(0xffffff, 3));
  const veil = createVeil();
  veil.set(opts);
  const { material, uniforms } = createMountainMaterial(veil.uniforms);
  uniforms.farColor.value = array(RGBAFormat, [120, 120, 120, 255]);
  uniforms.farLight.value = array(RGFormat, [255, 255]);
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array([FAR, -FAR, -FAR, FAR, -FAR, 0, FAR, FAR, 0, FAR, FAR, -FAR]), 3));
  g.setAttribute('aTile', new BufferAttribute(new Float32Array(8), 2));
  g.setAttribute('aFace', new BufferAttribute(new Float32Array([-1, 0, 0, 0, -1, 0, 0, 0, -1, 0, 0, 0, -1, 0, 0, 0]), 4));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  const cliff = new Mesh(g, material);
  cliff.frustumCulled = false;
  material.side = 2;
  scene.add(cliff);
  const camera = new PerspectiveCamera(90, 1, 0.1, 9000);
  camera.lookAt(10, 0, 0);
  camera.updateMatrixWorld();
  sky.update(0, 0, 0, 0, 0);
  renderer.render(scene, camera);
  const gl = renderer.getContext();
  const px = new Uint8Array(SIZE * SIZE * 4);
  gl.readPixels(0, 0, SIZE, SIZE, gl.RGBA, gl.UNSIGNED_BYTE, px);
  const at = (row: number, col: number): number[] => [...px.subarray((row * SIZE + col) * 4, (row * SIZE + col) * 4 + 3)];
  const out = { cliff: (r: number) => at(r, SIZE / 2 - 1), sky: (r: number) => at(r, SIZE / 2), programs: renderer.info.programs?.length ?? 0, glError: gl.getError() };
  g.dispose();
  material.dispose();
  renderer.dispose();
  return out;
}

const apart = (a: number[], b: number[]): number => Math.max(...a.map((v, k) => Math.abs(v - b[k]!)));
const HIGH = SIZE / 2 + 24;
const LOW = SIZE / 2 + 3;

describe('먼 산: 비구름과 안개에 묻히기', () => {
  it('짙은 안개에서는 뒤의 하늘과 똑같은 색으로 사라져 윤곽이 남지 않는다', () => {
    const s = shoot({ density: -1 / 200, veil: 1, ceil: 1e6 });
    expect(s.glError).toBe(0);
    for (const row of [LOW, SIZE / 2 + 12, HIGH]) expect(apart(s.cliff(row), s.sky(row)), `${row}행`).toBeLessThanOrEqual(3);
  });

  it('맑은 날(veil 0)은 지금까지처럼 안개색으로 옅어진다', () => {
    const s = shoot({ density: -1 / 200, veil: 0, ceil: 1e6 });
const linear = [0x80, 0x40, 0x20].map((c) => Math.round(255 * ((c / 255 + 0.055) / 1.055) ** 2.4));
    expect(apart(s.cliff(LOW), linear)).toBeLessThanOrEqual(3);
  });

  it('구름 밑보다 높은 산은 구름에 잠기고, 아래쪽 비탈은 보인다', () => {
    const s = shoot({ density: -1 / 25000, veil: 1, ceil: 900 });
    expect(apart(s.cliff(HIGH), s.sky(HIGH)), '구름 속').toBeLessThanOrEqual(3);
    expect(apart(s.cliff(LOW), s.sky(LOW)), '구름 아래').toBeGreaterThan(25);
  });

  it('조건이 바뀌어도 같은 셰이더다(하늘 1 + 산 1)', () => {
    expect(shoot({ density: -1 / 200, veil: 1, ceil: 900 }).programs).toBe(2);
  });

  it('비와 안개만 하늘로 사라지고, 구름에 잠기는 것은 비 오는 날이다. 맑은 날과 눈 오는 날은 그대로다', () => {
    const v = Object.fromEntries(WEATHERS.map((w) => [w, veilOf(resolveConditions('day', w, ALPINE_CIRCUIT.look))]));
    expect([v['clear']!.veil, v['snow']!.veil, v['rain']!.veil, v['fog']!.veil]).toEqual([0, 0, 1, 1]);
    expect(v['rain']!.ceil).toBeLessThan(1200);
    expect(v['clear']!.ceil).toBeGreaterThan(5000);
    expect(v['snow']!.ceil).toBeGreaterThan(5000);
  });
});
