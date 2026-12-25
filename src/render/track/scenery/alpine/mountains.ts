import {
  BufferAttribute,
  BufferGeometry,
  CompressedArrayTexture,
  DataArrayTexture,
  LinearFilter,
  LinearMipmapLinearFilter,
  Mesh,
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
import type { TimeOfDay } from '../../../../data/conditions';
import { patchMaterial } from '../../../core/materialPatch';
import { channel, pixels } from '../land/atlas';
import { AtlasPool } from '../land/atlasPool';
import { ALPS_META, alpsUrl, type AlpsMesh } from './meta';
import { createVeil, veiled, type VeilUniforms } from '../land/veil';

/**
 * 먼 산: 미리 구운 색 한 번 + 빛 한 번만 읽는다. 빛 = (해가 닿는 정도 — n·l × 산 그림자, 하늘이 보이는 정도)의 제곱근.
 * 해·하늘빛의 색과 세기, 안개, 노출은 다른 재질과 똑같이 게임 것을 쓴다(따로 놀지 않게).
 */
export type FarLight = TimeOfDay | 'snow';

/** 굽는 꼭짓점(16바이트: u16 x·y·z·층, u16 u·v, i8 노멀) → 지오메트리. 그리기 묶음마다 메시 하나가 색인 범위를 나눠 쓴다. */
export function farGeometries(bytes: Uint8Array, index: Uint32Array, m: AlpsMesh): BufferGeometry[] {
  const n = m.vertexCount;
  const u16 = new Uint16Array(bytes.buffer, bytes.byteOffset, n * 8);
  const i8 = new Int8Array(bytes.buffer, bytes.byteOffset, n * 16);
  const position = new Uint16Array(n * 4);
  const tile = new Uint16Array(n * 2);
  const normal = new Int8Array(n * 4);
  for (let k = 0; k < n; k++) {
    for (let c = 0; c < 3; c++) position[k * 4 + c] = u16[k * 8 + c]!;
    tile[k * 2] = u16[k * 8 + 4]!;
    tile[k * 2 + 1] = u16[k * 8 + 5]!;
    for (let c = 0; c < 3; c++) normal[k * 4 + c] = i8[k * 16 + 12 + c]!;
    normal[k * 4 + 3] = u16[k * 8 + 3]!;
  }
  const attrs = { position: new BufferAttribute(position, 4), aTile: new BufferAttribute(tile, 2, true), aFace: new BufferAttribute(normal, 4) };
  const ix = new BufferAttribute(index, 1);
  return m.groups.map(([start = 0, count = 0]) => {
    const g = new BufferGeometry();
    for (const [name, a] of Object.entries(attrs)) g.setAttribute(name, a);
    g.setIndex(ix);
    g.setDrawRange(start, count);
    const lo = new Vector3(Infinity, Infinity, Infinity);
    const hi = new Vector3(-Infinity, -Infinity, -Infinity);
    const v = new Vector3();
    for (let k = start; k < start + count; k++) {
      v.fromBufferAttribute(attrs.position, index[k]!);
      lo.min(v);
      hi.max(v);
    }
    g.boundingSphere = new Sphere(lo.clone().add(hi).multiplyScalar(0.5), hi.distanceTo(lo) / 2);
    return g;
  });
}

interface MountainUniforms {
  farColor: { value: unknown };
  farLight: { value: unknown };
}

export function createMountainMaterial(veil: VeilUniforms = createVeil().uniforms): { material: MeshStandardMaterial; uniforms: MountainUniforms } {
  const uniforms: MountainUniforms = { farColor: { value: null }, farLight: { value: null } };
  const material = patchMaterial(new MeshStandardMaterial({ roughness: 1, metalness: 0 }), {
    key: 'alps-far',
    uniforms: { ...uniforms },
    vertexHeader: 'attribute vec2 aTile;\nattribute vec4 aFace;\nvarying vec3 vFar;\nvarying vec3 vFace;',
    vertexAfter: [
      // 메시 배율이 축마다 달라 노멀은 세계 방향 그대로 구워 두고 뷰로만 돌린다.
      ['#include <defaultnormal_vertex>', 'transformedNormal = mat3(viewMatrix) * normalize(aFace.xyz);'],
      ['#include <begin_vertex>', 'vFar = vec3(aTile, aFace.w); vFace = normalize(aFace.xyz);'],
    ],
    fragmentHeader: `uniform sampler2DArray farColor;
uniform sampler2DArray farLight;
varying vec3 vFar;
varying vec3 vFace;
vec2 farLit;
`,
    fragmentAfter: [
      [
        '#include <map_fragment>',
        /* glsl */ `
vec3 farAt = vec3(vFar.xy, floor(vFar.z + 0.5));
diffuseColor.rgb = texture(farColor, farAt).rgb;
farLit = texture(farLight, farAt).rg;
farLit *= farLit;
// 눈 오는 날은 해 채널에 「눈이 얹힌 정도」가 들어 있다.
float farSnow = sqrt(farLit.r) * uSnow;
diffuseColor.rgb = mix(diffuseColor.rgb * (1.0 - 0.3 * uWetness), vec3(0.80, 0.83, 0.88), farSnow);
`,
      ],
    ],
    fragmentReplace: [
      ['#include <lights_fragment_begin>', ''],
      [
        '#include <lights_fragment_maps>',
        /* glsl */ `
{
  vec3 farAlbedo = BRDF_Lambert(diffuseColor.rgb);
  vec3 sky = ambientLightColor;
  vec3 sun = vec3(0.0);
  #if NUM_HEMI_LIGHTS > 0
    sky += getHemisphereLightIrradiance(hemisphereLights[0], normal);
  #endif
  #if defined(USE_ENVMAP) && defined(ENVMAP_TYPE_CUBE_UV)
    sky += getIBLIrradiance(normal);
  #endif
  #if NUM_DIR_LIGHTS > 0
    float facing = mix(farLit.r, saturate(dot(normal, directionalLights[0].direction)), step(0.001, uSnow));
    sun = directionalLights[0].color * facing;
    // 하늘이 덜 보이는 골에는 맞은편 비탈에서 튄 빛이 든다.
    sky = mix(directionalLights[0].color * 0.10 + sky * 0.25, sky, farLit.g);
  #endif
  reflectedLight.directDiffuse = sun * farAlbedo;
  reflectedLight.indirectDiffuse = sky * farAlbedo;
}
`,
      ],
      ['#include <lights_fragment_end>', ''],
    ],
  });
  return { material: veiled(material, veil), uniforms };
}

export class Mountains {
  readonly material: MeshStandardMaterial;
  private readonly uniforms: ReturnType<typeof createMountainMaterial>['uniforms'];
  private readonly blocks: boolean;
  private readonly aniso: number;
  private color?: CompressedArrayTexture | DataArrayTexture;
  private light?: CompressedArrayTexture | DataArrayTexture;
  private wanted?: FarLight;
  private shown?: FarLight;
  private sky?: Promise<Uint8Array>;
  private dead = false;

  constructor(renderer: WebGLRenderer, veil: VeilUniforms) {
    const made = createMountainMaterial(veil);
    this.material = made.material;
    this.uniforms = made.uniforms;
    const ext = renderer.extensions;
    this.blocks = ext.has('WEBGL_compressed_texture_s3tc') && ext.has('WEBGL_compressed_texture_s3tc_srgb') && ext.has('EXT_texture_compression_rgtc');
    this.aniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  }

  /** 색과 이 조건의 빛을 받는다. 다 되면 재질이 쓸 수 있다. */
  async load(kind: FarLight, signal?: AbortSignal): Promise<void> {
    this.wanted = kind;
    const pool = new AtlasPool(4, signal);
    try {
      const [color] = await Promise.all([this.fetchArray(pool, 'color', signal), this.swapLight(pool, kind, signal)]);
      if (this.dead) {
        color.dispose();
        return;
      }
      this.color = color;
      this.uniforms.farColor.value = color;
    } finally {
      pool.close();
    }
  }

  /** 이 빛으로 갈아 끼워야 하는가(산을 받지 못했으면 아니다). */
  wants(kind: FarLight): boolean {
    return this.color !== undefined && kind !== this.wanted;
  }

  /** 시간대·날씨가 바뀌었다: 그 빛을 받아 끼운다. 끼웠으면 참(반사맵을 다시 굽는다). */
  async relight(kind: FarLight, signal?: AbortSignal): Promise<boolean> {
    if (!this.wants(kind)) return false;
    this.wanted = kind;
    const pool = new AtlasPool(4, signal);
    try {
      return await this.swapLight(pool, kind, signal);
    } catch (e) {
      // 다시 물을 수 있게 되돌린다.
      if (this.wanted === kind) this.wanted = this.shown;
      throw e;
    } finally {
      pool.close();
    }
  }

  private async swapLight(pool: AtlasPool, kind: FarLight, signal?: AbortSignal): Promise<boolean> {
    if (kind === this.shown) return false;
    const next = await this.fetchArray(pool, kind, signal);
    // 받는 사이 조건이 또 바뀌었으면 버린다.
    if (this.dead || kind !== this.wanted) {
      next.dispose();
      return false;
    }
    this.light?.dispose();
    this.light = next;
    this.shown = kind;
    this.uniforms.farLight.value = next;
    return true;
  }

  private skyShare(signal?: AbortSignal): Promise<Uint8Array> {
    const { side, layers } = ALPS_META.far;
    return (this.sky ??= pixels(alpsUrl('far_sky.webp'), signal).then((p) => channel(p.data, 0, (side / 2) ** 2 * layers), (e: unknown) => {
      this.sky = undefined;
      throw e;
    }));
  }

  private async fetchArray(pool: AtlasPool, kind: 'color' | FarLight, signal?: AbortSignal): Promise<CompressedArrayTexture | DataArrayTexture> {
    const { side, layers, stack } = ALPS_META.far;
    const sky = kind === 'color' ? undefined : await this.skyShare(signal);
    const part = (side / 2) ** 2;
    const jobs: Promise<Uint8Array[][]>[] = [];
    for (let k = 0; k * stack < layers; k++) {
      const count = Math.min(stack, layers - k * stack);
      jobs.push(pool.run({ kind: kind === 'color' ? 'color' : 'light', url: new URL(alpsUrl(`far_${k}_${kind}.webp`), location.href).href, side, count, compress: this.blocks, sky: sky?.slice(k * stack * part, (k * stack + count) * part) }));
    }
    const all = (await Promise.all(jobs)).flat();
    const levels = all[0]!.map((first, m) => {
      const data = new Uint8Array(first.length * all.length);
      all.forEach((mips, l) => data.set(mips[m]!, l * first.length));
      return { data, width: side >> m, height: side >> m };
    });
    let tex: CompressedArrayTexture | DataArrayTexture;
    if (this.blocks) {
      const format = kind === 'color' ? RGB_S3TC_DXT1_Format : RED_GREEN_RGTC2_Format;
      tex = new CompressedArrayTexture(levels, side, side, layers, format as CompressedPixelFormat, UnsignedByteType);
    } else {
      tex = new DataArrayTexture(levels[0]!.data, side, side, layers);
      tex.format = kind === 'color' ? RGBAFormat : RGFormat;
      tex.generateMipmaps = true;
    }
    tex.colorSpace = kind === 'color' ? SRGBColorSpace : NoColorSpace;
    tex.magFilter = LinearFilter;
    tex.minFilter = LinearMipmapLinearFilter;
    tex.anisotropy = kind === 'color' ? this.aniso : 2;
    tex.needsUpdate = true;
    return tex;
  }

  dispose(): void {
    this.dead = true;
    this.color?.dispose();
    this.light?.dispose();
    this.material.dispose();
  }
}

/** 세계 자리로 놓은 메시. */
export function placed(g: BufferGeometry, material: MeshStandardMaterial, m: AlpsMesh): Mesh {
  return placeAt(new Mesh(g, material), m);
}

export function placeAt(mesh: Mesh, m: AlpsMesh): Mesh {
  mesh.position.fromArray(m.origin as number[]);
  mesh.scale.fromArray(m.scale as number[]);
  mesh.updateMatrixWorld();
  mesh.matrixAutoUpdate = false;
  return mesh;
}
