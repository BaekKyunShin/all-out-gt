import {
  BufferAttribute,
  BufferGeometry,
  CompressedTexture,
  DataArrayTexture,
  DataTexture,
  LinearFilter,
  LinearMipmapLinearFilter,
  MeshStandardMaterial,
  NoColorSpace,
  RepeatWrapping,
  RGB_S3TC_DXT1_Format,
  RGBAFormat,
  ShaderChunk,
  Sphere,
  SRGBColorSpace,
  UnsignedByteType,
  Vector3,
  type CompressedPixelFormat,
  type Texture,
  type WebGLRenderer,
} from 'three';
import type { TimeOfDay } from '../../../../data/conditions';
import { patchMaterial } from '../../../core/materialPatch';
import { pixels } from './atlas';
import { AtlasPool } from './atlasPool';
import { ALPS_META, alpsUrl, type AlpsMesh } from './meta';

/** 결 텍스처의 층(scripts/assets/alps/detail.mjs의 차례). */
export const DETAIL = { grass: 0, field: 1, forest: 2, rock: 3 } as const;
const DETAIL_SIZE = 512;
const SUN_CHANNEL: Record<TimeOfDay, number> = { day: 0, sunset: 1, night: 2 };

/** 해(방향광)에만 곱하는 그늘을 끼운 three 조명 조각: 전조등·투광등은 산 그늘 속에서도 그대로다. */
export function shadedSunBegin(shade: string): string {
  const call = 'getDirectionalLightInfo( directionalLight, directLight );';
  const chunk = ShaderChunk.lights_fragment_begin;
  if (!chunk.includes(call)) throw new Error('shadedSunBegin: 방향광 계산을 찾지 못함');
  return chunk.replace(call, `${call}\n\t\tdirectLight.color *= ${shade};`);
}

/** 굽는 꼭짓점(16바이트: u16 x·y·z·빈칸, i16 노멀 × 4) → 네모 칸마다 지오메트리. */
export function groundGeometries(bytes: Uint8Array, index: Uint32Array, m: AlpsMesh): BufferGeometry[] {
  const n = m.vertexCount;
  const u16 = new Uint16Array(bytes.buffer, bytes.byteOffset, n * 8);
  const i16 = new Int16Array(bytes.buffer, bytes.byteOffset, n * 8);
  const position = new Uint16Array(n * 4);
  const normal = new Int16Array(n * 4);
  for (let k = 0; k < n; k++) {
    for (let c = 0; c < 3; c++) {
      position[k * 4 + c] = u16[k * 8 + c]!;
      normal[k * 4 + c] = i16[k * 8 + 4 + c]!;
    }
  }
  const p = new BufferAttribute(position, 4);
  const q = new BufferAttribute(normal, 4, true);
  const ix = new BufferAttribute(index, 1);
  return m.groups.map((g) => {
    const geo = new BufferGeometry();
    geo.setAttribute('position', p);
    geo.setAttribute('normal', q);
    geo.setIndex(ix);
    geo.setDrawRange(g[0]!, g[1]!);
    // 상자는 세계 좌표로 구워 두었다 → 메시 좌표로.
    const lo = new Vector3(g[2], g[3], g[4]);
    const hi = new Vector3(g[5], g[6], g[7]);
    const local = (v: Vector3): Vector3 => v.set((v.x - m.origin[0]!) / m.scale[0]!, (v.y - m.origin[1]!) / m.scale[1]!, (v.z - m.origin[2]!) / m.scale[2]!);
    local(lo);
    local(hi);
    // 높이 배율이 작아 상자째 재면 공이 커진다 → 세계 크기로 재고 가장 큰 배율(1)로 쓴다.
    const r = Math.hypot(g[5]! - g[2]!, g[6]! - g[3]!, g[7]! - g[4]!) / 2;
    geo.boundingSphere = new Sphere(lo.add(hi).multiplyScalar(0.5), r / Math.max(...m.scale));
    return geo;
  });
}

/** 사진의 지나치게 푸른 초록을 들풀 색으로(붉은 기의 바닥을 둔다). */
export const MEADOW = /* glsl */ `
vec3 meadow(vec3 c) {
  c.r = max(c.r, c.g * 0.56);
  return c;
}
`;

