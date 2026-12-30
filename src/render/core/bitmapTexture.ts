import { ImageBitmapLoader, NoColorSpace, SRGBColorSpace, Texture } from 'three';
import { askAgain } from '../../core/askAgain';

/**
 * 구워 둔 판 그림(나무 · 관중) 한 장. 이미지 비트맵(알파 미리곱 없음)이라 투명한 곳에 번져 둔 색이 지워지지 않아 밉맵 가장자리가 검게 물들지 않는다.
 */
export async function bitmapTexture(url: string, srgb: boolean): Promise<Texture> {
  const bitmap = await askAgain(() => new ImageBitmapLoader().setOptions({ premultiplyAlpha: 'none', colorSpaceConversion: 'none' }).loadAsync(url));
  const t = new Texture(bitmap);
  t.flipY = false;
  t.colorSpace = srgb ? SRGBColorSpace : NoColorSpace;
  t.anisotropy = 4;
  t.needsUpdate = true;
  return t;
}
