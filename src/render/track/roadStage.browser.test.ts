import { BufferGeometry, Float32BufferAttribute, HemisphereLight, LinearSRGBColorSpace, Mesh, OrthographicCamera, Scene, WebGLRenderer } from 'three';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { GLOBAL_UNIFORMS } from '../core/materialPatch';
import { ROAD_STAGE_UNIFORMS, calmLamps, paintGridBoxes } from './roadStage';
import { createRoadMaterial, photoTexture, type LampLayout } from './trackMaterials';

/** 출발선 뒤 96m · 폭 16m의 곧은 길을 바로 위에서 본다. 1m = 8px, 화면 위가 앞(출발선), 오른쪽이 도로의 오른쪽이다. */
const LONG = 96, HALF = 8, PX = 8, W = HALF * 2 * PX, H = LONG * PX, START = 100;
const canvas = document.createElement('canvas');
canvas.width = W;
canvas.height = H;
const renderer = new WebGLRenderer({ canvas, preserveDrawingBuffer: true });
renderer.setSize(W, H, false);
renderer.outputColorSpace = LinearSRGBColorSpace; // 밝기를 빛의 양으로 견준다
const scene = new Scene(), light = new HemisphereLight(0xffffff, 0xffffff, 3);
scene.add(light);
const camera = new OrthographicCamera(-HALF, HALF, LONG, 0, 0.1, 50);
camera.position.y = 20;
camera.rotation.x = -Math.PI / 2;

function road(lamps?: LampLayout): Mesh {
  const g = new BufferGeometry(), at: number[] = [], uv: number[] = [], info: number[] = [], up: number[] = [];
  // 도로의 왼쪽이 −x, 출발선이 z = −LONG(화면 위)
  for (const back of [LONG, 0]) for (const left of [HALF, -HALF]) {
    at.push(-left, 0, back - LONG);
    up.push(0, 1, 0);
    uv.push(left / 2, back / 2);
    info.push(START - back, left, HALF);
  }
  g.setAttribute('position', new Float32BufferAttribute(at, 3));
  g.setAttribute('normal', new Float32BufferAttribute(up, 3));
  g.setAttribute('uv', new Float32BufferAttribute(uv, 2));
  g.setAttribute('aRoad', new Float32BufferAttribute(info, 3));
  g.setIndex([0, 1, 2, 1, 3, 2]);
  const m = new Mesh(g, createRoadMaterial(START, lamps));
  scene.add(m);
  return m;
}
function draw(): Uint8Array {
  renderer.render(scene, camera);
  const gl = renderer.getContext(), px = new Uint8Array(W * H * 4);
  gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, px);
  expect(gl.getError()).toBe(gl.NO_ERROR);
  return px;
}
/** 출발선 뒤 back(m) · 왼쪽 lateral(m)의 밝기(3×3px 평균). */
function bright(px: Uint8Array, back: number, lateral: number): number {
  const x = Math.round((HALF - lateral) * PX), y = Math.round((LONG - back) * PX);
  let sum = 0, n = 0;
  for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
    const k = (Math.min(H - 1, Math.max(0, y + j)) * W + Math.min(W - 1, Math.max(0, x + i))) * 4;
    sum += px[k]! + px[k + 1]! + px[k + 2]!;
    n += 3;
  }
  return sum / n;
}
let mesh: Mesh | undefined;
// 그림이 그리는 사이에 오면 앞뒤를 견줄 수 없다
beforeAll(() => vi.waitFor(() => { for (const map of ['color', 'normal', 'orm'] as const) expect((photoTexture('asphalt', map).image as HTMLImageElement | null)?.complete).toBe(true); }, 10_000));
afterEach(() => {
  mesh?.removeFromParent();
  mesh = undefined;
  paintGridBoxes(null);
  calmLamps(false);
  light.intensity = 3;
  Object.assign(GLOBAL_UNIFORMS.uWetness, { value: 0 });
  Object.assign(GLOBAL_UNIFORMS.uStreetLights, { value: 0 });
});
afterAll(() => renderer.dispose());

describe('방에서 바뀌는 노면', () => {
  it('출발 칸이 혼자 하는 레이스의 자리에서 방의 자리로 옮겨 가고 되돌아온다. 셰이더는 다시 짓지 않는다', () => {
    mesh = road();
    const lined = (px: Uint8Array, back: number, lateral: number): boolean => bright(px, back, lateral) > bright(px, back + 1.2, lateral) + 30;
    const solo = draw();
    for (const [back, lateral] of [[9, 3.36], [17, -3.36], [81, -3.36]] as const) expect(lined(solo, back, lateral), `혼자 ${back}`).toBe(true);
    const programs = renderer.info.programs!.length;
    paintGridBoxes([{ back: 23, lateral: -1.6 }, { back: 23, lateral: 4.8 }]);
    const party = draw();
    for (const [back, lateral] of [[23, -1.6], [23, 4.8]] as const) expect(lined(party, back, lateral), `방 ${lateral}`).toBe(true);
    for (const [back, lateral] of [[9, 3.36], [17, -3.36], [81, -3.36]] as const) expect(lined(party, back, lateral), `방에서 ${back}`).toBe(false);
    paintGridBoxes(null);
    expect(draw()).toEqual(solo);
    expect(renderer.info.programs!.length).toBe(programs);
  });

  it('젖은 밤의 가로등 빛줄기만 약해진다: 노면에 퍼진 빛은 그대로다', () => {
    light.intensity = 0.2;
    GLOBAL_UNIFORMS.uWetness.value = 1;
    GLOBAL_UNIFORMS.uStreetLights.value = 1;
    // 가로등 하나를 길 가운데 40m 뒤 위에: 바로 위에서 보므로 빛줄기는 그 아래에 모인다
    mesh = road({ spacing: 60, offset: START - 40, present: [true], headOut: [0], height: 8.7, head: new Float32Array([0, 8.7, 40 - LONG]) });
    const full = draw();
    calmLamps(true);
    const calm = draw();
    ROAD_STAGE_UNIFORMS.uLampStreak.value = 0;
    const none = draw(), base = bright(none, 40, 0), glint = bright(full, 40, 0) - base;
    expect(glint).toBeGreaterThan(20);
    expect((bright(calm, 40, 0) - base) / glint).toBeCloseTo(0.2, 1);
    expect(bright(calm, 70, 3)).toBeCloseTo(bright(full, 70, 3), 0);
    calmLamps(false);
    expect(draw()).toEqual(full);
    GLOBAL_UNIFORMS.uWetness.value = 0;
    const dry = draw();
    calmLamps(true);
    expect(draw(), '마른 노면의 광택은 그대로다').toEqual(dry);
  });
});