const HEADER = MEADOW + /* glsl */ `
uniform sampler2D groundColor;
uniform sampler2D groundKind;
uniform sampler2DArray groundDetail;
uniform vec3 groundBox;
varying vec3 vGround;
varying vec3 vFace;
vec4 gKind;
vec3 gFace;
vec3 gBump;
float gRock;
/** 결 한 번: x = 밝기 배율, y = 붉은 기 배율, zw = 노멀 기울기. */
vec4 grain(vec2 p, vec2 dx, vec2 dy, float scale, float layer) {
  vec4 t = textureGrad(groundDetail, vec3(p * scale, layer), dx * scale, dy * scale);
  return vec4(t.xy * 1.9922, t.zw * 2.0 - 1.0);
}
`;

const SURFACE = /* glsl */ `
vec2 gUv = (vGround.xz - groundBox.xy) / groundBox.z;
gKind = texture(groundKind, gUv);
gFace = normalize(vFace);
gBump = vec3(0.0);
gRock = gKind.r;
vec3 gBase = meadow(texture(groundColor, gUv).rgb);
float gDist = length(vViewPosition);
// 미분은 분기 밖에서 잰다(분기 안에서는 값이 정해지지 않는다).
vec3 gDx = dFdx(vGround);
vec3 gDy = dFdy(vGround);
float gNear = 1.0 - smoothstep(40.0, 150.0, gDist);
float gLum = dot(gBase, vec3(0.2126, 0.7152, 0.0722));
vec3 gStone = mix(vec3(0.205, 0.19, 0.165), vec3(gLum) * vec3(1.05, 1.0, 0.92), 0.4);
// 멀리서도 단색으로 뭉개지지 않게: 큰 얼룩 한 번(가까우면 잔결에 묻힌다).
float gMid = 1.0 - smoothstep(350.0, 1000.0, gDist);
// 바위 결이 튀어나온 정도: 눈이 턱에는 걸치고 틈에서는 드러난다.
float gLedge = 0.0;
if (gMid > 0.003) {
  gBase *= mix(1.0, grain(vec2(vGround.z, -vGround.x), vec2(gDx.z, -gDx.x), vec2(gDy.z, -gDy.x), 0.019, ${DETAIL.field.toFixed(1)}).x, 0.55 * gMid * (1.0 - gKind.g));
  if (gRock > 0.05) {
    bool side = abs(gFace.x) > abs(gFace.z);
    float slab = grain(side ? vGround.zy : vGround.xy, side ? gDx.zy : gDx.xy, side ? gDy.zy : gDy.xy, 0.033, ${DETAIL.rock.toFixed(1)}).x;
    gStone *= mix(1.0, slab, gMid);
    gLedge = (slab - 1.0) * gMid;
  }
}
float gSnowGrain = 0.0;
vec3 gFarBase = mix(gBase, gStone, smoothstep(0.3, 0.62, gRock));
if (gNear > 0.003) {
  vec2 dx = gDx.xz;
  vec2 dy = gDy.xz;
  vec2 turned = vec2(vGround.z, -vGround.x);
  // 풀: 촘촘한 결과, 네 배 크게 돌려 놓은 결을 겹쳐 되풀이가 보이지 않게.
  vec4 fine = grain(vGround.xz, dx, dy, 0.45, ${DETAIL.grass.toFixed(1)});
  vec4 wide = grain(turned, vec2(dx.y, -dx.x), vec2(dy.y, -dy.x), 0.083, ${DETAIL.field.toFixed(1)});
  if (gKind.g > 0.04) {
    vec4 floorGrain = grain(vGround.xz, dx, dy, 0.3, ${DETAIL.forest.toFixed(1)});
    fine = mix(fine, floorGrain, gKind.g);
  }
  // 풀잎 사이의 어두운 틈을 살린다(잎이 겹친 그늘).
  float tone = pow(max(fine.x, 0.05), 1.7) * mix(1.0, wide.x, 0.7);
  gSnowGrain = fine.x - 1.0;
  vec3 grass = gBase * tone * vec3(mix(1.0, fine.y * mix(1.0, wide.y, 0.5), 0.6), 1.0, mix(1.0, 1.0 / max(fine.y, 0.5), 0.3));
  vec3 bump = vec3(fine.z + wide.z * 0.5, 0.0, -(fine.w + wide.w * 0.5)) * 0.55;
  if (gRock > 0.05) {
    // 바위는 세 방향에서 비춘다(바위 칸에서만).
    vec3 w = pow(abs(gFace), vec3(4.0));
    w /= w.x + w.y + w.z;
    vec4 rx = grain(vGround.zy, gDx.zy, gDy.zy, 0.13, ${DETAIL.rock.toFixed(1)});
    vec4 ry = grain(vGround.xz, gDx.xz, gDy.xz, 0.13, ${DETAIL.rock.toFixed(1)});
    vec4 rz = grain(vGround.xy, gDx.xy, gDy.xy, 0.13, ${DETAIL.rock.toFixed(1)});
    float rt = rx.x * w.x + ry.x * w.y + rz.x * w.z;
    vec3 rb = vec3(0.0, rx.w, rx.z) * w.x + vec3(ry.z, 0.0, -ry.w) * w.y + vec3(rz.z, rz.w, 0.0) * w.z;
    // 결의 밝고 어두움으로 가장자리를 깨뜨려 풀이 바위 턱에 걸치게 한다.
    gRock = smoothstep(0.3, 0.62, gRock + (rt - 1.0) * 0.35);
    vec3 stone = gStone * rt;
    gLedge += (rt - 1.0) * gNear;
    grass = mix(grass, stone, gRock);
    bump = mix(bump, rb * 1.1, gRock);
  }
  gBase = mix(gFarBase, grass, gNear);
  gBump = bump * gNear;
} else {
  gBase = gFarBase;
}
gBase *= 1.0 - 0.32 * uWetness;
// 눈 밑의 풀은 시들어 누렇다(가파른 턱에 초록이 비치지 않게).
gBase = mix(gBase, dot(gBase, vec3(0.2126, 0.7152, 0.0722)) * vec3(1.35, 1.05, 0.72), 0.85 * uSnow * (1.0 - gRock));
float gLies = gFace.y + gSnowGrain * 0.12 - gKind.g * 0.12;
float gSnow = uSnow * smoothstep(mix(0.48, 0.57, gRock), mix(0.74, 0.65, gRock), gLies + gLedge * 0.3 * gRock);
diffuseColor.rgb = mix(gBase, vec3(0.80, 0.83, 0.88) * (1.0 + gSnowGrain * 0.06 * gNear), gSnow * 0.96);
gBump *= 1.0 - gSnow * 0.75;
`;

