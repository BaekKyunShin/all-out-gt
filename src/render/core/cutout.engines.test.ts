import { DataTexture, InstancedMesh, LinearFilter, LinearMipmapLinearFilter, LinearSRGBColorSpace, Matrix4, MeshBasicMaterial, NearestFilter, OrthographicCamera, PlaneGeometry, Quaternion, RGBAFormat, Scene, ShaderChunk, UnsignedByteType, Vector3, WebGLRenderer, WebGLRenderTarget, type Texture } from 'three';
import { describe, expect, it } from 'vitest';
import { cutoutsBleed, dropLast, steadyCutouts } from './cutout';

/** Node와 화면을 못 그리는 환경에서는 볼 것이 없다. */
const canvas = typeof document === 'undefined' ? undefined : document.createElement('canvas');
const gl = canvas?.getContext('webgl2');
const SIZE = 128;

/** 흰 바탕에 작은 판 256장을 비스듬히 세운다. 판에는 오려 낼 무늬(알파)가 있다. */
function cards(material: MeshBasicMaterial): Scene {
  const mesh = new InstancedMesh(new PlaneGeometry(0.16, 0.09), material, 256);
  const turn = new Quaternion();
  for (let k = 0; k < 256; k++) {
    turn.setFromAxisAngle(new Vector3(0, 0, 1), k * 1.7);
    mesh.setMatrixAt(k, new Matrix4().compose(new Vector3(((k % 16) + 0.5) / 8 - 1, (Math.floor(k / 16) + 0.5) / 8 - 1, 0), turn, new Vector3(1, 1, 1)));
  }
  const scene = new Scene();
  scene.add(mesh);
  return scene;
}

/** 풀잎처럼 끝이 가늘어지는 알파 무늬(hard = 있음과 없음뿐). */
function blades(hard = false): Texture {
  const N = 64;
  const data = new Uint8Array(N * N * 4).fill(255);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const a = Math.min(1, Math.max(0, 0.5 + 0.5 * Math.sin((x / N) * 9) - (y / N) * 0.6));
    data[(y * N + x) * 4 + 3] = hard ? (a > 0.5 ? 255 : 0) : Math.round(255 * a);
  }
  const t = new DataTexture(data, N, N, RGBAFormat, UnsignedByteType);
  t.magFilter = t.minFilter = hard ? NearestFilter : LinearFilter;
  t.needsUpdate = true;
  return t;
}

/** 원래 크기는 희고 줄인 크기들은 검은 그림: 크기를 잘못 고르면 검게 읽힌다. */
function deep(): Texture {
  const t = new DataTexture(new Uint8Array(64 * 64 * 4).fill(255), 64, 64, RGBAFormat, UnsignedByteType);
  t.mipmaps = [64, 32, 16, 8, 4, 2, 1].map((n, m) => ({ data: new Uint8Array(n * n * 4).fill(m ? 0 : 255), width: n, height: n }));
  t.generateMipmaps = false;
  t.magFilter = LinearFilter;
  t.minFilter = LinearMipmapLinearFilter;
  t.needsUpdate = true;
  return t;
}

function draw(renderer: WebGLRenderer, scene: Scene, samples: number): Uint8Array {
  const target = new WebGLRenderTarget(SIZE, SIZE, { samples });
  renderer.setRenderTarget(target);
  renderer.setClearColor(0xffffff, 1);
  renderer.render(scene, new OrthographicCamera(-1, 1, 1, -1, -1, 1));
  const px = new Uint8Array(SIZE * SIZE * 4);
  renderer.readRenderTargetPixels(target, 0, 0, SIZE, SIZE, px);
  renderer.setRenderTarget(null);
  target.dispose();
  return px;
}

describe.runIf(gl)('오려 내는 그림(풀 · 나무 · 철망)의 가장자리', () => {
  const renderer = gl ? new WebGLRenderer({ canvas: canvas!, context: gl }) : undefined!;
  if (renderer) renderer.outputColorSpace = LinearSRGBColorSpace;

  // 맥의 파이어폭스: 알프스의 잔디에 검은 점선이 깔리고 나무와 철망의 가장자리가 떴다.
  it('투명해서 버린 화소의 옆에서도, 그 뒤에 읽는 그림을 제 크기로 읽는다. 옳게 그리는 브라우저는 three의 차례 그대로다', () => {
    const before = ShaderChunk.alphatest_fragment;
    const bleeds = cutoutsBleed(renderer);
    if (!/firefox/i.test(navigator.userAgent)) expect(bleeds).toBe(false);
    steadyCutouts(renderer);
    expect(ShaderChunk.alphatest_fragment === before).toBe(!bleeds);
    const material = new MeshBasicMaterial({ map: blades(), alphaTest: 0.5, alphaToCoverage: true });
    material.onBeforeCompile = (shader) => {
      shader.uniforms['deep'] = { value: deep() };
      shader.fragmentShader = `uniform sampler2D deep;\n${shader.fragmentShader}`
        .replace('#include <alphatest_fragment>', '#include <alphatest_fragment>\nvec3 read = texture2D( deep, gl_FragCoord.xy / 256.0 ).rgb;')
        .replace('#include <opaque_fragment>', 'outgoingLight = read;\n#include <opaque_fragment>');
    };
    const px = draw(renderer, cards(material), 4);
    let dark = 0;
    for (let k = 0; k < px.length; k += 4) if (px[k]! < 250) dark++;
    expect(dark).toBe(0);
  });

  it('차례를 바꿔도 여러 번 찍지 않는 화면(차에 비치는 풍경 · 품질 낮음)에서 오려 낸 자리는 비어 있다', () => {
    dropLast();
    const map = blades(true);
    const shown = (alphaToCoverage: boolean): Uint8Array => draw(renderer, cards(new MeshBasicMaterial({ map, color: 0x000000, alphaTest: 0.5, alphaToCoverage })), 0);
    const [now, plain] = [shown(true), shown(false)];
    let other = 0;
    let drawn = 0;
    for (let k = 0; k < now.length; k += 4) {
      if (now[k] !== plain[k]) other++;
      if (now[k]! < 128) drawn++;
    }
    // 버리는 차례를 건드리지 않은 재질과 같은 화소에만 그려진다
    expect(other).toBe(0);
    expect(drawn).toBeGreaterThan(500);
  });
});
