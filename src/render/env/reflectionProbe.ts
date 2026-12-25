import {
  BoxGeometry,
  BufferAttribute,
  Color,
  CubeCamera,
  Float32BufferAttribute,
  HalfFloatType,
  InstancedMesh,
  LinearFilter,
  LinearMipmapLinearFilter,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  Object3D,
  Sphere,
  Vector3,
  WebGLCubeRenderTarget,
  BufferGeometry,
  type Light,
  type Material,
  type Scene,
  type Texture,
  type WebGLRenderer,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Track, TrackQuery } from '../../sim/track/track';
import { GLOBAL_UNIFORMS, patchMaterial } from '../core/materialPatch';
import { softenHeadlight } from '../core/nearLight';
import type { QualityLevel } from '../core/quality';
import { CubeUVFilter } from './probeFilter';

/**
 * 플레이어 차를 따라다니는 실시간 반사 프로브.
 * - 줄인 장면(하늘·건물·도로·벽·가로등·발광체·다른 차 대역)만 큐브맵 면 1~2개씩 돌아가며 그리고,
 * - 한 번 그리기로 거칠기별 cubeUV(three 반사맵 형식)를 만들어 차 재질 envMap으로 준다.
 * 장면에 넣을 물체는 PROBE_LAYER로 고른다(기본 레이어 0만 있는 물체 = 플레이어 차·입자·작은 소품은 안 비친다).
 * 프레임 마지막(본 렌더 뒤)에 부르면 행렬은 이미 이번 프레임 값이라 모션 블러 기록·그림자맵을 건드리지 않는다.
 */

/** 프로브 카메라만 보는 레이어. 본 카메라는 레이어 0만 보므로 프로브 전용 대역은 화면에 안 나온다. */
export const PROBE_LAYER = 7;

export interface ProbeSettings {
  enabled: boolean;
  /** 큐브맵 면 한 변(px). */
  size: number;
  /** 한 프레임에 새로 그리는 면 수(6 / 이 값 = 전체를 다 도는 프레임 수). */
  facesPerFrame: number;
}

const PROBE_TABLE: Record<QualityLevel, ProbeSettings> = {
  low: { enabled: false, size: 0, facesPerFrame: 0 },
  medium: { enabled: true, size: 128, facesPerFrame: 1 },
  high: { enabled: true, size: 256, facesPerFrame: 2 },
};

/** 품질 단계별 프로브 설정(복사본): 높음 256·면 2개, 중간 128·면 1개, 낮음은 끔(구운 반사맵). */
export function probeSettings(level: QualityLevel): ProbeSettings {
  return { ...PROBE_TABLE[level] };
}

/** 면 번호(three 큐브맵 순서): 0 +X, 1 −X, 2 +Y, 3 −Y, 4 +Z, 5 −Z. 거리가 흐르는 옆면을 위아래보다 먼저. */
const FACE_ORDER: readonly number[] = [0, 1, 4, 5, 2, 3];

/** 면 순환: 프레임마다 정해진 수만큼 다음 면을 준다. */
export class FaceCycle {
  private i = 0;
  private readonly perFrame: number;

  constructor(perFrame: number) {
    this.perFrame = Math.max(1, Math.min(6, Math.round(perFrame)));
  }

  /** 이번 프레임에 그릴 면. all이면 6면 전부(첫 프레임·순간이동)를 주고 순환을 처음으로 돌린다. */
  next(all = false): number[] {
    if (all) {
      this.i = 0;
      return [...FACE_ORDER];
    }
    const out: number[] = [];
    for (let k = 0; k < this.perFrame; k++) {
      out.push(FACE_ORDER[this.i]!);
      this.i = (this.i + 1) % FACE_ORDER.length;
    }
    return out;
  }
}

/**
 * 트랙 띠(도로·벽처럼 트랙 한 바퀴를 덮는 메시)의 삼각형을 진행거리 순으로 정렬하고,
 * 한 바퀴 뒤(+length)를 이어 붙인다: 출발선 이음매를 넘는 구간도 한 범위로 그릴 수 있다.
 */
export function sortStrip(stations: Float32Array, length: number): { order: Uint32Array; keys: Float32Array } {
  const n = stations.length;
  const idx = Array.from({ length: n }, (_, i) => i).sort((a, b) => stations[a]! - stations[b]! || a - b);
  const order = new Uint32Array(n * 2);
  const keys = new Float32Array(n * 2);
  for (let k = 0; k < n; k++) {
    const t = idx[k]!;
    order[k] = t;
    order[k + n] = t;
    keys[k] = stations[t]!;
    keys[k + n] = stations[t]! + length;
  }
  return { order, keys };
}