export interface GroundUniforms {
  groundColor: { value: Texture | null };
  groundKind: { value: Texture | null };
  groundDetail: { value: Texture | null };
  groundBox: { value: Vector3 };
}

export function createGroundMaterial(): { material: MeshStandardMaterial; uniforms: GroundUniforms } {
  const { x0, z0, size } = ALPS_META.ground;
  const uniforms: GroundUniforms = { groundColor: { value: null }, groundKind: { value: null }, groundDetail: { value: null }, groundBox: { value: new Vector3(x0, z0, size) } };
  const material = patchMaterial(new MeshStandardMaterial({ roughness: 0.96, metalness: 0 }), {
    key: 'alps-ground',
    uniforms: uniforms as unknown as Record<string, { value: unknown }>,
    vertexHeader: 'varying vec3 vGround;\nvarying vec3 vFace;',
    vertexAfter: [
      ['#include <defaultnormal_vertex>', 'transformedNormal = mat3(viewMatrix) * normalize(normal);'],
      ['#include <begin_vertex>', 'vGround = (modelMatrix * vec4(position, 1.0)).xyz; vFace = normalize(normal);'],
    ],
    fragmentHeader: HEADER,
    fragmentAfter: [
      ['#include <map_fragment>', SURFACE],
      ['#include <roughnessmap_fragment>', 'roughnessFactor = mix(roughnessFactor, 0.72, uWetness);'],
      ['#include <normal_fragment_maps>', 'normal = normalize(mat3(viewMatrix) * normalize(gFace + gBump));'],
      ['#include <aomap_fragment>', 'reflectedLight.indirectDiffuse *= mix(0.35, 1.0, gKind.b);\nreflectedLight.indirectSpecular *= 0.4 * gKind.b;'],
    ],
    fragmentReplace: [['#include <lights_fragment_begin>', shadedSunBegin('gKind.a')]],
  });
  return { material, uniforms };
}

export class Ground {
  readonly material: MeshStandardMaterial;
  readonly uniforms: GroundUniforms;
  private readonly renderer: WebGLRenderer;
  private readonly textures: Texture[] = [];
  private kind?: DataTexture;
  private lit?: Uint8ClampedArray;
  private dead = false;

  constructor(renderer: WebGLRenderer) {
    const made = createGroundMaterial();
    this.material = made.material;
    this.uniforms = made.uniforms;
    this.renderer = renderer;
  }

