import {
  BufferAttribute,
  BufferGeometry,
  CompressedArrayTexture,
  DataArrayTexture,
  LinearFilter,
  LinearMipmapLinearFilter,
  MeshStandardMaterial,
  NoColorSpace,
  RED_GREEN_RGTC2_Format,
  RGB_S3TC_DXT1_Format,
  RGBAFormat,
  RGFormat,
  Sphere,
  SRGBColorSpace,
  UnsignedByteType,
  Vector3,
  type CompressedPixelFormat,
  type WebGLRenderer,
} from 'three';
import { patchMaterial } from '../../../core/materialPatch';
import { AtlasPool } from '../land/atlasPool';
import { shadedSunBegin } from '../land/shadedSun';
import { DETAIL, DETAIL_PARS, type DetailUniforms } from './detail';
import { CANYON_LIGHT_PARS, canyonIndirect, type CanyonLightUniforms } from './light';
import { CANYON_META, canyonUrl, type CanyonMesh } from './meta';
import { texelGlsl } from './stamp';

/**
 * 구운 꼭짓점(16바이트: u16 x·y·z·층과 칸 크기(stamp.ts), u16 그림 자리, i8 면 방향, u8 하늘) → 그리기 묶음마다 지오메트리.
 */
export function wallGeometries(bytes: Uint8Array, index: Uint32Array, m: CanyonMesh): BufferGeometry[] {
  const n = m.vertexCount;
  const u16 = new Uint16Array(bytes.buffer, bytes.byteOffset, n * 8);
  const i8 = new Int8Array(bytes.buffer, bytes.byteOffset, n * 16);
  const position = new Uint16Array(n * 4);
  const tile = new Uint16Array(n * 2);
  const face = new Int8Array(n * 4);
  const sky = new Uint8Array(n * 4);
  for (let k = 0; k < n; k++) {
    for (let c = 0; c < 3; c++) {
      position[k * 4 + c] = u16[k * 8 + c]!;
      face[k * 4 + c] = i8[k * 16 + 12 + c]!;
    }
    face[k * 4 + 3] = bytes[k * 16 + 6]!;
    tile[k * 2] = u16[k * 8 + 4]!;
    tile[k * 2 + 1] = u16[k * 8 + 5]!;
    openTo(sky, k, bytes[k * 16 + 15]!);
    sky[k * 4 + 1] = bytes[k * 16 + 7]!;
  }
  return grouped({ position: new BufferAttribute(position, 4), aTile: new BufferAttribute(tile, 2, true), aFace: new BufferAttribute(face, 4), aSky: new BufferAttribute(sky, 4, true) }, index, m);
}

/** 땅의 꼭짓점(u16 x·y·z, i16 면 방향, u8 하늘) → 그리기 묶음마다 지오메트리. */
export function soilGeometries(bytes: Uint8Array, index: Uint32Array, m: CanyonMesh): BufferGeometry[] {
  const n = m.vertexCount;
  const u16 = new Uint16Array(bytes.buffer, bytes.byteOffset, n * 8);
  const i16 = new Int16Array(bytes.buffer, bytes.byteOffset, n * 8);
  const position = new Uint16Array(n * 4);
  const normal = new Int16Array(n * 4);
  const sky = new Uint8Array(n * 4);
  for (let k = 0; k < n; k++) {
    for (let c = 0; c < 3; c++) {
      position[k * 4 + c] = u16[k * 8 + c]!;
      normal[k * 4 + c] = i16[k * 8 + 4 + c]!;
    }
    openTo(sky, k, bytes[k * 16 + 15]!);
  }
  return grouped({ position: new BufferAttribute(position, 4), normal: new BufferAttribute(normal, 4, true), aSky: new BufferAttribute(sky, 4, true) }, index, m);
}

