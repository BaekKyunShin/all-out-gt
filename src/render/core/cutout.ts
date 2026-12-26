import { Color, DataTexture, LinearFilter, LinearMipmapLinearFilter, Mesh, OrthographicCamera, PlaneGeometry, Scene, ShaderChunk, ShaderMaterial, WebGLRenderTarget, type WebGLRenderer } from 'three';

const DROP = 'if ( diffuseColor.a == 0.0 ) discard;';
const PAINT = 'gl_FragColor = vec4( outgoingLight, diffuseColor.a );';

/** 함께 셈하는 네 화소(2×2)가 모두 투명할 때만 먼저 버린다: 빈 곳은 전처럼 칠하지 않는다. */
const DROP_EMPTY = /* glsl */ `float cutoutPair = diffuseColor.a + abs( dFdx( diffuseColor.a ) );
	if ( cutoutPair + abs( dFdy( cutoutPair ) ) == 0.0 ) discard;`;

/** 남은 투명한 화소는 색을 다 셈한 뒤에. 색을 조건에 넣는 까닭: 투명한지는 일찍 정해져서, 그것만 보면 드라이버가 버리기를 앞으로 당긴다. */
const DROP_LAST = /* glsl */ `
#if defined( USE_ALPHATEST ) && defined( ALPHA_TO_COVERAGE )
	if ( diffuseColor.a == 0.0 && gl_FragColor.r < 1.0e9 ) discard;
#endif`;

/**
 * 오려 내는 그림(풀 · 나무 · 덤불 · 철망 · 관중 — alphaTest + alphaToCoverage)의 가장자리가 틀리는 브라우저면 버리는 차례를 바꾼다(처음 그리기 전에 한 번).
 *
 * three는 투명한 화소를 버린 다음에 색을 셈한다. 맥의 파이어폭스(애플 OpenGL)는 이 둘을 함께 쓰면 버린 화소를 그 자리에서 멈춰, 살아남은 옆 화소가
 * 미분과 그림 크기(밉맵)를 엉뚱하게 고른다: 알프스의 잔디에 검은 점선이 깔리고 나무와 철망의 가장자리가 떴다(2026-12-27). 다른 브라우저는 옳게 그리고,
 * 차례를 바꾸면 풀이 많은 곳에서 3%쯤 느려진다 → 파이어폭스에서만 작은 그림으로 한 번 해 보고 정한다.
 */
export function steadyCutouts(renderer: WebGLRenderer, userAgent: string = navigator.userAgent): void {
  if (/firefox/i.test(userAgent) && cutoutsBleed(renderer)) dropLast();
}

/** three의 조각을 「색을 셈한 뒤 버리기」로 바꾼다. */
export function dropLast(): void {
  const { alphatest_fragment, opaque_fragment } = ShaderChunk;
  if (alphatest_fragment.includes(DROP_EMPTY)) return;
  if (!alphatest_fragment.includes(DROP) || !opaque_fragment.includes(PAINT)) throw new Error('dropLast: three의 조각이 바뀌었다');
  ShaderChunk.alphatest_fragment = alphatest_fragment.replace(DROP, DROP_EMPTY);
  ShaderChunk.opaque_fragment = opaque_fragment.replace(PAINT, `${PAINT}${DROP_LAST}`);
}

const SIZE = 32;

/** 흰 바탕에 흰 줄무늬를 오려 그려 본다. 줄인 크기는 모두 검은 그림이라, 크기를 잘못 고르면 검은 화소가 남는다. */
export function cutoutsBleed(renderer: WebGLRenderer): boolean {
  const map = new DataTexture(new Uint8Array(SIZE * SIZE * 4).fill(255), SIZE, SIZE);
  map.mipmaps = [32, 16, 8, 4, 2, 1].map((n, m) => ({ data: new Uint8Array(n * n * 4).fill(m ? 0 : 255), width: n, height: n }));
  map.magFilter = LinearFilter;
  map.minFilter = LinearMipmapLinearFilter;
  map.needsUpdate = true;
  const material = new ShaderMaterial({
    uniforms: { map: { value: map } },
    vertexShader: 'void main() { gl_Position = vec4( position.xy, 0.0, 1.0 ); }',
    fragmentShader: /* glsl */ `
uniform sampler2D map;
void main() {
  float a = 0.5 + 0.5 * sin( gl_FragCoord.x * 1.3 + gl_FragCoord.y * 0.7 );
  a = smoothstep( 0.5, 0.5 + fwidth( a ), a );
  if ( a == 0.0 ) discard;
  gl_FragColor = vec4( texture2D( map, gl_FragCoord.xy / ${(SIZE * 2).toFixed(1)} ).rgb, a );
}`,
    alphaToCoverage: true,
  });
  const plane = new PlaneGeometry(2, 2);
  const scene = new Scene();
  scene.background = new Color(1, 1, 1);
  scene.add(new Mesh(plane, material));
  const target = new WebGLRenderTarget(SIZE, SIZE, { samples: 4, depthBuffer: false });
  renderer.setRenderTarget(target);
  renderer.render(scene, new OrthographicCamera());
  const px = new Uint8Array(SIZE * SIZE * 4);
  renderer.readRenderTargetPixels(target, 0, 0, SIZE, SIZE, px);
  renderer.setRenderTarget(null);
  for (const d of [map, material, plane, target]) d.dispose();
  return px.some((v, k) => k % 4 === 0 && v < 250);
}
