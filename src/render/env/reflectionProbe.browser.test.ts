import {
  BoxGeometry,
  Color,
  DataUtils,
  HalfFloatType,
  LinearFilter,
  LinearMipmapLinearFilter,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  PerspectiveCamera,
  PlaneGeometry,
  PMREMGenerator,
  Scene,
  Vector3,
  WebGLCubeRenderTarget,
  WebGLRenderer,
  type WebGLRenderTarget,
} from 'three';
import { describe, expect, it, vi } from 'vitest';
import { CubeUVFilter, cubeUVLayout } from './probeFilter';
import { PROBE_LAYER, ReflectionProbe } from './reflectionProbe';

const FACE_COLORS = [0xff0000, 0x00ff00, 0x0000ff, 0xffff00, 0x00ffff, 0xff00ff].map((c) => new Color(c));

function makeRenderer(): WebGLRenderer {
  const r = new WebGLRenderer({ canvas: document.createElement('canvas'), antialias: false });
  r.setSize(64, 64, false);
  r.autoClear = false;
  return r;
}

/** 면마다 다른 단색 큐브맵(렌더 대상, 밉맵 포함). */
function solidCube(r: WebGLRenderer, size: number): WebGLCubeRenderTarget {
  const cube = new WebGLCubeRenderTarget(size, { type: HalfFloatType, generateMipmaps: true, minFilter: LinearMipmapLinearFilter, magFilter: LinearFilter });
  const empty = new Scene();
  const cam = new PerspectiveCamera();
  for (let f = 0; f < 6; f++) {
    r.setRenderTarget(cube, f);
    r.setClearColor(FACE_COLORS[f]!, 1);
    r.clear(true, true, false);
    // 빈 장면을 한 번 그려 마지막 면에서 밉맵을 만들게 한다.
    cube.texture.generateMipmaps = f === 5;
    r.render(empty, cam);
  }
  cube.texture.generateMipmaps = true;
  r.setRenderTarget(null);
  return cube;
}

function readRGB(r: WebGLRenderer, target: WebGLRenderTarget): Float32Array {
  const w = target.width;
  const h = target.height;
  const half = new Uint16Array(w * h * 4);
  r.readRenderTargetPixels(target, 0, 0, w, h, half);
  const out = new Float32Array(w * h * 3);
  for (let i = 0; i < w * h; i++) for (let c = 0; c < 3; c++) out[i * 3 + c] = DataUtils.fromHalfFloat(half[i * 4 + c]!);
  return out;
}

describe('CubeUVFilter(한 번 그리기 거칠기 반사맵)', () => {
  it('three PMREM과 같은 cubeUV 배치: 가장 선명한 단의 모든 텍셀이 같다', () => {
    const r = makeRenderer();
    const size = 32;
    const cube = solidCube(r, size);
    const filter = new CubeUVFilter(size);
    filter.render(r, cube.texture);
    const pmrem = new PMREMGenerator(r).fromCubemap(cube.texture);
    expect(pmrem.width).toBe(filter.target.width);
    expect(pmrem.height).toBe(filter.target.height);
    const ours = readRGB(r, filter.target);
    const ref = readRGB(r, pmrem);
    const { levels } = cubeUVLayout(size);
    const lv = levels[0]!;
    let worst = 0;
    let sum = 0;
    let n = 0;
    for (let y = lv.y; y < lv.y + 2 * lv.size; y++)
      for (let x = lv.x; x < lv.x + 3 * lv.size; x++)
        for (let c = 0; c < 3; c++) {
          const i = (y * filter.target.width + x) * 3 + c;
          const d = Math.abs(ours[i]! - ref[i]!);
          worst = Math.max(worst, d);
          sum += d;
          n++;
        }
    // 면 테두리 텍셀(이웃 면과 섞이는 곳)만 셰이더 정밀도 차이로 아주 조금 다르다.
    expect(worst).toBeLessThan(0.05);
    expect(sum / n).toBeLessThan(0.002);
    r.dispose();
  });

  it('거친 단일수록 이웃 면 색이 섞이고, 각 단 면 가운데는 자기 면 색이 가장 세다', () => {
    const r = makeRenderer();
    const size = 32;
    const cube = solidCube(r, size);
    const filter = new CubeUVFilter(size);
    filter.render(r, cube.texture);
    const px = readRGB(r, filter.target);
    const { width, levels } = cubeUVLayout(size);
    // +X 면(PMREM 배치 0번 칸) 가운데 텍셀
    const at = (lv: (typeof levels)[number]): [number, number, number] => {
      const x = lv.x + Math.floor(lv.size / 2);
      const y = lv.y + Math.floor(lv.size / 2);
      const i = (y * width + x) * 3;
      return [px[i]!, px[i + 1]!, px[i + 2]!];
    };
    const sharp = at(levels[0]!);
    const rough = at(levels[levels.length - 1]!);
    expect(sharp[0]).toBeGreaterThan(0.95);
    expect(sharp[1]).toBeLessThan(0.05);
    // 가장 거친 단(거칠기 1): 여러 면 색이 섞이지만 빨강이 여전히 가장 크다.
    expect(rough[1] + rough[2]).toBeGreaterThan(0.15);
    expect(rough[0]).toBeGreaterThan(rough[1]);
    expect(rough[0]).toBeGreaterThan(rough[2]);
    r.dispose();
  });
});