/** 겉면을 안쪽으로 depth(m)만큼 물린 한 벌(색인은 나눠 쓴다). */
export function sunken(g: BufferGeometry, m: CanyonMesh, depth: number): BufferGeometry {
  const out = new BufferGeometry();
  const p = g.getAttribute('position').array as Uint16Array;
  const n = g.getAttribute('normal').array as Int16Array;
  const moved = new Uint16Array(p.length);
  for (let k = 0; k < p.length; k += 4) {
    const l = Math.hypot(n[k]!, n[k + 1]!, n[k + 2]!) || 1;
    for (let c = 0; c < 3; c++) moved[k + c] = Math.min(65535, Math.max(0, Math.round(p[k + c]! - (n[k + c]! / l) * (depth / m.scale[c]!))));
  }
  out.setAttribute('position', new BufferAttribute(moved, 4));
  out.setAttribute('normal', g.getAttribute('normal'));
  out.setAttribute('aSky', g.getAttribute('aSky'));
  out.setIndex(g.getIndex());
  out.setDrawRange(g.drawRange.start, g.drawRange.count);
  out.boundingSphere = g.boundingSphere!.clone();
  return out;
}

/** 하늘 바이트를 푼다: x = 하늘이 보이는 몫, z = 표시(절벽: 얇은 층, 땅: 돌밭). */
function openTo(sky: Uint8Array, k: number, v: number): void {
  sky[k * 4] = (v >> 1) * 2;
  sky[k * 4 + 2] = v & 1 ? 255 : 0;
}

/** 꼭짓점을 나눠 쓰며 묶음마다 색인 범위만 다른 지오메트리. 화면 밖을 거를 공은 세계 크기로 잰다(축마다 배율이 다르다). */
function grouped(attrs: Record<string, BufferAttribute>, index: Uint32Array, m: CanyonMesh): BufferGeometry[] {
  const ix = new BufferAttribute(index, 1);
  const p = attrs['position']!.array;
  const largest = Math.max(...m.scale);
  return m.groups.map(([start = 0, count = 0]) => {
    const g = new BufferGeometry();
    for (const [name, a] of Object.entries(attrs)) g.setAttribute(name, a);
    g.setIndex(ix);
    g.setDrawRange(start, count);
    const lo = [Infinity, Infinity, Infinity];
    const hi = [-Infinity, -Infinity, -Infinity];
    for (let k = start; k < start + count; k++) for (let c = 0; c < 3; c++) {
      const v = p[index[k]! * 4 + c]!;
      if (v < lo[c]!) lo[c] = v;
      if (v > hi[c]!) hi[c] = v;
    }
    const r = Math.hypot(...[0, 1, 2].map((c) => (hi[c]! - lo[c]!) * m.scale[c]!)) / 2;
    g.boundingSphere = new Sphere(new Vector3(...([0, 1, 2].map((c) => (lo[c]! + hi[c]!) / 2) as [number, number, number])), r / largest);
    return g;
  });
}

interface WallUniforms {
  wallColor: { value: unknown };
  wallTilt: { value: unknown };
}

