import { Color, DataTexture, HemisphereLight, Mesh, PerspectiveCamera, RGFormat, Scene, SpotLight, UnsignedByteType, Vector3, WebGLRenderer, type MeshStandardMaterial } from 'three';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { trackById } from '../../../../data/tracks';
import { buildTrack } from '../../../../sim/track/track';
import { GLOBAL_UNIFORMS } from '../../../core/materialPatch';
import { sceneLoadsDone } from '../../../core/pendingLoads';
import { floodlit } from '../land/floodlights';
import { STYLES, boardGeometry, ribbonGeometry, type SignKind } from './geometry';
import { buildCornerSigns } from './index';
import { loadSignTextures, signFaceMaterial, type SignTextures } from './material';
import type { RibbonPoint } from './plan';

const W = 128;
let renderer: WebGLRenderer;
let tex: SignTextures;

beforeAll(async () => {
  renderer = new WebGLRenderer({ canvas: Object.assign(document.createElement('canvas'), { width: W, height: W }), preserveDrawingBuffer: true });
  tex = loadSignTextures();
  await sceneLoadsDone();
});
afterAll(() => renderer.dispose());

/** 원점을 보는 카메라에서 글자면 하나를 그린다. 화면 높이에 판 높이가 꽉 찬다. */
function shoot(mesh: Mesh, h: number, cy: number, light = 3, lamp = 0): (u: number, v: number) => number[] {
  const scene = new Scene();
  scene.background = new Color(0x0000ff);
  scene.add(mesh, new HemisphereLight(0xffffff, 0xffffff, light));
  const camera = new PerspectiveCamera(20, 1, 0.1, 100);
  camera.position.set(0, cy, h / 2 / Math.tan((10 * Math.PI) / 180));
  camera.lookAt(0, cy, 0);
  if (lamp > 0) {
    // 내 차의 전조등: 카메라 자리에서 판을 정면으로 비춘다.
    const spot = new SpotLight(0xffffff, lamp, 0, 0.6, 0.5, 0);
    spot.position.copy(camera.position);
    spot.target = mesh;
    scene.add(spot);
  }
  renderer.render(scene, camera);
  const gl = renderer.getContext();
  const px = new Uint8Array(W * W * 4);
  gl.readPixels(0, 0, W, W, gl.RGBA, gl.UNSIGNED_BYTE, px);
  expect(gl.getError()).toBe(gl.NO_ERROR);
  for (const p of renderer.info.programs ?? []) expect((p as unknown as { diagnostics?: unknown }).diagnostics).toBeUndefined();
  // u·v = 화면 높이를 1로 친 자리(가운데 0, 위 +)
  return (u, v) => [...px.subarray((Math.round((v + 0.5) * W) * W + Math.round((u + 0.5) * W)) * 4).subarray(0, 3)];
}

/** lamp: 밤에 판을 정면으로 비추는 전조등의 세기(0이면 낮). street: 그 밤의 등 세기 — 산골의 흐린 밤은 0.5다(conditions.ts). */
function board(kind: 'swiss' | 'us', arrow: 1 | -1, lamp = 0, street = 1, lit = (m: MeshStandardMaterial) => m): (u: number, v: number) => number[] {
  const style = STYLES[kind];
  const { face } = boardGeometry([{ index: 3, x: 0, y: 0, z: 0, yaw: 0, arrow }], style);
  GLOBAL_UNIFORMS.uStreetLights.value = lamp > 0 ? street : 0;
  try {
    return shoot(new Mesh(face, lit(signFaceMaterial(kind, tex))), style.size[1], style.bottom + style.size[1] / 2, lamp > 0 ? 0.05 : 3, lamp);
  } finally {
    GLOBAL_UNIFORMS.uStreetLights.value = 0;
  }
}

/** 앞면이 +z를 보는 곧은 띠. 왼쪽 코너의 바깥벽이라 진행 방향이 화면의 왼쪽이다. */
function strip(kind: 'panel' | 'led', time = 0): (u: number, v: number) => number[] {
  const style = STYLES[kind];
  const points: RibbonPoint[] = Array.from({ length: 22 }, (_, k) => ({ index: k, s: k, x: 10.5 - k, y: 0, z: 0, nx: 0, nz: 1 }));
  const { face } = ribbonGeometry([{ points, turn: 1 }], style);
  GLOBAL_UNIFORMS.uTime.value = time;
  return shoot(new Mesh(face, signFaceMaterial(kind, tex)), style.size[1], style.bottom + style.size[1] / 2);
}

const sum = (c: number[]): number => c[0]! + c[1]! + c[2]!;

