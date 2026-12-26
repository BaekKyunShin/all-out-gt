import { GLSL3, Mesh, OrthographicCamera, PlaneGeometry, RawShaderMaterial, WebGLRenderer, WebGLRenderTarget, type Texture } from 'three';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Cliffs } from './cliffs';
import { plainDetail } from './detail';
import type { CanyonFiles } from './files';
import { CanyonLight } from './light';
import { CANYON_META } from './meta';
import { PLAIN } from './plain';

let r: WebGLRenderer;
beforeAll(() => void (r = new WebGLRenderer({ canvas: document.createElement('canvas') })));
afterAll(() => r.dispose());

const { side, layers } = CANYON_META.wall;
/** 한 색 · 한 기울기뿐인 그림(밉마다). 블록 압축이면 BC1 · BC5, 아니면 화소 그대로. */
const solid = (rgb: readonly [number, number, number], tilt: number, { blocks, pairs }: Pick<CanyonFiles, 'blocks' | 'pairs'>): Uint8Array[][] => {
  const c = (Math.round((rgb[0] * 31) / 255) << 11) | (Math.round((rgb[1] * 63) / 255) << 5) | Math.round((rgb[2] * 31) / 255);
  const fill = (n: number, p: readonly number[]): Uint8Array => Uint8Array.from({ length: n }, (_, k) => p[k % p.length]!);
  const sides = Array.from({ length: Math.log2(side) - 1 }, (_, m) => side >> m);
  return [
    blocks ? sides.map((s) => fill((s * s) / 2, [c & 255, c >> 8, c & 255, c >> 8, 0, 0, 0, 0])) : [fill(side * side * 4, [...rgb, 255])],
    pairs ? sides.map((s) => fill(s * s, [tilt, tilt, 0, 0, 0, 0, 0, 0])) : [fill(side * side * 2, [tilt, tilt])],
  ];
};

/** 절벽 재질이 읽는 그림의 한 층 가운데(색은 sRGB 0~255, 요철은 저장된 값). */
function read(cliffs: Cliffs, layer: number, what: 'wallColor' | 'wallTilt'): number[] {
  const map = (cliffs as unknown as { uniforms: Record<typeof what, { value: Texture }> }).uniforms[what].value;
  const quad = new Mesh(new PlaneGeometry(2, 2), new RawShaderMaterial({
    glslVersion: GLSL3,
    uniforms: { map: { value: map }, layer: { value: layer } },
    vertexShader: 'in vec3 position;\nvoid main() { gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: `precision highp float;\nprecision highp sampler2DArray;\nuniform sampler2DArray map;\nuniform float layer;\nout vec4 o;\nvoid main() { o = vec4(pow(texture(map, vec3(0.5, 0.5, layer)).rgb, vec3(${what === 'wallColor' ? '1.0 / 2.2' : '1.0'})), 1.0); }`,
  }));
  const target = new WebGLRenderTarget(1, 1);
  r.setRenderTarget(target);
  r.render(quad, new OrthographicCamera());
  const px = new Uint8Array(4);
  r.readRenderTargetPixels(target, 0, 0, 1, 1, px);
  r.setRenderTarget(null);
  target.dispose();
  quad.geometry.dispose();
  quad.material.dispose();
  return [...px.slice(0, 3)];
}
const colorOf = (cliffs: Cliffs, layer: number): number[] => read(cliffs, layer, 'wallColor');
const near = (a: readonly number[], b: readonly number[]): boolean => a.every((v, k) => Math.abs(v - b[k]!) <= 9);

describe('Cliffs(절벽 그림 올리기)', () => {
  it.each([
    ['블록 압축', { blocks: true, pairs: true }],
    ['층이 있는 두 채널 그림을 압축해 받지 않는 브라우저(파이어폭스)', { blocks: true, pairs: false }],
    ['압축을 못 읽는 GPU', { blocks: false, pairs: false }],
  ])('%s: 못 받은 층만 바위의 평균색으로 메우고, 받은 층은 제 색과 요철이다. 다시 부르면 못 받은 층만 묻는다', async (_, how) => {
    const green = [40, 200, 60] as const;
    const picture = solid(green, 200, how);
    const asked: number[] = [];
    const files = { ...how, wall: (l: number) => (asked.push(l), l === 3 ? Promise.reject(new Error('404')) : Promise.resolve(picture)) } as unknown as CanyonFiles;
    const cliffs = new Cliffs(r, new CanyonLight().uniforms, { canyonDetail: { value: plainDetail() } });
    expect(near(colorOf(cliffs, 5), PLAIN.rock), '오기 전').toBe(true);
    await expect(cliffs.load(files)).rejects.toThrow('404');
    expect(near(colorOf(cliffs, 5), PLAIN.rock), '다 오기 전에는 끼우지 않는다').toBe(true);
    await expect(cliffs.load(files)).rejects.toThrow('404');
    expect(asked.slice(layers)).toEqual([3]);
    cliffs.patch(files);
    expect([0, 3, 5, layers - 1].map((l) => (near(colorOf(cliffs, l), green) ? '받은 색' : near(colorOf(cliffs, l), PLAIN.rock) ? '바위색' : colorOf(cliffs, l)))).toEqual(['받은 색', '바위색', '받은 색', '받은 색']);
    expect([3, 5].map((l) => read(cliffs, l, 'wallTilt').slice(0, 2))).toEqual([[128, 128], [200, 200]]);
    expect(r.getContext().getError()).toBe(0);
    cliffs.dispose();
  }, 60_000);
});