const SURFACE = /* glsl */ `
vec3 wAt = vec3(vTile.xy, floor(vTile.z + 0.5));
vec3 wFlat = normalize(vWallFace);
// 턱의 디딤과 밑은 앞면의 그림을 나눠 읽어 빗살처럼 늘어진다 → 흐린 밉으로 색만 가져온다.
float wLay = smoothstep(0.42, 0.68, abs(wFlat.y));
diffuseColor.rgb = texture(wallColor, wAt, 3.5 * wLay).rgb;
// 성긴 그림일수록 한 칸의 밝기 차이가 큰 덩어리의 것이라 기울기가 완만하다.
vec2 wTilt = (texture(wallTilt, wAt, 3.5 * wLay).rg * 2.0 - 1.0039) * (1.0 - wLay) * clamp(0.16 * ${CANYON_META.wall.side.toFixed(1)} / vRock.y, 0.3, 1.0);
wSun = canyonSun(vWorldAt);
// 벽 옆을 지날 때만: 그림 한 칸(9cm)보다 잔 결을 실제 크기로 깐다. 벽의 그림에 얹으면 비스듬한 턱에서 머리카락처럼 늘어지므로
// 세계에서 그 면을 가장 바로 보는 쪽(위 · 동서 · 남북)에서 비춘다. 갈리는 선은 바위 무늬를 따라 들쭉날쭉하다. 미분은 분기 밖에서 잰다.
vec3 wDx = dFdx(vWorldAt);
vec3 wDy = dFdy(vWorldAt);
vec3 wAxis = abs(wFlat);
float wRag = clamp(diffuseColor.g * 2.2 - 0.45, -0.3, 0.3);
bool wTread = wAxis.y + wRag * 0.4 > 0.62;
bool wSide = wAxis.x + wRag > wAxis.z;
vec2 wGrain = wTread ? vWorldAt.xz : wSide ? vWorldAt.zy : vWorldAt.xy;
vec2 wGx = wTread ? wDx.xz : wSide ? wDx.zy : wDx.xy;
vec2 wGy = wTread ? wDy.xz : wSide ? wDy.zy : wDy.xy;
// 결의 가로 기울기를 벽을 따라 잰 방향(wAlong)에 맞춘다.
float wHand = wTread ? 1.0 : wSide ? -sign(wFlat.x) : sign(wFlat.z);
float wNear = 1.0 - smoothstep(22.0, 75.0, length(vViewPosition));
if (wNear > 0.004) {
  // 얇은 층의 벽에는 층진 바위 결, 매끈한 벽에는 고른 바위 결.
  bool layered = vRock.z > 0.5;
  vec4 g = layered ? grain(wGrain, wGx, wGy, 0.17, ${DETAIL.layered.toFixed(1)}) : grain(wGrain, wGx, wGy, 0.2, ${DETAIL.rock.toFixed(1)});
  diffuseColor.rgb *= mix(1.0, layered ? pow(max(g.x, 0.05), 1.25) : g.x, 0.9 * wNear);
  wTilt += vec2(g.z * wHand, g.w) * (wTread ? 0.4 : layered ? 1.1 : 0.8) * wNear;
}
diffuseColor.rgb = canyonWet(diffuseColor.rgb, 1.0);
vec3 wAlong = normalize(vec3(wFlat.z, 0.0, -wFlat.x) + 1e-4);
wFace = normalize(wFlat + (wAlong * wTilt.x + cross(wFlat, wAlong) * wTilt.y) * 1.2);
// 눈은 턱과 디딤에만 얹히고 수직 벽은 붉은 채로 남는다.
float wSnow = uSnow * smoothstep(0.4, 0.66, wFlat.y * 0.8 + wFace.y * 0.45);
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.80, 0.83, 0.88), wSnow * 0.95);
`;

export function createWallMaterial(light: CanyonLightUniforms, detail: DetailUniforms): { material: MeshStandardMaterial; uniforms: WallUniforms } {
  const uniforms: WallUniforms = { wallColor: { value: null }, wallTilt: { value: null } };
  const material = patchMaterial(new MeshStandardMaterial({ roughness: 0.94, metalness: 0 }), {
    key: 'canyon-wall',
    uniforms: { ...uniforms, ...light, ...detail },
    vertexHeader: 'attribute vec2 aTile;\nattribute vec4 aFace;\nattribute vec4 aSky;\nvarying vec3 vTile;\nvarying vec3 vWallFace;\nvarying vec3 vWorldAt;\nvarying vec3 vRock;',
    vertexAfter: [
      // 메시 배율이 축마다 달라 면 방향은 세계 방향 그대로 구워 두고 뷰로만 돌린다.
      ['#include <defaultnormal_vertex>', 'transformedNormal = mat3(viewMatrix) * normalize(aFace.xyz);'],
      ['#include <begin_vertex>', `vTile = vec3(aTile, aFace.w); vWallFace = normalize(aFace.xyz); vWorldAt = (modelMatrix * vec4(position, 1.0)).xyz;
vRock = vec3(aSky.x, ${CANYON_META.wall.side.toFixed(1)} * ${texelGlsl('aSky.y')}, aSky.z);`],
    ],
    fragmentHeader: `uniform sampler2DArray wallColor;\nuniform sampler2DArray wallTilt;\nvarying vec3 vTile;\nvarying vec3 vWallFace;\nvarying vec3 vWorldAt;\nvarying vec3 vRock;\nfloat wSun;\nvec3 wFace;\n${CANYON_LIGHT_PARS}${DETAIL_PARS}`,
    fragmentAfter: [
      ['#include <map_fragment>', SURFACE],
      ['#include <roughnessmap_fragment>', 'roughnessFactor = mix(roughnessFactor, 0.62, uWetness);'],
      ['#include <normal_fragment_maps>', 'normal = normalize(mat3(viewMatrix) * wFace);'],
      ['#include <aomap_fragment>', canyonIndirect('vRock.x', 'wFace.y')],
    ],
    fragmentReplace: [['#include <lights_fragment_begin>', shadedSunBegin('wSun')]],
  });
  return { material, uniforms };
}

