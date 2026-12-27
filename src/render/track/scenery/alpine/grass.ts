import {
  BufferGeometry,
  Float32BufferAttribute,
  FloatType,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  LinearFilter,
  LinearMipmapLinearFilter,
  Mesh,
  MeshStandardMaterial,
  NearestFilter,
  NoColorSpace,
  OrthographicCamera,
  RedFormat,
  RepeatWrapping,
  Scene,
  ShaderMaterial,
  Sphere,
  Texture,
  Vector3,
  Vector4,
  WebGLRenderTarget,
  type WebGLRenderer,
} from 'three';
import { CURB_WIDTH } from '../../../../sim/track/surfaces';
import type { Track } from '../../../../sim/track/track';
import { patchMaterial } from '../../../core/materialPatch';
import { MEADOW, type GroundUniforms } from './ground';
import { shadedSunBegin } from '../land/shadedSun';
import type { Apron } from '../venue';
import { ALPS_META, alpsUrl } from './meta';

/**
 * 카메라 앞을 따라오는 풀밭 한 묶음. 칸(0.5m)마다 풀 한 포기를 돌려쓰되, 어느 칸에 무엇이 서는지는 세계 자리로만 정해
 * 카메라가 움직여도 같은 자리의 풀은 같은 풀이다. 높이와 금지 구역은 땅을 위에서 한 번 그려 얻는다.
 */
export const GRASS = {
  /** 한 변의 칸 수와 칸 크기(m). */
  cells: 256,
  cell: 0.5,
  /** 포기의 폭(m, 가까이에서). */
  width: 0.5,
  /** 이 거리까지는 온 키, 다음부터 줄어 far에서 사라진다(m). */
  full: 46,
  far: 80,
  /** 풀밭 가운데를 카메라에서 앞으로 이만큼(m). */
  ahead: 50,
} as const;

/** 칸 번호(가로·세로)를 고르게 섞은 차례: 앞에서부터 일부만 그려도 빈 줄이 생기지 않는다. */
export function grassCells(): Uint8Array {
  const n = GRASS.cells * GRASS.cells;
  const out = new Uint8Array(n * 2);
  // 홀수 배 + 더하기는 2의 거듭제곱 안에서 자리만 바꾼다.
  for (let k = 0; k < n; k++) {
    let id = Math.imul(k, 0x9e3b) + 0x3c6f;
    id = (id ^ ((id & 0xffff) >>> 7)) & 0xffff;
    id = Math.imul(id, 0x6255) & 0xffff;
    out[k * 2] = id & 255;
    out[k * 2 + 1] = id >>> 8;
  }
  return out;
}

/** 풀이 서면 안 되는 바닥: 도로 + 연석 + 포기 반 폭, 그리고 floors(벽에서 바깥으로 — 관중석·피트 자리). */
export function pavedGeometry(track: Track, floors: readonly Apron[] = []): BufferGeometry {
  const pos: number[] = [];
  const index: number[] = [];
  for (let r = 0; r <= track.count; r++) {
    const k = r % track.count;
    for (const side of [1, -1]) {
      const curb = (side > 0 ? track.curbLeft : track.curbRight)[k] ? CURB_WIDTH : 0;
      const d = (track.halfWidth[k]! + curb + GRASS.width / 2 + 0.2) * side;
      pos.push(track.px[k]! + track.lx[k]! * d, track.py[k]!, track.pz[k]! + track.lz[k]! * d);
    }
    if (r < track.count) index.push(r * 2, r * 2 + 1, r * 2 + 2, r * 2 + 2, r * 2 + 1, r * 2 + 3);
  }
  for (const f of floors) {
    const from = pos.length / 3;
    const count = (f.index1 - f.index0 + track.count) % track.count;
    for (let r = 0; r <= count; r++) {
      const k = (f.index0 + r) % track.count;
      for (const out of [0.3, f.depth]) {
        const d = ((f.side > 0 ? track.wallLeft : track.wallRight)[k]! + out) * f.side;
        pos.push(track.px[k]! + track.lx[k]! * d, track.py[k]!, track.pz[k]! + track.lz[k]! * d);
      }
      const q = from + r * 2;
      if (r < count) index.push(q, q + 1, q + 2, q + 2, q + 1, q + 3);
    }
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(pos, 3));
  g.setIndex(index);
  return g;
}

/** 높이 지도의 값: 0 = 풀 없음, 양수 = 높이 + LIFT(풀밭), 음수 = −(높이 + LIFT)(깎아 둔 갓길). */
const LIFT = 2000;

