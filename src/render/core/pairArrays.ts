import { CompressedArrayTexture, RED_GREEN_RGTC2_Format, UnsignedByteType, type CompressedPixelFormat, type WebGLRenderer } from 'three';

const known = new WeakMap<WebGLRenderer, boolean>();

/**
 * 두 채널 블록 압축(BC5)을 층이 있는 그림에도 쓸 수 있는가. 파이어폭스는 확장이 있다고 하면서 층이 있는 그림에는 받지 않고,
 * 그런 그림은 오류 없이 0으로 읽힌다 → 확장만 묻지 않고 한 칸짜리로 한 번 해 본다. 거짓이면 그 그림만 압축하지 않고 올린다.
 */
export function pairArrays(renderer: WebGLRenderer): boolean {
  let ok = known.get(renderer);
  if (ok === undefined) {
    ok = renderer.extensions.has('EXT_texture_compression_rgtc') && accepts(renderer);
    known.set(renderer, ok);
  }
  return ok;
}

function accepts(renderer: WebGLRenderer): boolean {
  const gl = renderer.getContext();
  for (let k = 0; k < 8 && gl.getError() !== gl.NO_ERROR; k++); // 앞서 쌓인 것은 버린다(종류마다 하나씩 남는다)
  const probe = new CompressedArrayTexture([{ data: new Uint8Array(16), width: 4, height: 4 }], 4, 4, 1, RED_GREEN_RGTC2_Format as CompressedPixelFormat, UnsignedByteType);
  probe.needsUpdate = true;
  renderer.initTexture(probe);
  const ok = gl.getError() === gl.NO_ERROR;
  probe.dispose();
  return ok;
}