function lowerBound(keys: Float32Array, v: number): number {
  let lo = 0;
  let hi = keys.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (keys[mid]! < v) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** 진행거리 s 앞뒤 radius 안의 삼각형 범위(정렬된 순서 기준, 삼각형 단위). */
export function stripRange(keys: Float32Array, s: number, radius: number, length: number): { start: number; count: number } {
  const n = keys.length / 2;
  if (radius * 2 >= length) return { start: 0, count: n };
  const lo = (((s - radius) % length) + length) % length;
  const a = lowerBound(keys, lo);
  const b = lowerBound(keys, lo + radius * 2 + 1e-4);
  return { start: a, count: Math.min(n, b - a) };
}

export interface MeshTraits {
  /** 그릴 삼각형 수(인스턴스 포함). */
  triangles: number;
  /** 인스턴스 하나의 대략 지름(m, 인스턴스 배율 포함). */
  size: number;
  /** 빛나는 재질(밤에 켜지는 것 포함: 발광 색이 있으면). */
  emissive: boolean;
  /** 카메라마다 상태를 바꾸는 onBeforeRender가 있다(LOD 등). */
  hooked: boolean;
}

const tmpM = new Matrix4();
const tmpV = new Vector3();
const tmpS = new Vector3();

/** 메시의 프로브 판단용 특징. 메시가 아니면(입자·선) null. */
export function meshTraits(o: Object3D): MeshTraits | null {
  const mesh = o as Mesh;
  if (!mesh.isMesh) return null;
  const g = mesh.geometry;
  const per = (g.index ? g.index.count : (g.getAttribute('position')?.count ?? 0)) / 3;
  const inst = (mesh as InstancedMesh).isInstancedMesh ? (mesh as InstancedMesh).count : 1;
  if (!g.boundingSphere) g.computeBoundingSphere();
  let scale = 1;
  if ((mesh as InstancedMesh).isInstancedMesh) {
    const im = mesh as InstancedMesh;
    const n = Math.min(im.count, 16);
    let sum = 0;
    for (let k = 0; k < n; k++) {
      im.getMatrixAt(Math.floor((k * im.count) / n), tmpM);
      tmpS.setFromMatrixScale(tmpM);
      sum += Math.max(Math.abs(tmpS.x), Math.abs(tmpS.y), Math.abs(tmpS.z));
    }
    scale = n > 0 ? sum / n : 1;
  }
  mesh.getWorldScale(tmpS);
  scale *= Math.max(Math.abs(tmpS.x), Math.abs(tmpS.y), Math.abs(tmpS.z));
  const mats = (Array.isArray(mesh.material) ? mesh.material : [mesh.material]) as Material[];
  const emissive = mats.some((m) => {
    const e = (m as MeshStandardMaterial).emissive;
    return !!e && e.getHex() !== 0;
  });
  return {
    triangles: per * inst,
    size: (g.boundingSphere?.radius ?? 0) * 2 * scale,
    emissive,
    hooked: mesh.onBeforeRender !== Object3D.prototype.onBeforeRender,
  };
}

/** 프로브에 넣을 만한가: 너무 무겁지 않고(지형 등), 카메라 의존 갱신이 없고, 크거나 빛나는 것. */
const MAX_TRIANGLES = 40_000;
const MIN_SIZE = 5;
export function probeWorthy(t: MeshTraits): boolean {
  if (t.hooked || t.triangles > MAX_TRIANGLES) return false;
  return t.emissive || t.size >= MIN_SIZE;
}

/** 반사에 비칠 다른 차(대역 상자로 그린다). */
export interface ProbeCar {
  readonly matrixWorld: Matrix4;
  readonly length: number;
  readonly width: number;
  readonly color: Color;
  /** 지금은 비치지 않는다(반투명해진 차). */
  readonly hidden?: boolean;
}

export interface ProbeUpdate {
  /** 플레이어의 트랙 진행거리(m). 도로·벽 띠는 이 앞뒤만 그린다. */
  s?: number;
  /** 월드 태양 방향(태양 쪽 안개 물듦을 면마다 맞춘다). */
  sunDir?: Vector3;
  cars?: readonly ProbeCar[];
  /** 0~1: 다른 차 미등·전조등(밤). */
  carLights?: number;
}

/** 프로브 중심 높이(차 바닥 기준, m): 차체 가운데쯤. */
const CENTER_HEIGHT = 0.75;
/** 이만큼(m) 한 번에 옮겨지면 순간이동으로 보고 6면을 다 새로 그린다. */
const JUMP = 30;
/** 트랙 띠를 그리는 앞뒤 거리(m). */
const STRIP_RADIUS = 220;
const MAX_CARS = 16;

interface Strip {
  mesh: Mesh;
  keys: Float32Array;
  length: number;
  inverse: Matrix4;
}

/** 다른 차 대역: 아래 차체 + 캐빈 + 앞뒤 등(발광 색은 aGlow). 폭·길이 1, 높이는 실제 m. */
function proxyGeometry(): BufferGeometry {
  const part = (w: number, h: number, d: number, x: number, y: number, z: number, glow: readonly [number, number, number]): BufferGeometry => {
    const g = new BoxGeometry(w, h, d).translate(x, y, z);
    g.deleteAttribute('uv');
    const n = g.getAttribute('position').count;
    const a = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) a.set(glow, i * 3);
    g.setAttribute('aGlow', new Float32BufferAttribute(a, 3));
    return g;
  };
  const merged = mergeGeometries([
    part(1, 0.72, 1, 0, 0.5, 0, [0, 0, 0]),
    part(0.78, 0.4, 0.46, 0, 1.06, -0.04, [0, 0, 0]),
    part(0.9, 0.08, 0.02, 0, 0.68, -0.505, [1, 0.04, 0.02]),
    part(0.86, 0.08, 0.02, 0, 0.64, 0.505, [1, 0.95, 0.85]),
  ]);
  if (!merged) throw new Error('reflectionProbe: 차 대역 지오메트리 병합 실패');
  return merged;
}

