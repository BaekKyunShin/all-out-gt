import { assetUrl } from '../core/assetUrl';
import meta from './carThumbsMeta.json';

/**
 * 차 옆모습 썸네일(차고 띠·메인 요약 카드). `node scripts/assets/car-thumbs.mjs`가 굽는다.
 * 모든 장이 같은 틀·같은 축척·같은 접지선이라, 같은 크기로 나란히 놓기만 하면 바퀴가 한 줄에 서고 차 크기 차이가 그대로 보인다.
 * 투명 배경이고 차 앞이 오른쪽을 본다. 차 모델의 파생물이라 원본과 같은 라이선스 조건이다(`public/assets/credits.json`).
 */
export const CAR_THUMB = {
  /** 이미지 크기(px). 레티나 기준이라 화면에는 절반(480 × 160)으로 쓴다. */
  width: meta.width,
  height: meta.height,
  /** 바퀴가 바닥에 닿는 줄(이미지 위에서부터, px). 그 아래는 옅은 접지 그림자뿐이다. */
  groundY: meta.groundY,
  /** 축척(이미지 px / m, 차 중심면 기준). 모든 차에 같다. */
  pxPerMeter: meta.pxPerMeter,
} as const;

/** 썸네일 안에서 차체가 차지하는 자리(px): 왼쪽 끝·오른쪽 끝(다음 칸)·위 끝. 아래 끝은 `CAR_THUMB.groundY`. */
export interface CarThumbBox {
  x0: number;
  x1: number;
  y0: number;
}

const BOXES: Partial<Record<string, CarThumbBox>> = meta.cars;

export function carThumbUrl(id: string): string {
  return assetUrl(`assets/cars/thumbs/${id}.webp`);
}

/** 차체에 색을 입히는 두 빛의 층(carTint.ts). 같은 스크립트가 그림과 함께 굽는다. */
export function carTintUrl(id: string): string {
  return assetUrl(`assets/cars/thumbs/${id}.tint.z`);
}

/** 차체 경계(차체에 딱 맞춰 자르거나 가운데를 잡을 때). 썸네일이 없는 차는 undefined. */
export function carThumbBox(id: string): CarThumbBox | undefined {
  return BOXES[id];
}
