import { CompressedArrayTexture, CompressedTexture, DataArrayTexture, DataTexture, LinearFilter, LinearMipmapLinearFilter, MeshStandardMaterial, NoColorSpace, RED_GREEN_RGTC2_Format, RGB_S3TC_DXT1_Format, RGBAFormat, RGFormat, SRGBColorSpace, UnsignedByteType, Vector3, type ColorSpace, type CompressedPixelFormat, type Texture, type WebGLRenderer } from 'three';
import { patchMaterial } from '../../../core/materialPatch';
import { download, joined, joinStrips } from '../land/atlas';
import type { AtlasPool } from '../land/atlasPool';
import { RELIEF } from '../land/relief';
import { shadedSunBegin } from '../land/shadedSun';
import { DETAIL, DETAIL_PARS, type DetailUniforms } from './detail';
import { CANYON_LIGHT_PARS, canyonIndirect, type CanyonLightUniforms } from './light';
import { CANYON_META, canyonUrl } from './meta';

interface SoilUniforms {
  soilColor: { value: Texture | null };
  /** 색의 밝기에서 어림한 요철(돌과 턱). */
  soilTilt: { value: Texture | null };
  soilBox: { value: Vector3 };
  /** 코스 둘레 밖: 성긴 두 층. */
  soilFar: { value: Texture | null };
}

/** 땅: 항공사진에서 뽑은 색과 요철 한 번씩 + 그늘 한 번, 가까울 때만 결 두 번(돌 섞인 흙 · 넓은 결). */
const SURFACE = /* glsl */ `
sSun = canyonSun(vWorldAt);
vec3 sFlat = normalize(vSoilFace);
// 미분은 분기 밖에서 잰다(분기 안에서는 값이 정해지지 않는다).
vec3 sDx = dFdx(vWorldAt);
vec3 sDy = dFdy(vWorldAt);
vec2 sP = vWorldAt.xz;
vec2 sGx = sDx.xz;
vec2 sGy = sDy.xz;
// 삼각형의 실제 기울기: 위에서 찍은 그림은 가파른 턱에서 빗살처럼 늘어진다 → 흐린 밉으로 색만 가져오고, 결은 옆에서 비춘다.
float sLean = abs(normalize(cross(sDx, sDy)).y);
float sSoft = 1.0 + 11.0 * (1.0 - smoothstep(0.45, 0.8, sLean));
vec2 sUv = (sP - soilBox.xy) / soilBox.z;
vec2 sEdge = abs(sUv - 0.5);
vec3 sBase;
vec3 sBump = vec3(0.0);
if (max(sEdge.x, sEdge.y) < 0.5) {
  vec2 cx = sGx * sSoft / soilBox.z;
  vec2 cy = sGy * sSoft / soilBox.z;
  sBase = textureGrad(soilColor, sUv, cx, cy).rgb;
  vec2 tilt = textureGrad(soilTilt, sUv, cx, cy).rg * 2.0 - 1.0039;
  sBump = vec3(tilt.x, 0.0, tilt.y) * 1.5;
} else {
  bool inner = max(abs(sP.x), abs(sP.y)) < ${((CANYON_META.far.side * CANYON_META.far.cells[0]!) / 2 - 8).toFixed(1)};
  float span = inner ? ${(CANYON_META.far.side * CANYON_META.far.cells[0]!).toFixed(1)} : ${(CANYON_META.far.side * CANYON_META.far.cells[1]!).toFixed(1)};
  sBase = textureGrad(soilFar, vec3(sP / span + 0.5, inner ? 0.0 : 1.0), sGx / span, sGy / span).rgb;
}
float sDist = length(vViewPosition);
float sMid = 1.0 - smoothstep(140.0, 420.0, sDist);
// 눈이 얹히는 정도를 깨뜨리는 결: 돌과 덤불 자리에서 흙이 비친다.
float sGrit = (dot(sBase, vec3(0.2126, 0.7152, 0.0722)) - 0.24) * 0.6;
if (sMid > 0.004) {
  // 벽 발치의 가파른 흙은 옆에서 비춘다(위에서 비추면 결이 세로로 늘어진다).
  bool steep = sLean < 0.68;
  if (steep) {
    bool side = abs(sFlat.x) > abs(sFlat.z);
    sP = side ? vWorldAt.zy : vWorldAt.xy;
    sGx = side ? sDx.zy : sDx.xy;
    sGy = side ? sDy.zy : sDy.xy;
  }
  float sNear = 1.0 - smoothstep(25.0, 100.0, sDist);
  // 흙을 뚫고 드러난 층의 턱: 흙이 아니라 층진 바위다.
  sBase *= mix(vec3(1.0), vec3(0.76, 0.66, 0.68), 1.0 - smoothstep(0.62, 0.8, sLean));
  vec4 fine = steep ? grain(sP, sGx, sGy, 0.17, ${DETAIL.layered.toFixed(1)}) : grain(sP, sGx, sGy, 0.385, ${DETAIL.stones.toFixed(1)});
  // 넓은 결: 들은 드문드문한 돌, 벽 밑의 비탈은 굵은 돌밭(같은 돌 무늬를 돌려 크게 깐다). 경계는 잔결로 깨뜨린다.
  bool rubble = vMark.y + (fine.x - 1.0) * 0.5 > 0.5;
  vec2 q = vec2(sP.y, -sP.x);
  vec2 qx = vec2(sGx.y, -sGx.x);
  vec2 qy = vec2(sGy.y, -sGy.x);
  vec4 wide = grain(q, qx, qy, rubble ? 0.093 : 0.047, ${DETAIL.stones.toFixed(1)});
  float tone = pow(clamp(wide.x, 0.05, 1.45), rubble ? 1.9 : 1.4);
  sGrit += (wide.x - 1.0) * 0.22 * sMid + (fine.x - 1.0) * 0.18 * sNear;
  sBase *= mix(1.0, tone, sMid) * mix(vec3(1.0), pow(max(fine.x, 0.05), 1.35) * vec3(mix(1.0, fine.y, 0.5), 1.0, 1.0), sNear);
  if (steep) sBump += vec3(fine.z * (abs(sFlat.x) > abs(sFlat.z) ? 0.0 : 1.0), fine.w, fine.z * (abs(sFlat.x) > abs(sFlat.z) ? 1.0 : 0.0)) * 0.9 * sNear;
  else sBump += vec3(wide.z, 0.0, -wide.w) * (rubble ? 1.0 : 0.8) * sMid + vec3(fine.z, 0.0, -fine.w) * 0.9 * sNear;
}
diffuseColor.rgb = canyonWet(sBase, 1.0);
float sSnow = canyonSnow(sFlat.y + 0.05 + sGrit);
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.80, 0.83, 0.88) * (1.0 + sGrit * 0.25), sSnow * 0.96);
sBump *= 1.0 - sSnow * 0.75;
sFace = normalize(sFlat + sBump);
`;