export class ReflectionProbe {
  readonly settings: ProbeSettings;
  private readonly renderer: WebGLRenderer;
  private readonly scene: Scene;
  private readonly cube?: WebGLCubeRenderTarget;
  private readonly camera?: CubeCamera;
  private readonly faceCams: Object3D[] = [];
  private readonly filter?: CubeUVFilter;
  private readonly cycle: FaceCycle;
  private readonly strips: Strip[] = [];
  private readonly last = new Vector3();
  private has = false;
  private forceAll = true;
  private frame = 0;
  private readonly owned: Object3D[] = [];
  private readonly proxies?: InstancedMesh;
  private readonly proxyGlow = { value: 0 };
  private readonly fogDir = new Vector3();

  constructor(renderer: WebGLRenderer, scene: Scene, settings: ProbeSettings, far = 1500) {
    this.renderer = renderer;
    this.scene = scene;
    this.settings = settings;
    this.cycle = new FaceCycle(settings.facesPerFrame || 1);
    if (!settings.enabled) return;
    this.cube = new WebGLCubeRenderTarget(settings.size, {
      type: HalfFloatType,
      generateMipmaps: true,
      minFilter: LinearMipmapLinearFilter,
      magFilter: LinearFilter,
    });
    this.cube.texture.name = 'ReflectionProbe.cube';
    this.camera = new CubeCamera(0.1, far, this.cube);
    this.camera.coordinateSystem = renderer.coordinateSystem;
    this.camera.updateCoordinateSystem();
    // 여섯 면 카메라는 CubeCamera의 layers 객체를 같이 쓴다.
    this.camera.layers.set(PROBE_LAYER);
    this.faceCams.push(...this.camera.children);
    this.filter = new CubeUVFilter(settings.size);
    // 차 재질은 아직 그리지 않은 이 반사맵으로 셰이더를 짓고 첫 장을 그린다(Game.openProbe): 빈 그림이라도 있어야 한다.
    renderer.initRenderTarget(this.filter.target);

    // 바로 앞차의 대역이 내 전조등에 타면 그 빛이 내 차 윤곽에 비쳐 빛난다 → 차 재질과 같이 누른다.
    const mat = patchMaterial(softenHeadlight(new MeshStandardMaterial({ roughness: 0.32, metalness: 0.35 })), {
      key: 'apex-probe-car',
      uniforms: { uGlow: this.proxyGlow },
      vertexHeader: 'attribute vec3 aGlow;\nvarying vec3 vGlow;',
      vertexAfter: [['#include <begin_vertex>', 'vGlow = aGlow;']],
      fragmentHeader: 'varying vec3 vGlow;\nuniform float uGlow;',
      fragmentAfter: [['#include <emissivemap_fragment>', 'totalEmissiveRadiance += vGlow * uGlow;']],
    });
    this.proxies = new InstancedMesh(proxyGeometry(), mat, MAX_CARS);
    this.proxies.name = 'probe:cars';
    this.proxies.count = 0;
    this.proxies.frustumCulled = false;
    this.proxies.layers.set(PROBE_LAYER);
    this.proxies.setColorAt(0, new Color(1, 1, 1));
    scene.add(this.proxies);
    this.owned.push(this.proxies);
  }

