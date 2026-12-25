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
import type { LandParts, LandPlace, LandTile } from './landFile';
import { CANYON_META, canyonUrl } from './meta';
import { texelGlsl } from './stamp';

/** 절벽의 그리기 자료 → 묶음마다 지오메트리. */
export function wallGeometries({ position, tile, face, sky, index, tiles }: LandParts['wall'], place: LandPlace): BufferGeometry[] {
  return grouped({ position: new BufferAttribute(position, 4), aTile: new BufferAttribute(tile, 2, true), aFace: new BufferAttribute(face, 4), aSky: new BufferAttribute(sky, 4, true) }, index, tiles, place);
}

export function soilGeometries({ position, normal, sky, index, tiles }: LandParts['soil'], place: LandPlace): BufferGeometry[] {
  return grouped({ position: new BufferAttribute(position, 4), normal: new BufferAttribute(normal, 4, true), aSky: new BufferAttribute(sky, 4, true) }, index, tiles, place);
}

/** 꼭짓점을 나눠 쓰며 묶음마다 색인 범위만 다른 지오메트리. 메시의 배율이 축마다 달라, 공의 반지름은 가장 큰 배율로 나눠 둔다. */
function grouped(attrs: Record<string, BufferAttribute>, index: Uint32Array, tiles: readonly LandTile[], { origin, scale }: LandPlace): BufferGeometry[] {
  const ix = new BufferAttribute(index, 1);
  return tiles.map(({ start, count, center, radius }) => {
    const g = new BufferGeometry();
    for (const [name, a] of Object.entries(attrs)) g.setAttribute(name, a);
    g.setIndex(ix);
    g.setDrawRange(start, count);
    const [x, y, z] = center.map((v, c) => (v - origin[c]!) / scale[c]!) as [number, number, number];
    g.boundingSphere = new Sphere(new Vector3(x, y, z), radius / Math.max(...scale));
    return g;
  });
}

/** 겉면을 안쪽으로 depth(m)만큼 물린 한 벌(색인은 나눠 쓴다). */
export function sunken(g: BufferGeometry, { scale }: LandPlace, depth: number): BufferGeometry {
  const out = new BufferGeometry();
  const p = g.getAttribute('position').array as Uint16Array;
  const n = g.getAttribute('normal').array as Int16Array;
  const moved = new Uint16Array(p.length);
  for (let k = 0; k < p.length; k += 4) {
    const l = Math.hypot(n[k]!, n[k + 1]!, n[k + 2]!) || 1;
    for (let c = 0; c < 3; c++) moved[k + c] = Math.min(65535, Math.max(0, Math.round(p[k + c]! - (n[k + c]! / l) * (depth / scale[c]!))));
  }
  out.setAttribute('position', new BufferAttribute(moved, 4));
  out.setAttribute('normal', g.getAttribute('normal'));
  out.setAttribute('aSky', g.getAttribute('aSky'));
  out.setIndex(g.getIndex());
  out.setDrawRange(g.drawRange.start, g.drawRange.count);
  out.boundingSphere = g.boundingSphere!.clone();
  return out;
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
float wDist = length(vViewPosition);
float wNear = 1.0 - smoothstep(26.0, 95.0, wDist);
// 디딤은 흐린 밉으로 색만 가져와 멀리서 녹은 것처럼 매끈하다 → 거기만 굵은 결을 멀리까지 깐다.
float wBroad = wLay * (1.0 - smoothstep(110.0, 320.0, wDist));
if (max(wNear, wBroad) > 0.004) {
  // 얇은 층의 벽에는 층진 바위 결, 매끈한 벽에는 고른 바위 결.
  bool layered = vRock.z > 0.5;
  if (wNear > 0.004) {
    vec4 g = layered ? grain(wGrain, wGx, wGy, 0.17, ${DETAIL.layered.toFixed(1)}) : grain(wGrain, wGx, wGy, 0.2, ${DETAIL.rock.toFixed(1)});
    diffuseColor.rgb *= mix(1.0, layered ? pow(max(g.x, 0.05), 1.25) : g.x, 0.9 * wNear);
    wTilt += vec2(g.z * wHand, g.w) * (wTread ? 0.4 : layered ? 1.1 : 0.8) * wNear;
  }
  if (wBroad > 0.004) {
    vec4 g = grain(vec2(wGrain.y, -wGrain.x), vec2(wGx.y, -wGx.x), vec2(wGy.y, -wGy.x), 0.055, layered ? ${DETAIL.layered.toFixed(1)} : ${DETAIL.rock.toFixed(1)});
    diffuseColor.rgb *= mix(1.0, pow(max(g.x, 0.05), 1.5), wBroad);
    wTilt += vec2(g.w, g.z * wHand) * 0.9 * wBroad;
  }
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