/** 땅·갓길·도로를 위에서 내려다보고 1m마다 높이를 적는다. */
function bakeField(renderer: WebGLRenderer, ground: readonly Mesh[], verge: Mesh, track: Track, floors: readonly Apron[]): WebGLRenderTarget {
  const { x0, z0, size } = ALPS_META.ground;
  const target = new WebGLRenderTarget(size, size, { type: FloatType, format: RedFormat, minFilter: NearestFilter, magFilter: NearestFilter, depthBuffer: false, generateMipmaps: false });
  const paint = (value: string): ShaderMaterial => new ShaderMaterial({
    vertexShader: 'varying float vY;\nvoid main() { vec4 w = modelMatrix * vec4(position, 1.0); vY = w.y; gl_Position = projectionMatrix * viewMatrix * w; }',
    fragmentShader: `varying float vY;\nvoid main() { gl_FragColor = vec4(${value}, 0.0, 0.0, 1.0); }`,
    depthTest: false,
    depthWrite: false,
  });
  const field = paint(`vY + ${LIFT.toFixed(1)}`);
  const mown = paint(`-(vY + ${LIFT.toFixed(1)})`);
  const none = paint('0.0');
  const paved = pavedGeometry(track, floors);
  const scene = new Scene();
  const add = (g: BufferGeometry, m: ShaderMaterial, order: number, from?: Mesh): void => {
    m.side = 2;
    const mesh = new Mesh(g, m);
    if (from) mesh.matrixWorld.copy(from.matrixWorld);
    mesh.matrixAutoUpdate = false;
    mesh.matrixWorldAutoUpdate = false;
    mesh.frustumCulled = false;
    mesh.renderOrder = order;
    scene.add(mesh);
  };
  for (const m of ground) add(m.geometry, field, 0, m);
  add(verge.geometry, mown, 1, verge);
  add(paved, none, 2);
  // 위에서 내려다보면 오른쪽이 −x라 좌우를 뒤집는다 → 텍스처의 (0, 0)이 (x0, z0).
  const cam = new OrthographicCamera(size / 2, -size / 2, size / 2, -size / 2, 1, 6000);
  cam.up.set(0, 0, 1);
  cam.position.set(x0 + size / 2, 4000, z0 + size / 2);
  cam.lookAt(x0 + size / 2, 0, z0 + size / 2);
  cam.updateMatrixWorld();
  const before = renderer.getRenderTarget();
  const tone = renderer.toneMapping;
  const auto = renderer.shadowMap.autoUpdate;
  renderer.shadowMap.autoUpdate = false;
  renderer.setRenderTarget(target);
  renderer.render(scene, cam);
  renderer.setRenderTarget(before);
  renderer.shadowMap.autoUpdate = auto;
  renderer.toneMapping = tone;
  for (const d of [field, mown, none, paved]) d.dispose();
  return target;
}

