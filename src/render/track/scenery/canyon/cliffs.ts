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
  type Texture,
  type WebGLRenderer,
} from 'three';
import { patchMaterial } from '../../../core/materialPatch';
import { shadedSunBegin } from '../land/shadedSun';
import { DETAIL, DETAIL_PARS, type DetailUniforms } from './detail';
import { CANYON_LIGHT_PARS, canyonIndirect, type CanyonLightUniforms } from './light';
import type { LandParts, LandPlace, LandTile } from './landFile';
import type { CanyonFiles } from './files';
import { CANYON_META } from './meta';
import { PLAIN, plainTexture } from './plain';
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
// 디딤은 흐린 밉으로 색만 가져와 멀리서 녹은 것처럼 매끈하다 → 거기만 굵은 결을 멀리까지 깐다(코앞은 잔결로 넉넉하다).
float wBroad = wLay * smoothstep(26.0, 62.0, wDist) * (1.0 - smoothstep(110.0, 320.0, wDist));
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
float wSnow = canyonSnow(mix(wFlat.y, wFace.y, 0.4) * 1.16);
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

type Atlas = CompressedArrayTexture | DataArrayTexture;

/** pattern을 되풀이해 n바이트를 채운다. */
function tiled(pattern: readonly number[], n: number): Uint8Array {
  const out = new Uint8Array(n);
  out.set(pattern);
  for (let k = pattern.length; k < n; k *= 2) out.copyWithin(k, 0, Math.min(k, n - k));
  return out;
}

/** 절벽: 색 한 번 + 요철 한 번 + 그늘 한 번, 가까울 때만 결 한 번. */
export class Cliffs {
  readonly material: MeshStandardMaterial;
  private readonly uniforms: WallUniforms;
  private readonly aniso: number;
  private readonly renderer: WebGLRenderer;
  private readonly textures: Texture[] = [];
  private made?: { color: Atlas; tilt: Atlas };
  /** 올린 층. */
  private readonly up = new Set<number>();
  private dead = false;

  constructor(renderer: WebGLRenderer, light: CanyonLightUniforms, detail: DetailUniforms) {
    const made = createWallMaterial(light, detail);
    this.material = made.material;
    this.uniforms = made.uniforms;
    this.renderer = renderer;
    const { layers } = CANYON_META.wall;
    this.textures.push((this.uniforms.wallColor.value = plainTexture(PLAIN.rock, layers)), (this.uniforms.wallTilt.value = plainTexture(undefined, layers)));
    this.aniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  }

  /** 층은 푸는 대로 하나씩 올린다: 다 모아 한꺼번에(약 100MB) 올리면 화면이 열리기 직전에 멈춘다. 못 받은 층이 있으면 던지고, 다시 부르면 그 층만 받는다. */
  async load(files: CanyonFiles): Promise<void> {
    if (this.dead) return;
    const { layers } = CANYON_META.wall;
    const { blocks, pairs } = files;
    this.made ??= { color: this.empty('color', blocks), tilt: this.empty('tilt', pairs) };
    const { color, tilt } = this.made;
    const tries = await Promise.allSettled(Array.from({ length: layers }, async (_, l) => {
      if (this.up.has(l)) return;
      const [c, t] = await files.wall(l);
      if (this.dead) return;
      this.put(color, l, c!, blocks);
      this.put(tilt, l, t!, pairs);
      this.up.add(l);
    }));
    const lost = tries.find((t) => t.status === 'rejected');
    if (lost) throw lost.reason;
    this.wear(files);
  }

  /** 끝내 못 받은 층을 밋밋한 바위색으로 메우고, 받은 층은 그대로 쓴다(한 장도 못 받았으면 절벽 모두 밋밋한 채로 둔다). */
  patch(files: CanyonFiles): void {
    if (this.dead || !this.made || this.up.size === 0) return;
    const [r, g, b] = PLAIN.rock;
    const solid = (Math.round((r * 31) / 255) << 11) | (Math.round((g * 63) / 255) << 5) | Math.round((b * 31) / 255);
    // 한 색뿐인 블록: 끝점 하나만 쓴다.
    const flat = {
      color: files.blocks ? [solid & 255, solid >> 8, solid & 255, solid >> 8, 0, 0, 0, 0] : [r, g, b, 255],
      tilt: files.pairs ? [128, 128, 0, 0, 0, 0, 0, 0] : [128, 128],
    };
    for (const [kind, blocks] of [['color', files.blocks], ['tilt', files.pairs]] as const) {
      const tex = this.made[kind];
      const { layers } = CANYON_META.wall;
      const mips = ((blocks ? tex.mipmaps : [tex.image]) as { data: Uint8Array }[]).map(({ data }) => tiled(flat[kind], data.length / layers));
      for (let l = 0; l < layers; l++) if (!this.up.has(l)) this.put(tex, l, mips, blocks);
    }
    this.wear(files);
  }

  /** 다 올린 그림을 끼운다. */
  private wear({ blocks, pairs }: CanyonFiles): void {
    if (this.dead || !this.made) return;
    const { color, tilt } = this.made;
    // 압축하지 않은 그림은 밉맵을 GPU가 만드므로 한 번에 올린다.
    if (!blocks) color.needsUpdate = true;
    if (!pairs) tilt.needsUpdate = true;
    this.uniforms.wallColor.value = color;
    this.uniforms.wallTilt.value = tilt;
  }

  /** 자리만 잡은 빈 그림. */
  private empty(kind: 'color' | 'tilt', blocks: boolean): Atlas {
    const { side, layers } = CANYON_META.wall;
    let tex: Atlas;
    if (blocks) {
      const levels = Array.from({ length: Math.log2(side) - 1 }, (_, m) => ({ data: new Uint8Array(((side >> m) ** 2 * layers) / (kind === 'color' ? 2 : 1)), width: side >> m, height: side >> m }));
      tex = new CompressedArrayTexture(levels, side, side, layers, (kind === 'color' ? RGB_S3TC_DXT1_Format : RED_GREEN_RGTC2_Format) as CompressedPixelFormat, UnsignedByteType);
    } else {
      tex = new DataArrayTexture(new Uint8Array(side * side * layers * (kind === 'color' ? 4 : 2)), side, side, layers);
      tex.format = kind === 'color' ? RGBAFormat : RGFormat;
      tex.generateMipmaps = true;
    }
    tex.colorSpace = kind === 'color' ? SRGBColorSpace : NoColorSpace;
    tex.magFilter = LinearFilter;
    tex.minFilter = LinearMipmapLinearFilter;
    tex.anisotropy = kind === 'color' ? this.aniso : 4;
    this.textures.push(tex);
    if (blocks) {
      tex.source.dataReady = false;
      tex.needsUpdate = true;
      this.renderer.initTexture(tex);
      tex.source.dataReady = true;
    }
    return tex;
  }

  /** 한 층(밉 단계마다의 바이트)을 넣고 GPU에 올린다. */
  private put(tex: Atlas, layer: number, mips: readonly Uint8Array[], blocks: boolean): void {
    const levels = (blocks ? tex.mipmaps : [tex.image]) as { data: Uint8Array }[];
    mips.forEach((d, m) => levels[m]!.data.set(d, layer * d.length));
    if (!blocks) return;
    tex.addLayerUpdate(layer);
    tex.needsUpdate = true;
    this.renderer.initTexture(tex);
  }

  dispose(): void {
    this.dead = true;
    for (const t of this.textures) t.dispose();
    this.material.dispose();
  }
}
