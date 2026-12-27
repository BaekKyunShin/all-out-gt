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
import { pairArrays } from '../../../core/pairArrays';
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

type Atlas = CompressedArrayTexture | DataArrayTexture;

export class Mountains {
  readonly material: MeshStandardMaterial;
  private readonly uniforms: ReturnType<typeof createMountainMaterial>['uniforms'];
  private readonly renderer: WebGLRenderer;
  /** 산의 색과 빛(층이 있는 두 채널 그림)을 압축해 올리는가. */
  private readonly blocks: { color: boolean; light: boolean };
  private readonly aniso: number;
  private color?: Atlas;
  /** 받아 둔 빛: 끼운 것(shown)과 많아야 하나 더 — 곧 끼울 것이거나 바로 앞에 끼웠던 것(한 벌이 GPU 56MB라 더 쌓지 않는다). */
  private readonly lights = new Map<FarLight, Atlas>();
  private readonly coming = new Map<FarLight, Promise<void>>();
  /** 마지막에 찾은 빛. 받는 사이 다른 빛을 찾았으면 늦게 온 것은 버린다(곧 끼울 빛을 밀어내지 않게). */
  private asked?: FarLight;
  private shown?: FarLight;
  private sky?: Promise<Uint8Array>;
  private dead = false;

  constructor(renderer: WebGLRenderer, veil: VeilUniforms) {
    const made = createMountainMaterial(veil);
    this.material = made.material;
    this.uniforms = made.uniforms;
    this.renderer = renderer;
    const ext = renderer.extensions;
    const color = ext.has('WEBGL_compressed_texture_s3tc') && ext.has('WEBGL_compressed_texture_s3tc_srgb') && ext.has('EXT_texture_compression_rgtc');
    this.blocks = { color, light: color && pairArrays(renderer) };
    this.aniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  }

  /** 색과 이 조건의 빛을 받아 끼운다. 다 되면 재질이 쓸 수 있다. */
  async load(kind: FarLight, signal?: AbortSignal): Promise<void> {
    // 첫 로딩에는 다른 자료도 함께 푼다: 색과 빛이 워커 넷을 나눠 써 한꺼번에 쓰는 메모리를 줄인다.
    const pool = new AtlasPool(4, signal);
    const color = async (): Promise<void> => {
      if (this.color) return;
      const got = await this.fetchArray(pool, 'color', signal);
      if (this.dead) got.dispose();
      else this.uniforms.farColor.value = this.color = got;
    };
    this.asked = kind;
    try {
      await Promise.all([color(), this.holds(kind) ? undefined : this.bring(pool, kind, signal)]);
    } finally {
      pool.close();
    }
    if (!this.dead) this.show(kind);
  }

  /** 색과 첫 빛이 다 와서 산이 설 수 있다(하나라도 받지 못했으면 갈아 끼울 빛도 찾지 않는다). */
  get up(): boolean {
    return this.color !== undefined && this.shown !== undefined;
  }

  /** 이 빛을 받아 두었다: show가 바로 끼운다. */
  holds(kind: FarLight): boolean {
    return this.lights.has(kind);
  }

  /** 이 빛을 받아 GPU에 올려 두기만 한다(끼우는 것은 show). 이미 받는 중이면 그것을 기다린다. */
  prepare(kind: FarLight, signal?: AbortSignal): Promise<void> {
    this.asked = kind;
    if (this.holds(kind)) return Promise.resolve();
    const coming = this.coming.get(kind);
    if (coming) return coming;
    // 묶음마다 워커 하나: 하나라도 모자라면 마지막 묶음이 한 차례를 더 기다려 1.6배 걸린다.
    const { layers, stack } = ALPS_META.far;
    const pool = new AtlasPool(Math.ceil(layers / stack), signal);
    const mine = this.bring(pool, kind, signal).finally(() => {
      pool.close();
      this.coming.delete(kind);
    });
    this.coming.set(kind, mine);
    return mine;
  }

  private async bring(pool: AtlasPool, kind: FarLight, signal?: AbortSignal): Promise<void> {
    const tex = await this.fetchArray(pool, kind, signal);
    if (this.dead || kind !== this.asked) return tex.dispose();
    this.lights.set(kind, tex);
    this.trim(kind);
    // 조건을 바꾸는 프레임은 반사맵까지 굽는다: 56MB를 올리는 일은 그 앞에 해 둔다.
    this.renderer.initTexture(tex);
  }

  /** 받아 둔 빛을 끼운다. 이번에 바뀌었으면 참. */
  show(kind: FarLight): boolean {
    const tex = this.lights.get(kind);
    if (!tex || kind === this.shown) return false;
    const last = this.shown;
    this.shown = kind;
    this.uniforms.farLight.value = tex;
    this.trim(last);
    return true;
  }

  /** 지금 조건의 빛(need — 아직 받는 중일 수 있다)만 남긴다. 다른 빛은 내놓고, 받는 중이면 와도 버린다(메뉴를 떠날 때: 달리는 중에 56MB를 올리지 않게). */
  release(need?: FarLight): void {
    this.asked = need;
    this.trim(need);
  }

  /** 끼운 것과 keep만 남긴다. */
  private trim(keep?: FarLight): void {
    for (const [kind, tex] of this.lights) {
      if (kind === this.shown || kind === keep) continue;
      tex.dispose();
      this.lights.delete(kind);
    }
  }

  private skyShare(signal?: AbortSignal): Promise<Uint8Array> {
    const { side, layers } = ALPS_META.far;
    return (this.sky ??= pixels(alpsUrl('far_sky.webp'), signal).then((p) => channel(p.data, 0, (side / 2) ** 2 * layers), (e: unknown) => {
      this.sky = undefined;
      throw e;
    }));
  }

  private async fetchArray(pool: AtlasPool, kind: 'color' | FarLight, signal?: AbortSignal): Promise<Atlas> {
    const { side, layers, stack } = ALPS_META.far;
    const blocks = this.blocks[kind === 'color' ? 'color' : 'light'];
    const sky = kind === 'color' ? undefined : await this.skyShare(signal);
    const part = (side / 2) ** 2;
    const jobs: Promise<Uint8Array[][]>[] = [];
    for (let k = 0; k * stack < layers; k++) {
      const count = Math.min(stack, layers - k * stack);
      jobs.push(pool.run({ kind: kind === 'color' ? 'color' : 'light', url: new URL(alpsUrl(`far_${k}_${kind}.webp`), location.href).href, side, count, compress: blocks, sky: sky?.slice(k * stack * part, (k * stack + count) * part) }));
    }
    const all = (await Promise.all(jobs)).flat();
    const levels = all[0]!.map((first, m) => {
      const data = new Uint8Array(first.length * all.length);
      all.forEach((mips, l) => data.set(mips[m]!, l * first.length));
      return { data, width: side >> m, height: side >> m };
    });
    let tex: Atlas;
    if (blocks) {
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
    for (const t of this.lights.values()) t.dispose();
    this.lights.clear();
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