  /** 한 번이라도 6면을 다 그렸나(그 전에는 차에 주지 않는다). */
  get ready(): boolean {
    return this.has;
  }

  /** 재질 envMap으로 줄 cubeUV 반사맵. 꺼져 있으면 null(장면 기본 반사맵을 쓴다). */
  get texture(): Texture | null {
    return this.filter?.texture ?? null;
  }

  /** 이 물체 하나(자식 제외)를 프로브에 비친다(하늘 등). */
  addStatic(o: Object3D): void {
    o.layers.enable(PROBE_LAYER);
  }

  /**
   * root 아래에서 크거나 빛나는 메시만 골라 프로브에 비친다. 고른 수를 돌려준다.
   * `userData.probeWorthy`(참·거짓)가 있으면 그대로 따른다 — 구역으로 나눈 장식(scenery/tiles.ts)은 원본 기준 선택을 물려받는다.
   */
  addScenery(root: Object3D): number {
    let n = 0;
    root.traverse((o) => {
      const t = meshTraits(o);
      const forced = o.userData['probeWorthy'];
      if (t && (typeof forced === 'boolean' ? forced : probeWorthy(t))) {
        o.layers.enable(PROBE_LAYER);
        n++;
      }
    });
    return n;
  }

  /**
   * 트랙 한 바퀴를 덮는 띠 메시(도로·런오프·연석·벽·펜스): 삼각형을 진행거리 순으로 다시 늘어놓은 프로브 전용 복제본을 만든다.
   * 정점 버퍼는 원본과 같이 쓰고(GPU 메모리 추가 없음), 그릴 때는 차 앞뒤 구간만 그린다.
   */
  addStrips(meshes: readonly Mesh[], track: Pick<Track, 'length' | 'query'>): void {
    if (!this.settings.enabled) return;
    const q = {} as TrackQuery;
    const a = new Vector3();
    const b = new Vector3();
    const c = new Vector3();
    for (const src of meshes) {
      const g = src.geometry;
      if (!g.index || Array.isArray(src.material)) continue;
      src.updateWorldMatrix(true, false);
      const idx = g.index.array;
      const pos = g.getAttribute('position');
      const tris = idx.length / 3;
      const stations = new Float32Array(tris);
      let hint = -1;
      for (let t = 0; t < tris; t++) {
        a.fromBufferAttribute(pos, idx[t * 3]!);
        b.fromBufferAttribute(pos, idx[t * 3 + 1]!);
        c.fromBufferAttribute(pos, idx[t * 3 + 2]!);
        a.add(b).add(c).multiplyScalar(1 / 3).applyMatrix4(src.matrixWorld);
        track.query(a.x, a.y, a.z, q, hint);
        hint = q.index;
        stations[t] = q.s;
      }
      const { order, keys } = sortStrip(stations, track.length);
      const index = new Uint32Array(order.length * 3);
      for (let k = 0; k < order.length; k++) {
        const t = order[k]!;
        index[k * 3] = idx[t * 3]!;
        index[k * 3 + 1] = idx[t * 3 + 1]!;
        index[k * 3 + 2] = idx[t * 3 + 2]!;
      }
      const geo = new BufferGeometry();
      for (const [name, attr] of Object.entries(g.attributes)) geo.setAttribute(name, attr);
      geo.setIndex(new BufferAttribute(index, 1));
      geo.boundingSphere = new Sphere(new Vector3(), STRIP_RADIUS * 1.2);
      geo.setDrawRange(0, 0);
      const mesh = new Mesh(geo, src.material);
      mesh.name = `probe:${src.name || 'strip'}`;
      mesh.matrixAutoUpdate = false;
      mesh.matrix.copy(src.matrixWorld);
      mesh.receiveShadow = src.receiveShadow;
      mesh.castShadow = false;
      mesh.layers.set(PROBE_LAYER);
      this.scene.add(mesh);
      mesh.updateMatrixWorld(true);
      this.owned.push(mesh);
      this.strips.push({ mesh, keys, length: track.length, inverse: new Matrix4().copy(src.matrixWorld).invert() });
    }
  }

  /** 다음 갱신에서 6면을 모두 새로 그린다(시간대·날씨가 바뀌었을 때 등). */
  invalidate(): void {
    this.forceAll = true;
  }

