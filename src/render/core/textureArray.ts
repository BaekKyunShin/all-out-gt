import {
  DataArrayTexture,
  LinearFilter,
  LinearMipmapLinearFilter,
  NoColorSpace,
  RepeatWrapping,
  RGBAFormat,
  SRGBColorSpace,
  UnsignedByteType,
} from 'three';
import { askAgain } from '../../core/askAgain';

async function bitmapOf(url: string): Promise<ImageBitmap> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: ${res.status}`);
  return createImageBitmap(await res.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
}

/**
 * 같은 크기의 이미지 여러 장 → 텍스처 배열(층마다 한 장). 셰이더에서 층 번호로 골라 쓰므로
 * 재질이 하나라 그리기 횟수가 늘지 않는다. 배열 텍스처는 flipY가 안 되므로 직접 뒤집어 v=1이 이미지 위쪽이 되게 한다.
 */
export async function loadTextureArray(urls: readonly string[], size: number, srgb: boolean, anisotropy = 8): Promise<DataArrayTexture> {
  const layerBytes = size * size * 4;
  const data = new Uint8Array(layerBytes * urls.length);
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const g = canvas.getContext('2d', { willReadFrequently: true })!;
  const bitmaps = await Promise.all(urls.map((url) => askAgain(() => bitmapOf(url))));
  bitmaps.forEach((bmp, layer) => {
    g.clearRect(0, 0, size, size);
    g.drawImage(bmp, 0, 0, size, size);
    bmp.close();
    const px = g.getImageData(0, 0, size, size).data;
    const rowBytes = size * 4;
    for (let r = 0; r < size; r++) {
      const src = r * rowBytes;
      const dst = layer * layerBytes + (size - 1 - r) * rowBytes;
      data.set(px.subarray(src, src + rowBytes), dst);
    }
  });
  const tex = new DataArrayTexture(data, size, size, urls.length);
  tex.format = RGBAFormat;
  tex.type = UnsignedByteType;
  tex.wrapS = RepeatWrapping;
  tex.wrapT = RepeatWrapping;
  tex.magFilter = LinearFilter;
  tex.minFilter = LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = anisotropy;
  tex.colorSpace = srgb ? SRGBColorSpace : NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}
