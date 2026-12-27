import { DataArrayTexture, DataTexture, NoColorSpace, SRGBColorSpace, type Texture } from 'three';

/** 구운 그림의 평균색(sRGB). */
export const PLAIN = { rock: [162, 112, 86], soil: [170, 121, 93] } as const;

/**
 * 그림이 오기 전과 끝내 못 받았을 때 대신 읽는 한 칸짜리 그림: 땅과 절벽은 제 모양대로 서고 무늬만 없다.
 * (그림이 없다고 메시를 빼면 남은 흙 조각과 덤불이 허공에 뜬다.) value가 없으면 결도 기울기도 없는 값(128).
 */
export function plainTexture(value?: readonly [number, number, number], layers?: number): Texture {
  const texel = value ? [...value, 255] : [128, 128, 128, 128];
  const data = Uint8Array.from({ length: 4 * (layers ?? 1) }, (_, k) => texel[k % 4]!);
  const t = layers ? new DataArrayTexture(data, 1, 1, layers) : new DataTexture(data, 1, 1);
  t.colorSpace = value ? SRGBColorSpace : NoColorSpace;
  t.needsUpdate = true;
  return t;
}
