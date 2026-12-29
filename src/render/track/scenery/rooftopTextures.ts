import type { DataArrayTexture } from 'three';
import { sharedLoad } from '../../../core/askAgain';
import { assetUrl } from '../../../core/assetUrl';
import { sceneLoad } from '../../core/pendingLoads';
import { loadTextureArray } from '../../core/textureArray';

/** 옥상·설비 실사 텍스처 층 순서(scripts/assets/rooftops.mjs). 콘크리트는 기존 방호벽 텍스처를 같이 쓴다. */
export const ROOF_LAYERS = ['roof', 'metal', 'corrugated', 'concrete', 'wood', 'grass'] as const;
export type RoofLayer = (typeof ROOF_LAYERS)[number];

export interface RoofTextureUniforms {
  uRoofColor: { value: DataArrayTexture | null };
  uRoofNormal: { value: DataArrayTexture | null };
  uRoofOrm: { value: DataArrayTexture | null };
  /** 0 = 아직 안 옴(계산 색만), 1 = 사진 텍스처 사용. */
  uRoofReady: { value: number };
}

/** GLSL에서 쓰는 층 번호 상수. */
export const ROOF_LAYER_GLSL = ROOF_LAYERS.map((k, i) => `#define RL_${k.toUpperCase()} ${i}.0`).join('\n');

/** 셰이더 공용 선언(텍스처 배열 + 층 상수). */
export const ROOF_TEXTURE_GLSL = /* glsl */ `
uniform highp sampler2DArray uRoofColor;
uniform highp sampler2DArray uRoofNormal;
uniform highp sampler2DArray uRoofOrm;
uniform float uRoofReady;
${ROOF_LAYER_GLSL}
`;

const shared: RoofTextureUniforms = {
  uRoofColor: { value: null },
  uRoofNormal: { value: null },
  uRoofOrm: { value: null },
  uRoofReady: { value: 0 },
};

const roofArrays = sharedLoad(() => {
  const url = (k: RoofLayer, map: string) => assetUrl(k === 'concrete' ? `assets/textures/concrete_${map}.jpg` : `assets/rooftop/${k}_${map}.jpg`);
  return Promise.all([
    loadTextureArray(ROOF_LAYERS.map((k) => url(k, 'color')), 512, true),
    loadTextureArray(ROOF_LAYERS.map((k) => url(k, 'normal')), 512, false),
    loadTextureArray(ROOF_LAYERS.map((k) => url(k, 'orm')), 512, false),
  ]);
});

/** 옥상 텍스처 배열 유니폼(한 번만 받아 건물·소품 재질이 같은 객체를 나눠 쓴다. 지난번에 받지 못했으면 다시 받는다). */
export function roofTextureUniforms(): RoofTextureUniforms {
  if (typeof document !== 'undefined' && !shared.uRoofReady.value) {
    void sceneLoad(
      roofArrays().then(([color, normal, orm]) => {
        shared.uRoofColor.value = color;
        shared.uRoofNormal.value = normal;
        shared.uRoofOrm.value = orm;
        shared.uRoofReady.value = 1;
      }),
    ).catch(() => undefined);
  }
  return shared;
}