describe('세우는 표지판', () => {
  it('스위스: 검정 바탕에 흰 화살촉, arrow 쪽을 가리킨다', () => {
    const right = board('swiss', 1);
    const left = board('swiss', -1);
    // 꼭짓점은 한가운데 높이에서 가리키는 쪽 끝에 있고, 그 반대쪽 가운데는 비어 있다.
    expect(sum(right(0.18, 0))).toBeGreaterThan(sum(right(-0.18, 0)) + 200);
    expect(sum(left(-0.18, 0))).toBeGreaterThan(sum(left(0.18, 0)) + 200);
  });

  it('미국: 노란 바탕에 검정 화살', () => {
    const at = board('us', 1);
    const [r, g, b] = at(-0.2, 0) as [number, number, number];
    expect(r).toBeGreaterThan(150);
    expect(g).toBeGreaterThan(110);
    expect(b).toBeLessThan(90);
    expect(sum(at(0.18, 0))).toBeLessThan(150);
  });

  it('밤: 전조등을 정면으로 받아도 검은 데는 검고(거울처럼 되비치지 않는다), 흰색과 노랑은 빛난다', () => {
    const swiss = board('swiss', 1, 6);
    // 거울처럼 되비치면 765(온통 흰색)가 된다.
    expect(sum(swiss(-0.18, 0))).toBeLessThan(180);
    expect(sum(swiss(0.18, 0))).toBeGreaterThan(500);
    const us = board('us', 1, 6);
    expect(sum(us(0.18, 0))).toBeLessThan(180);
    const [r, , b] = us(-0.2, 0) as [number, number, number];
    expect(r).toBeGreaterThan(180);
    expect(r - b).toBeGreaterThan(80);
  });

  it.each([1, 0.5])('밤: 빛이 아무리 세도 화살표가 읽힌다(투광등 아래 · 전조등 한가운데, 등 세기 %f)', (street) => {
    for (const lamp of [60, 600]) {
      const swiss = board('swiss', 1, lamp, street);
      expect(sum(swiss(-0.18, 0))).toBeLessThan(180);
      expect(sum(swiss(0.18, 0))).toBeGreaterThan(500);
      const us = board('us', 1, lamp, street);
      expect(sum(us(0.18, 0))).toBeLessThan(180);
      const [r, , b] = us(-0.2, 0) as [number, number, number];
      expect(r - b).toBeGreaterThan(80);
    }
  });

  it('실제 지형의 투광등 덧씌우기와 함께 돌고, 등 바로 아래에서도 화살표가 읽힌다', () => {
    const map = new DataTexture(new Uint8Array([255, 255]), 1, 1, RGFormat, UnsignedByteType);
    map.needsUpdate = true;
    const u = { floodMap: { value: map }, floodBox: { value: new Vector3(-100, -100, 200) } };
    const at = board('us', 1, 60, 0.5, (m) => floodlit(m, u, true));
    expect(sum(at(0.18, 0))).toBeLessThan(180);
    const [r, , b] = at(-0.2, 0) as [number, number, number];
    expect(r - b).toBeGreaterThan(80);
  });
});

describe('방호벽 위의 띠', () => {
  it('철판: 빨간 바탕에 흰 화살표 하나가 진행 방향(화면 왼쪽)을 가리킨다', () => {
    const at = strip('panel');
    const red = ([r, g]: number[]): boolean => r! > 100 && g! < 70;
    const white = (c: number[]): boolean => Math.min(...c) > 130;
    expect(white(at(-0.4, 0))).toBe(true);
    expect(red(at(0.3, 0))).toBe(true);
    // 꼭짓점은 가운데 높이에, 날개 끝은 뒤(오른쪽)에.
    expect(red(at(-0.4, 0.42))).toBe(true);
    expect(white(at(0.1, 0.42))).toBe(true);
  });

  it('전광판: 켜진 곳과 꺼진 곳이 있고, 화살표가 진행 방향(화면 왼쪽)으로 흐른다', () => {
    const row = (time: number): number[] => {
      const at = strip('led', time);
      return Array.from({ length: 97 }, (_, k) => at(-0.48 + k * 0.01, 0)[0]!);
    };
    // 화살표 하나가 화면 가운데를 지날 때.
    const before = row(1.1);
    expect(Math.max(...before) - Math.min(...before)).toBeGreaterThan(150);
    // 0.2초에 0.48m = 화면의 1/4(스물다섯 칸)만큼 왼쪽으로 옮겨 간다.
    const after = row(1.3);
    const off = (shift: number): number => {
      let sum = 0;
      for (let k = 25; k < 72; k++) sum += Math.abs(after[k]! - before[k + shift]!);
      return sum / 47;
    };
    expect(off(25)).toBeLessThan(25);
    expect(off(-25)).toBeGreaterThan(60);
  });
});

describe('서킷에 세우기', () => {
  it.each(['coast', 'alpine', 'canyon', 'city'])('%s: 그리기 두 번으로 모든 코너', (id) => {
    const def = trackById(id)!;
    const signs = buildCornerSigns(buildTrack(def.layout), def.cornerSigns as SignKind);
    const meshes = signs.group.children as Mesh[];
    expect(meshes).toHaveLength(2);
    for (const m of meshes) expect((m.material as MeshStandardMaterial).transparent).toBe(false);
    // 한 서킷의 표지판 전체가 삼각형 3만 개를 넘지 않는다.
    expect(meshes.reduce((n, m) => n + m.geometry.index!.count / 3, 0)).toBeLessThan(30_000);
    signs.dispose();
  });
});