  /**
   * 본 렌더 뒤에 매 프레임 부른다. carPosition은 차 바닥(루트) 위치.
   * 렌더 대상·그림자맵 자동 갱신·장면 행렬 자동 갱신·안개 태양 방향을 원래대로 돌려 놓는다.
   */
  update(carPosition: Vector3, opts: ProbeUpdate = {}): void {
    const cube = this.cube;
    const camera = this.camera;
    const filter = this.filter;
    if (!cube || !camera || !filter) return;
    const r = this.renderer;
    const center = tmpV.copy(carPosition);
    center.y += CENTER_HEIGHT;
    const jumped = !this.has || center.distanceTo(this.last) > JUMP;
    const faces = this.cycle.next(this.forceAll || jumped);
    if (this.forceAll || jumped || this.frame % 60 === 0) this.syncLights();
    this.forceAll = false;
    this.has = true;
    this.frame++;
    this.last.copy(center);
    camera.position.copy(center);
    camera.updateMatrixWorld(true);

    if (opts.s !== undefined) {
      for (const st of this.strips) {
        const range = stripRange(st.keys, opts.s, STRIP_RADIUS, st.length);
        const geo = st.mesh.geometry;
        geo.setDrawRange(range.start * 3, range.count * 3);
        geo.boundingSphere!.center.copy(center).applyMatrix4(st.inverse);
      }
    }
    this.updateCars(opts.cars ?? [], opts.carLights ?? 0);

    const prevTarget = r.getRenderTarget();
    const prevFace = r.getActiveCubeFace();
    const prevMip = r.getActiveMipmapLevel();
    const shadowAuto = r.shadowMap.autoUpdate;
    const sceneAuto = this.scene.matrixWorldAutoUpdate;
    const fog = GLOBAL_UNIFORMS.uFogSunDirView.value;
    this.fogDir.copy(fog);
    // 본 렌더에서 이미 그림자맵·행렬을 이번 프레임 값으로 맞췄다: 다시 계산하지 않는다(그림자맵이 프로브 카메라 기준으로 바뀌지 않게).
    r.shadowMap.autoUpdate = false;
    this.scene.matrixWorldAutoUpdate = false;
    const tex = cube.texture;
    const mips = tex.generateMipmaps;
    try {
      for (let k = 0; k < faces.length; k++) {
        tex.generateMipmaps = mips && k === faces.length - 1;
        const cam = this.faceCams[faces[k]!] as CubeCamera['children'][number] & { matrixWorldInverse: Matrix4 };
        if (opts.sunDir) fog.copy(opts.sunDir).transformDirection(cam.matrixWorldInverse);
        r.setRenderTarget(cube, faces[k]!);
        r.clear(true, true, false);
        r.render(this.scene, cam as never);
      }
    } finally {
      tex.generateMipmaps = mips;
      fog.copy(this.fogDir);
      r.shadowMap.autoUpdate = shadowAuto;
      this.scene.matrixWorldAutoUpdate = sceneAuto;
      r.setRenderTarget(prevTarget, prevFace, prevMip);
    }
    filter.render(r, tex);
  }

  /** 프로브가 본 카메라와 같은 광원 구성을 갖게 한다(다르면 재질마다 셰이더를 바꿔 끼우느라 느려진다). */
  private syncLights(): void {
    this.scene.traverse((o) => {
      if ((o as Light).isLight) o.layers.enable(PROBE_LAYER);
    });
  }

  private updateCars(cars: readonly ProbeCar[], lights: number): void {
    const m = this.proxies;
    if (!m) return;
    let n = 0;
    for (const c of cars) {
      if (c.hidden || n === MAX_CARS) continue;
      tmpM.makeScale(c.width, 1, c.length).premultiply(c.matrixWorld);
      m.setMatrixAt(n, tmpM);
      m.setColorAt(n++, c.color);
    }
    m.count = n;
    m.instanceMatrix.needsUpdate = true;
    if (m.instanceColor) m.instanceColor.needsUpdate = true;
    this.proxyGlow.value = lights * 6;
  }

  dispose(): void {
    for (const o of this.owned) {
      o.removeFromParent();
      const mesh = o as Mesh;
      if (mesh === this.proxies) {
        this.proxies.dispose(); // 자리·색 버퍼
        mesh.geometry.dispose();
        (mesh.material as Material).dispose();
      } else {
        // 띠 복제본은 원본과 정점 버퍼를 같이 쓴다: 같이 쓰는 속성을 먼저 떼고 버려야 원본 버퍼는 남기고
        // 자기 색인 버퍼·그리기 상태만 내놓는다(트랙을 바꿀 때마다 새지 않게).
        const g = mesh.geometry;
        for (const name of Object.keys(g.attributes)) g.deleteAttribute(name);
        g.dispose();
      }
    }
    this.cube?.dispose();
    this.filter?.dispose();
  }
}