/** 절벽: 색 한 번 + 요철 한 번 + 그늘 한 번, 가까울 때만 결 한 번. */
export class Cliffs {
  readonly material: MeshStandardMaterial;
  private readonly uniforms: WallUniforms;
  private readonly blocks: boolean;
  private readonly aniso: number;
  private readonly textures: (CompressedArrayTexture | DataArrayTexture)[] = [];
  private dead = false;

  constructor(renderer: WebGLRenderer, light: CanyonLightUniforms, detail: DetailUniforms) {
    const made = createWallMaterial(light, detail);
    this.material = made.material;
    this.uniforms = made.uniforms;
    const ext = renderer.extensions;
    this.blocks = ext.has('WEBGL_compressed_texture_s3tc') && ext.has('WEBGL_compressed_texture_s3tc_srgb') && ext.has('EXT_texture_compression_rgtc');
    this.aniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  }

  async load(signal?: AbortSignal): Promise<void> {
    const { side, layers, stack } = CANYON_META.wall;
    const pool = new AtlasPool(5, signal);
    try {
      const parts = await Promise.all(Array.from({ length: Math.ceil(layers / stack) }, async (_, k) => {
        const count = Math.min(stack, layers - k * stack);
        const all = await pool.run({ kind: 'rock', url: new URL(canyonUrl(`wall_${k}.webp`), location.href).href, side, count, compress: this.blocks });
        return { color: all.slice(0, count), tilt: all.slice(count) };
      }));
      if (this.dead) return;
      this.uniforms.wallColor.value = this.array(parts.flatMap((p) => p.color), 'color');
      this.uniforms.wallTilt.value = this.array(parts.flatMap((p) => p.tilt), 'tilt');
    } finally {
      pool.close();
    }
  }

  private array(all: Uint8Array[][], kind: 'color' | 'tilt'): CompressedArrayTexture | DataArrayTexture {
    const { side } = CANYON_META.wall;
    const levels = all[0]!.map((first, m) => {
      const data = new Uint8Array(first.length * all.length);
      all.forEach((mips, l) => data.set(mips[m]!, l * first.length));
      return { data, width: side >> m, height: side >> m };
    });
    let tex: CompressedArrayTexture | DataArrayTexture;
    if (this.blocks) tex = new CompressedArrayTexture(levels, side, side, all.length, (kind === 'color' ? RGB_S3TC_DXT1_Format : RED_GREEN_RGTC2_Format) as CompressedPixelFormat, UnsignedByteType);
    else {
      tex = new DataArrayTexture(levels[0]!.data, side, side, all.length);
      tex.format = kind === 'color' ? RGBAFormat : RGFormat;
      tex.generateMipmaps = true;
    }
    tex.colorSpace = kind === 'color' ? SRGBColorSpace : NoColorSpace;
    tex.magFilter = LinearFilter;
    tex.minFilter = LinearMipmapLinearFilter;
    tex.anisotropy = kind === 'color' ? this.aniso : 4;
    tex.needsUpdate = true;
    this.textures.push(tex);
    return tex;
  }

  dispose(): void {
    this.dead = true;
    for (const t of this.textures) t.dispose();
    this.material.dispose();
  }
}