export function createSoilMaterial(light: CanyonLightUniforms, detail: DetailUniforms): { material: MeshStandardMaterial; uniforms: SoilUniforms } {
  const { x0, z0, size } = CANYON_META.ground;
  const uniforms: SoilUniforms = { soilColor: { value: null }, soilTilt: { value: null }, soilBox: { value: new Vector3(x0, z0, size) }, soilFar: { value: null } };
  const material = patchMaterial(new MeshStandardMaterial({ roughness: 0.96, metalness: 0 }), {
    key: 'canyon-soil',
    uniforms: { ...uniforms, ...light, ...detail } as unknown as Record<string, { value: unknown }>,
    vertexHeader: 'attribute vec4 aSky;\nvarying vec3 vWorldAt;\nvarying vec3 vSoilFace;\nvarying vec2 vMark;',
    vertexAfter: [
      ['#include <defaultnormal_vertex>', 'transformedNormal = mat3(viewMatrix) * normalize(normal);'],
      ['#include <begin_vertex>', 'vWorldAt = (modelMatrix * vec4(position, 1.0)).xyz; vSoilFace = normalize(normal); vMark = aSky.xz;'],
    ],
    fragmentHeader: `uniform sampler2D soilColor;\nuniform sampler2D soilTilt;\nuniform sampler2DArray soilFar;\nuniform vec3 soilBox;\nvarying vec3 vWorldAt;\nvarying vec3 vSoilFace;\nvarying vec2 vMark;\nfloat sSun;\nvec3 sFace;\n${CANYON_LIGHT_PARS}${DETAIL_PARS}`,
    fragmentAfter: [
      ['#include <map_fragment>', SURFACE],
      ['#include <roughnessmap_fragment>', 'roughnessFactor = mix(roughnessFactor, 0.7, uWetness);'],
      ['#include <normal_fragment_maps>', 'normal = normalize(mat3(viewMatrix) * sFace);'],
      ['#include <aomap_fragment>', canyonIndirect('vMark.x', 'sFace.y')],
    ],
    fragmentReplace: [['#include <lights_fragment_begin>', shadedSunBegin('sSun')]],
  });
  return { material, uniforms };
}