const VERTEX = MEADOW + /* glsl */ `
attribute vec2 aCell;
uniform sampler2D grassField;
uniform sampler2D groundColor;
uniform sampler2D groundKind;
uniform vec3 groundBox;
uniform vec4 uGrassAt;
varying vec3 vBlade;
varying vec4 vRoot;
vec3 gUp;
vec4 cellHash(vec2 p) {
  vec4 q = fract(vec4(p.xyxy) * vec4(0.1031, 0.1030, 0.0973, 0.1099));
  q += dot(q, q.wzxy + 33.33);
  return fract((q.xxyz + q.yzzw) * q.zywx);
}
vec3 growGrass() {
  const float N = ${GRASS.cells.toFixed(1)};
  vec2 cell = aCell + N * floor((uGrassAt.xy / ${GRASS.cell.toFixed(2)} - aCell) / N + 0.5);
  vec4 h = cellHash(cell + 4096.0);
  vec2 at = (cell + h.xy) * ${GRASS.cell.toFixed(2)};
  vec2 off = at - uGrassAt.zw;
  float d = length(off);
  gUp = vec3(0.0, 1.0, 0.0);
  vBlade = vec3(0.0);
  vRoot = vec4(0.0);
  // 멀수록 성기게(대신 넓게) — 눈 오는 날은 눈 위로 솟은 몇 포기만.
  float keep = mix(1.0, 0.45, smoothstep(14.0, 60.0, d)) * mix(1.0, 0.16 * smoothstep(0.45, 0.95, 0.5 + 0.5 * sin(at.x * 0.13 + 2.0 * sin(at.y * 0.11))), uSnow);
  float tall = 1.0 - smoothstep(${GRASS.full.toFixed(1)}, ${GRASS.far.toFixed(1)}, d);
  if (tall <= 0.0 || h.z > keep) return vec3(0.0, -9999.0, 0.0);
  vec2 g = at - groundBox.xy - 0.5;
  if (min(g.x, g.y) < 0.0 || max(g.x, g.y) > groundBox.z - 2.0) return vec3(0.0, -9999.0, 0.0);
  ivec2 i = ivec2(g);
  vec2 f = fract(g);
  float a = texelFetch(grassField, i, 0).r;
  float b = texelFetch(grassField, i + ivec2(1, 0), 0).r;
  float c = texelFetch(grassField, i + ivec2(0, 1), 0).r;
  float e = texelFetch(grassField, i + ivec2(1, 1), 0).r;
  if (a * b * c * e == 0.0) return vec3(0.0, -9999.0, 0.0);
  float mown = step(a + b + c + e, 0.0);
  a = abs(a); b = abs(b); c = abs(c); e = abs(e);
  vec2 uv = (at - groundBox.xy) / groundBox.z;
  vec4 kind = textureLod(groundKind, uv, 0.0);
  tall *= (1.0 - smoothstep(0.08, 0.3, kind.r)) * (1.0 - 0.85 * smoothstep(0.1, 0.6, kind.g));
  if (tall < 0.05) return vec3(0.0, -9999.0, 0.0);
  float dx = mix(b - a, e - c, f.y);
  float dz = mix(c - a, e - b, f.x);
  gUp = normalize(vec3(-dx, 1.0, -dz));
  float y = mix(mix(a, b, f.x), mix(c, e, f.x), f.y) - ${LIFT.toFixed(1)};
  float turn = (h.w - 0.5) * 1.3;
  vec2 to = d > 0.01 ? -off / d : vec2(0.0, 1.0);
  to = vec2(to.x * cos(turn) - to.y * sin(turn), to.x * sin(turn) + to.y * cos(turn));
  vec3 right = vec3(to.y, 0.0, -to.x);
  // 비탈에서는 발치가 땅을 따라 기운다.
  right.y = dot(right.xz, vec2(dx, dz));
  float wide = ${GRASS.width.toFixed(2)} * (1.0 + 0.8 * smoothstep(14.0, 60.0, d)) * mix(1.0, 0.42, uSnow);
  // 깎은 갓길에도 드문드문 큰 포기가 남는다.
  float wild = fract(h.w * 7.7);
  tall *= mix(0.30 + 0.24 * wild, mix(0.15, 0.34, step(0.88, wild)), mown);
  // 눈 오는 날은 포기의 위쪽(한 올씩 갈라진 잎 끝)만 눈 위로 길게 나온다.
  vBlade = vec3(position.x + 0.5, mix(0.52 * uSnow, 1.0, position.y), h.w);
  tall *= 1.0 + 0.5 * uSnow;
  vRoot = vec4(meadow(textureLod(groundColor, uv, 1.0).rgb), kind.a);
  vec3 p = vec3(at.x, y - 0.02, at.y) + right * position.x * wide + vec3(0.0, position.y * tall, 0.0);
  float gust = sin(uTime * 1.7 + at.x * 0.21 + at.y * 0.13) * 0.6 + sin(uTime * 3.7 + h.w * 40.0) * 0.4;
  p.xz += vec2(0.8, 0.6) * gust * 0.12 * tall * position.y;
  return p;
}
`;

const FRAGMENT = /* glsl */ `
uniform sampler2D grassMap;
varying vec3 vBlade;
varying vec4 vRoot;
`;

const COLOR = /* glsl */ `
{
  vec4 g = texture2D(grassMap, vec2(vBlade.x * mix(0.3, 0.13, uSnow) + vBlade.z, vBlade.y));
  // 띠의 옆 끝은 위로 갈수록 좁혀 네모난 가장자리를 숨긴다.
  float side = smoothstep(0.5, 0.28, abs(vBlade.x - 0.5) + vBlade.y * 0.12);
  float mip = max(0.0, log2(max(length(dFdx(vBlade.xy * vec2(307.0, 256.0))), length(dFdy(vBlade.xy * vec2(307.0, 256.0))))));
  // 눈에 묻힌 밑동은 가운데가 낮은 둥근 금으로 끊긴다(일자로 잘린 띠로 보이지 않게).
  float bank = 0.54 + 1.5 * (vBlade.x - 0.5) * (vBlade.x - 0.5) + 0.05 * sin(vBlade.x * 23.0 + vBlade.z * 40.0);
  side *= mix(1.0, smoothstep(bank - 0.02, bank + 0.03, vBlade.y), uSnow);
  diffuseColor.a = g.a * side * (1.0 + 0.22 * mip);
  vec3 tone = g.rgb * 2.55;
  // 발치는 땅과 같은 색에서 시작해 위로 갈수록 풀잎의 결이 산다.
  vec3 blade = vRoot.rgb * mix(vec3(0.9), tone, 0.75) * mix(0.75, 1.5, vBlade.y);
  blade *= 1.0 - 0.32 * uWetness;
  vec3 straw = vec3(0.30, 0.25, 0.17) * mix(vec3(1.0), tone, 0.6);
  diffuseColor.rgb = mix(blade, straw, uSnow);
}
`;