  async load(time: () => TimeOfDay, signal?: AbortSignal): Promise<void> {
    const pool = new AtlasPool(1, signal);
    try {
      const [color, kind, lit, ratio, bump] = await Promise.all([
        this.photo(pool),
        pixels(alpsUrl('ground_kind.webp'), signal),
        pixels(alpsUrl('ground_lit.webp'), signal),
        pixels(alpsUrl('ground_detail_ratio.webp'), signal),
        pixels(alpsUrl('ground_detail_normal.webp'), signal),
      ]);
      const detail = detailArray(ratio.data, bump.data);
      const data = new Uint8Array(kind.data);
      const k = new DataTexture(data, kind.width, kind.height, RGBAFormat, UnsignedByteType);
      k.magFilter = LinearFilter;
      k.minFilter = LinearMipmapLinearFilter;
      k.generateMipmaps = true;
      this.textures.push(color, detail, k);
      if (this.dead) {
        for (const t of this.textures) t.dispose();
        return;
      }
      this.kind = k;
      this.lit = lit.data;
      this.relight(time());
      this.uniforms.groundColor.value = color;
      this.uniforms.groundKind.value = k;
      this.uniforms.groundDetail.value = detail;
    } finally {
      pool.close();
    }
  }

  /** 시간대의 산 그림자를 땅 종류 그림의 넷째 채널에 옮긴다. */
  relight(time: TimeOfDay): void {
    if (!this.kind || !this.lit) return;
    const d = this.kind.image.data as Uint8Array;
    const c = SUN_CHANNEL[time];
    for (let k = 0; k < d.length; k += 4) d[k + 3] = this.lit[k + c]!;
    this.kind.needsUpdate = true;
  }

  /** 시간대의 산 그림자(칸마다 해가 닿는 정도 0~255). 아직 못 받았으면 없다. */
  sun(time: TimeOfDay): { lit: (cell: number) => number; cells: number } | undefined {
    const from = this.lit;
    if (!from) return undefined;
    const c = SUN_CHANNEL[time];
    return { lit: (k) => from[k * 4 + c]!, cells: from.length / 4 };
  }

  private async photo(pool: AtlasPool): Promise<Texture> {
    const ext = this.renderer.extensions;
    const side = ALPS_META.ground.size * 2;
    const blocks = ext.has('WEBGL_compressed_texture_s3tc') && ext.has('WEBGL_compressed_texture_s3tc_srgb');
    const [mips] = await pool.run({ kind: 'color', url: new URL(alpsUrl('ground_color.webp'), location.href).href, side, count: 1, compress: blocks });
    let t: Texture;
    if (blocks) t = new CompressedTexture(mips!.map((data, m) => ({ data, width: side >> m, height: side >> m })), side, side, RGB_S3TC_DXT1_Format as CompressedPixelFormat, UnsignedByteType);
    else {
      t = new DataTexture(mips![0]!, side, side, RGBAFormat, UnsignedByteType);
      t.generateMipmaps = true;
    }
    t.colorSpace = SRGBColorSpace;
    t.magFilter = LinearFilter;
    t.minFilter = LinearMipmapLinearFilter;
    t.anisotropy = Math.min(8, this.renderer.capabilities.getMaxAnisotropy());
    t.needsUpdate = true;
    return t;
  }

  dispose(): void {
    this.dead = true;
    for (const t of this.textures) t.dispose();
    this.material.dispose();
  }
}

/** 색 배율(R·G·B, 128 = 1배)과 노멀 그림 → 한 번에 읽는 네 채널: 밝기 · 붉은 기 · 기울기 둘. */
function detailArray(ratio: Uint8ClampedArray, bump: Uint8ClampedArray): DataArrayTexture {
  const n = DETAIL_SIZE * DETAIL_SIZE * Object.keys(DETAIL).length;
  const out = new Uint8Array(n * 4);
  for (let k = 0; k < n * 4; k += 4) {
    const l = 0.2126 * ratio[k]! + 0.7152 * ratio[k + 1]! + 0.0722 * ratio[k + 2]!;
    out[k] = l;
    out[k + 1] = Math.min(255, (128 * ratio[k]!) / Math.max(1, ratio[k + 1]!));
    out[k + 2] = bump[k]!;
    out[k + 3] = bump[k + 1]!;
  }
  const t = new DataArrayTexture(out, DETAIL_SIZE, DETAIL_SIZE, Object.keys(DETAIL).length);
  t.colorSpace = NoColorSpace;
  t.wrapS = t.wrapT = RepeatWrapping;
  t.magFilter = LinearFilter;
  t.minFilter = LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 4;
  t.needsUpdate = true;
  return t;
}