describe('ReflectionProbe', () => {
  function setup() {
    const r = makeRenderer();
    const scene = new Scene();
    // 프로브 레이어에 넣은 빨간 상자(+X)와, 넣지 않은 초록 상자(−X, 플레이어 차·소품 역할).
    const red = new Mesh(new BoxGeometry(4, 40, 40), new MeshBasicMaterial({ color: 0xff0000 }));
    red.position.set(30, 0, 0);
    // 그리기 수를 면 수로 세려고 절두체 거르기를 끈다(모든 면에서 한 번씩 그려진다).
    red.frustumCulled = false;
    const green = new Mesh(new BoxGeometry(4, 40, 40), new MeshBasicMaterial({ color: 0x00ff00 }));
    green.position.set(-30, 0, 0);
    scene.add(red, green);
    scene.updateMatrixWorld(true);
    const probe = new ReflectionProbe(r, scene, { enabled: true, size: 32, facesPerFrame: 2 });
    probe.addStatic(red);
    return { r, scene, probe, red, green };
  }

  it('프로브 레이어 물체만 비치고, 넣지 않은 물체(플레이어 차 등)는 비치지 않는다', () => {
    const { r, probe } = setup();
    probe.update(new Vector3(0, -0.75, 0));
    const tex = probe.texture!;
    const target = (tex as unknown as { isRenderTargetTexture: boolean }).isRenderTargetTexture ? (probe as unknown as { filter: { target: WebGLRenderTarget } }).filter.target : undefined;
    const px = readRGB(r, target!);
    const { width, levels } = cubeUVLayout(32);
    const lv = levels[0]!;
    const texel = (face: number): [number, number, number] => {
      const col = face % 3;
      const row = face > 2 ? 1 : 0;
      const x = lv.x + col * lv.size + Math.floor(lv.size / 2);
      const y = lv.y + row * lv.size + Math.floor(lv.size / 2);
      const i = (y * width + x) * 3;
      return [px[i]!, px[i + 1]!, px[i + 2]!];
    };
    const plusX = texel(0);
    const minusX = texel(3);
    expect(plusX[0]).toBeGreaterThan(0.9);
    expect(minusX[1]).toBeLessThan(0.05);
    r.dispose();
  });

  it('렌더 대상·그림자맵 자동 갱신·장면 행렬 자동 갱신을 원래대로 돌려 놓고, 그리기 수가 통계에 잡힌다', () => {
    const { r, scene, probe } = setup();
    r.info.autoReset = false;
    r.info.reset();
    const before = r.getRenderTarget();
    probe.update(new Vector3());
    const full = r.info.render.calls;
    r.info.reset();
    probe.update(new Vector3(0.5, 0, 0));
    const partial = r.info.render.calls;
    expect(r.getRenderTarget()).toBe(before);
    expect(r.shadowMap.autoUpdate).toBe(true);
    expect(scene.matrixWorldAutoUpdate).toBe(true);
    // 첫 갱신은 6면 + 거르기, 이어지는 갱신은 2면 + 거르기
    expect(full).toBe(6 + 1);
    expect(partial).toBe(2 + 1);
    expect(PROBE_LAYER).toBeGreaterThan(0);
    r.dispose();
  });

  it('dispose: 띠 복제본의 지오메트리·색인은 내놓고, 원본과 같이 쓰는 정점 버퍼는 지우지 않는다(트랙을 바꿔도 새지 않게)', () => {
    const r = makeRenderer();
    const scene = new Scene();
    // 남북으로 200m 뻗은 도로 띠(색인 있음). 위에서 내려다보면 화면 가운데가 빨갛다.
    const road = new Mesh(new PlaneGeometry(10, 200, 1, 20).rotateX(-Math.PI / 2), new MeshBasicMaterial({ color: 0xff0000 }));
    scene.add(road);
    scene.updateMatrixWorld(true);
    const cam = new PerspectiveCamera(40, 1, 0.1, 500);
    cam.position.set(0, 30, 0);
    cam.lookAt(0, 0, 0);
    const gl = r.getContext();
    const centerRed = (): number => {
      r.setRenderTarget(null);
      r.setClearColor(0x000000, 1);
      r.clear();
      r.render(scene, cam);
      const px = new Uint8Array(4);
      gl.readPixels(32, 32, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
      return px[0]!;
    };
    expect(centerRed()).toBeGreaterThan(200);
    const base = r.info.memory.geometries;
    // three의 info는 차 대역(InstancedMesh)의 자리·색 버퍼를 세지 않는다 → 직접 센다.
    let buffers = 0;
    const create = vi.spyOn(gl, 'createBuffer').mockImplementation(() => {
      buffers++;
      return WebGL2RenderingContext.prototype.createBuffer.call(gl);
    });
    const remove = vi.spyOn(gl, 'deleteBuffer').mockImplementation((b) => {
      buffers--;
      WebGL2RenderingContext.prototype.deleteBuffer.call(gl, b);
    });
    const probe = new ReflectionProbe(r, scene, { enabled: true, size: 32, facesPerFrame: 6 });
    const track = {
      length: 200,
      query(_x: number, _y: number, z: number, q: { s: number; index: number }) {
        q.s = (((z + 100) % 200) + 200) % 200;
        q.index = 0;
        return q;
      },
    };
    probe.addStrips([road], track as never);
    probe.update(new Vector3(0, 0, 0), { s: 100, cars: [{ matrixWorld: new Matrix4(), length: 4.5, width: 2, color: new Color(1, 1, 1) }] });
    expect(r.info.memory.geometries).toBeGreaterThan(base);
    expect(buffers).toBeGreaterThan(0);
    probe.dispose();
    expect(r.info.memory.geometries).toBe(base);
    expect(buffers).toBe(0);
    create.mockRestore();
    remove.mockRestore();
    expect(scene.children).toEqual([road]);
    // 원본 도로는 그대로 그려지고(같이 쓰던 정점 버퍼가 살아 있다), 정점을 고치면 그 버퍼로 올라간다
    // (버퍼를 지웠다 새로 만들면 그리기 상태가 옛 버퍼를 계속 물고 있어 옮긴 도로가 화면에 반영되지 않는다).
    expect(centerRed()).toBeGreaterThan(200);
    road.geometry.translate(60, 0, 0);
    expect(centerRed()).toBeLessThan(50);
    expect(gl.getError()).toBe(gl.NO_ERROR);
    r.dispose();
  });
});