export function createGrassMaterial(ground: GroundUniforms): { material: MeshStandardMaterial; uniforms: { grassField: { value: Texture | null }; grassMap: { value: Texture | null }; uGrassAt: { value: Vector4 } } } {
  const uniforms = { grassField: { value: null as Texture | null }, grassMap: { value: null as Texture | null }, uGrassAt: { value: new Vector4() } };
  const material = patchMaterial(new MeshStandardMaterial({ roughness: 1, metalness: 0, alphaTest: 0.5, alphaToCoverage: true }), {
    key: 'alps-grass',
    uniforms: { ...ground, ...uniforms },
    vertexHeader: VERTEX,
    vertexAfter: [
      ['#include <beginnormal_vertex>', 'vec3 gAt = growGrass();\nobjectNormal = gUp;'],
      ['#include <begin_vertex>', 'transformed = gAt;'],
    ],
    fragmentHeader: FRAGMENT,
    fragmentAfter: [
      ['#include <color_fragment>', COLOR],
      ['#include <aomap_fragment>', 'reflectedLight.indirectSpecular *= 0.2;\nreflectedLight.directSpecular *= 0.2;'],
    ],
    fragmentReplace: [['#include <lights_fragment_begin>', shadedSunBegin('vRoot.a')]],
  });
  // 시험이 풀밭의 가운데를 옮겨 보는 손잡이.
  material.userData['grass'] = uniforms;
  return { material, uniforms };
}

export class Grass {
  readonly mesh: Mesh;
  private readonly uniforms: ReturnType<typeof createGrassMaterial>['uniforms'];
  readonly material: MeshStandardMaterial;
  private field?: WebGLRenderTarget;
  private map?: Texture;
  private dead = false;

  /** share: 풀의 양(0~1). */
  constructor(ground: GroundUniforms, share: number) {
    const made = createGrassMaterial(ground);
    this.material = made.material;
    this.uniforms = made.uniforms;
    const g = new InstancedBufferGeometry();
    g.setAttribute('position', new Float32BufferAttribute([-0.5, 0, 0, 0.5, 0, 0, -0.5, 1, 0, 0.5, 1, 0], 3));
    g.setAttribute('normal', new Float32BufferAttribute([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0], 3));
    g.setIndex([0, 1, 2, 2, 1, 3]);
    g.setAttribute('aCell', new InstancedBufferAttribute(grassCells(), 2));
    g.instanceCount = Math.round(GRASS.cells * GRASS.cells * share);
    g.boundingSphere = new Sphere(new Vector3(), 1e6);
    this.mesh = new Mesh(g, this.material);
    this.mesh.name = 'grass';
    this.mesh.frustumCulled = false;
    this.mesh.matrixAutoUpdate = false;
    this.mesh.receiveShadow = true;
    this.mesh.renderOrder = 0.6;
    this.mesh.userData['probeWorthy'] = false;
    const to = new Vector3();
    this.mesh.onBeforeRender = (_r, _s, camera) => {
      const at = camera.matrixWorld.elements;
      to.set(-at[8]!, 0, -at[10]!).normalize().multiplyScalar(GRASS.ahead);
      this.uniforms.uGrassAt.value.set(at[12]! + to.x, at[14]! + to.z, at[12]!, at[14]!);
    };
  }

  async load(signal?: AbortSignal): Promise<void> {
    const res = await fetch(alpsUrl('grass.webp'), { signal });
    if (!res.ok) throw new Error(`grass.webp: ${res.status}`);
    const t = new Texture(await createImageBitmap(await res.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none', imageOrientation: 'flipY' }));
    t.flipY = false;
    t.colorSpace = NoColorSpace;
    t.wrapS = RepeatWrapping;
    t.magFilter = LinearFilter;
    t.minFilter = LinearMipmapLinearFilter;
    t.anisotropy = 2;
    t.needsUpdate = true;
    this.map = t;
    this.uniforms.grassMap.value = t;
    if (this.dead) t.dispose();
  }

  /** 땅이 붙은 뒤 한 번: 높이 지도를 그린다. */
  plant(renderer: WebGLRenderer, ground: readonly Mesh[], verge: Mesh, track: Track, floors: readonly Apron[]): void {
    this.field = bakeField(renderer, ground, verge, track, floors);
    this.uniforms.grassField.value = this.field.texture;
  }

  dispose(): void {
    this.dead = true;
    this.field?.dispose();
    this.map?.dispose();
    this.mesh.geometry.dispose();
    this.material.dispose();
  }
}
