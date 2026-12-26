import { DataArrayTexture, LinearFilter, LinearMipmapLinearFilter, NoColorSpace, RepeatWrapping, type Texture } from 'three';
import { pixels } from '../land/atlas';
import type { CanyonFiles } from './files';
import { plainTexture } from './plain';

/** 가까운 결의 층(scripts/assets/canyon/detail.mjs의 차례). */
export const DETAIL = { rock: 0, stones: 1, sand: 2, layered: 3 } as const;
const SIZE = 512;
const COUNT = Object.keys(DETAIL).length;

export interface DetailUniforms {
  canyonDetail: { value: Texture };
}

/** 결을 받기 전(그리고 끝내 못 받았을 때)의 값: 색도 면도 건드리지 않는다. */
export const plainDetail = (): Texture => plainTexture(undefined, COUNT);

export const DETAIL_PARS = /* glsl */ `
uniform sampler2DArray canyonDetail;
/** 결 한 번: x = 밝기 배율, y = 붉은 기 배율, zw = 면의 기울기. 미분을 밖에서 받아 분기 안에서도 쓴다. */
vec4 grain(vec2 p, vec2 dx, vec2 dy, float scale, float layer) {
  vec4 t = textureGrad(canyonDetail, vec3(p * scale, layer), dx * scale, dy * scale);
  return vec4(t.xy * 1.9922, t.zw * 2.0 - 1.0);
}
`;

/** 색 배율(R·G·B, 128 = 1배)과 노멀 그림 → 한 번에 읽는 네 채널: 밝기 · 붉은 기 · 기울기 둘. */
export async function loadDetail(files: CanyonFiles): Promise<DataArrayTexture> {
  const [ratio, bump] = await Promise.all((['detail_ratio.webp', 'detail_normal.webp'] as const).map(async (f) => pixels(await files.blob(f))));
  const n = SIZE * SIZE * COUNT;
  const out = new Uint8Array(n * 4);
  const [a, b] = [ratio!.data, bump!.data];
  for (let k = 0; k < n * 4; k += 4) {
    out[k] = 0.2126 * a[k]! + 0.7152 * a[k + 1]! + 0.0722 * a[k + 2]!;
    out[k + 1] = Math.min(255, (128 * a[k]!) / Math.max(1, a[k + 1]!));
    out[k + 2] = b[k]!;
    out[k + 3] = b[k + 1]!;
  }
  const t = new DataArrayTexture(out, SIZE, SIZE, COUNT);
  t.colorSpace = NoColorSpace;
  t.wrapS = t.wrapT = RepeatWrapping;
  t.magFilter = LinearFilter;
  t.minFilter = LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 4;
  t.needsUpdate = true;
  return t;
}
