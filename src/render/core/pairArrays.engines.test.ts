import { CompressedArrayTexture, DataArrayTexture, LinearSRGBColorSpace, Mesh, OrthographicCamera, PlaneGeometry, RED_GREEN_RGTC2_Format, RGFormat, Scene, ShaderMaterial, UnsignedByteType, WebGLRenderer, type CompressedPixelFormat } from 'three';
import { describe, expect, it } from 'vitest';
import { pairArrays } from './pairArrays';

/** Node와 화면을 못 그리는 환경에서는 볼 것이 없다. */
const canvas = typeof document === 'undefined' ? undefined : document.createElement('canvas');
const gl = canvas?.getContext('webgl2', { preserveDrawingBuffer: true });

// 파이어폭스는 두 채널 블록 압축을 할 수 있다고 하면서 층이 있는 그림에는 받지 않는다: 알프스의 산이 모두 그늘로, 협곡의 절벽이 밋밋하게 보였다.
describe.runIf(gl)('두 채널 그림 여러 층(산의 빛 · 절벽의 요철)', () => {
  it('이 브라우저가 받는 꼴로 담으면 넣은 값이 그대로 읽힌다', () => {
    const renderer = new WebGLRenderer({ canvas, context: gl! });
    renderer.outputColorSpace = LinearSRGBColorSpace;
    const packed = pairArrays(renderer);
    if (renderer.extensions.has('EXT_texture_compression_rgtc') && !/firefox/i.test(navigator.userAgent)) expect(packed).toBe(true);
    const [x, y] = [200, 60];
    const layer = packed ? [x, x, 0, 0, 0, 0, 0, 0, y, y, 0, 0, 0, 0, 0, 0] : Array.from({ length: 32 }, (_, k) => (k % 2 ? y : x));
    const data = Uint8Array.from([...layer.map(() => 0), ...layer]);
    const map = packed
      ? new CompressedArrayTexture([{ data, width: 4, height: 4 }], 4, 4, 2, RED_GREEN_RGTC2_Format as CompressedPixelFormat, UnsignedByteType)
      : Object.assign(new DataArrayTexture(data, 4, 4, 2), { format: RGFormat });
    map.needsUpdate = true;
    const material = new ShaderMaterial({
      uniforms: { map: { value: map } },
      vertexShader: 'void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: 'uniform sampler2DArray map;\nvoid main() { gl_FragColor = vec4(texture(map, vec3(0.5, 0.5, 1.0)).rg, 0.0, 1.0); }',
    });
    const scene = new Scene();
    scene.add(new Mesh(new PlaneGeometry(2, 2), material));
    renderer.setSize(4, 4, false);
    renderer.render(scene, new OrthographicCamera());
    const px = new Uint8Array(4);
    gl!.readPixels(1, 1, 1, 1, gl!.RGBA, gl!.UNSIGNED_BYTE, px);
    expect([...px]).toEqual([x, y, 0, 255]);
    expect(gl!.getError()).toBe(gl!.NO_ERROR);
    map.dispose();
    renderer.dispose();
  });
});