/** 땅 그림 한 장(4096²)을 나누는 띠의 수. */
const STRIPS = 4;

export class Soil {
  readonly material: MeshStandardMaterial;
  readonly uniforms: SoilUniforms;
  private readonly renderer: WebGLRenderer;
  private readonly textures: Texture[] = [];
  private dead = false;

  constructor(renderer: WebGLRenderer, light: CanyonLightUniforms, detail: DetailUniforms) {
    const made = createSoilMaterial(light, detail);
    this.material = made.material;
    this.uniforms = made.uniforms;
    this.renderer = renderer;
  }

  async load(pool: AtlasPool, signal?: AbortSignal): Promise<void> {
    const ext = this.renderer.extensions;
    const blocks = ext.has('WEBGL_compressed_texture_s3tc') && ext.has('WEBGL_compressed_texture_s3tc_srgb') && ext.has('EXT_texture_compression_rgtc');
    const near = CANYON_META.ground.size * 2;
    const { side, cells } = CANYON_META.far;
    /** 그림 한 장을 띠로 나눠 여러 워커가 푼다(4096² 한 장을 혼자 풀면 다른 그림이 다 끝난 뒤에도 기다린다). 받은 뒤에야 나누므로, 먼저 줄 선 절벽 앞에 끼운다. */
    const strips = async (kind: 'color' | 'rock', file: string, s: number, count: number, rows: number, reach?: number): Promise<Uint8Array[][][]> => {
      const url = await download(canyonUrl(file), signal);
      return Promise.all(Array.from({ length: count }, (_, k) => pool.run({ kind, url, side: s, count: 1, compress: blocks, strip: { from: k * rows, rows, reach } }, [], true)));
    };
    const [ground, far] = await Promise.all([strips('rock', 'ground_color.webp', near, STRIPS, near / STRIPS, RELIEF.reach), strips('color', 'far_color.webp', side, cells.length, side)]);
    if (this.dead) return;
    const [mips, tilt] = joinStrips(ground);
    const levels = (all: readonly Uint8Array[], s: number): { data: Uint8Array; width: number; height: number }[] => all.map((data, m) => ({ data, width: s >> m, height: s >> m }));
    const bc1 = RGB_S3TC_DXT1_Format as CompressedPixelFormat;
    this.uniforms.soilColor.value = this.keep(blocks ? new CompressedTexture(levels(mips!, near), near, near, bc1, UnsignedByteType) : new DataTexture(mips![0]!, near, near, RGBAFormat, UnsignedByteType), blocks);
    this.uniforms.soilTilt.value = this.keep(blocks ? new CompressedTexture(levels(tilt!, near), near, near, RED_GREEN_RGTC2_Format as CompressedPixelFormat, UnsignedByteType) : new DataTexture(tilt![0]!, near, near, RGFormat, UnsignedByteType), blocks, NoColorSpace);
    // 층은 저마다 한 띠다 → 밉마다 층을 차례로.
    const layers = levels(far[0]![0]!.map((_, m) => joined(far.map((p) => p[0]![m]!))), side);
    this.uniforms.soilFar.value = this.keep(blocks ? new CompressedArrayTexture(layers, side, side, cells.length, bc1, UnsignedByteType) : new DataArrayTexture(layers[0]!.data, side, side, cells.length), blocks);
  }

  private keep(t: Texture, blocks: boolean, space: ColorSpace = SRGBColorSpace): Texture {
    t.colorSpace = space;
    t.magFilter = LinearFilter;
    t.minFilter = LinearMipmapLinearFilter;
    t.generateMipmaps = !blocks;
    t.anisotropy = Math.min(8, this.renderer.capabilities.getMaxAnisotropy());
    t.needsUpdate = true;
    this.textures.push(t);
    this.renderer.initTexture(t);
    return t;
  }

  dispose(): void {
    this.dead = true;
    for (const t of this.textures) t.dispose();
    this.material.dispose();
  }
}
