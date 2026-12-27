import { BufferGeometry, Color, DataUtils, DirectionalLight, Float32BufferAttribute, HalfFloatType, Mesh, OrthographicCamera, Scene, WebGLRenderer, WebGLRenderTarget } from 'three';
import { describe, expect, it } from 'vitest';
import { createPartsMaterial } from './partsMaterial';

const SIZE = 256;

/** Node와 화면을 못 그리는 환경에서는 볼 것이 없다. */
const gl = typeof document === 'undefined' ? undefined : document.createElement('canvas').getContext('webgl2');

/**
 * 매끈한 금속 조각들: 색이 꼭짓점마다 다르다(가벼운 차 모델은 그림의 색을 꼭짓점에 옮겨 적는다).
 * thin = 밝은 꼭짓점과 어두운 꼭짓점 사이의 폭(화면 화소). 화소보다 가늘면 화소 한가운데가 삼각형 밖에 놓인다.
 * rim = 고무와 휠이 만나는 자리: 금속성과 코팅도 꼭짓점마다 다르다.
 */
function slivers(thin: number, rim: boolean): BufferGeometry {
  const pos: number[] = [], nor: number[] = [], col: number[] = [], pbr: number[] = [];
  const px = 2 / SIZE;
  for (let k = 0; k < 40; k++) {
    const a = k * 0.61, at = [((k % 8) + 0.5) / 4 - 1, (Math.floor(k / 8) + 0.5) / 2.5 - 1] as const;
    const along = [Math.cos(a) * 0.1, Math.sin(a) * 0.1] as const, across = [(-Math.sin(a) * thin * px) / 2, (Math.cos(a) * thin * px) / 2] as const;
    pos.push(at[0] + along[0], at[1] + along[1], 0, at[0] + across[0], at[1] + across[1], 0, at[0] - across[0], at[1] - across[1], 0);
    for (let v = 0; v < 3; v++) nor.push(0, 0, 1);
    col.push(0.4, 0.4, 0.4, 0.8, 0.8, 0.8, 0.02, 0.02, 0.02);
    if (rim) pbr.push(0.35, 0.5, 0.5, 0, 0.35, 1, 1, 0, 0.35, 0, 0, 0);
    else pbr.push(0.35, 1, 0, 0, 0.35, 1, 0, 0, 0.35, 1, 0, 0);
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new Float32BufferAttribute(nor, 3));
  g.setAttribute('color', new Float32BufferAttribute(col, 3));
  g.setAttribute('aPbr', new Float32BufferAttribute(pbr, 4));
  return g;
}

/** 가장 밝은 화소(HDR 값). */
function brightest(renderer: WebGLRenderer, g: BufferGeometry): number {
  const scene = new Scene();
  scene.background = new Color(0, 0, 0);
  const light = new DirectionalLight(0xffffff, 3);
  light.position.set(0.1, 0.1, 1);
  scene.add(new Mesh(g, createPartsMaterial()), light);
  const target = new WebGLRenderTarget(SIZE, SIZE, { samples: 4, type: HalfFloatType });
  const camera = new OrthographicCamera(-1, 1, 1, -1, 0.1, 10);
  camera.position.z = 5;
  renderer.setRenderTarget(target);
  renderer.render(scene, camera);
  const px = new Uint16Array(SIZE * SIZE * 4);
  renderer.readRenderTargetPixels(target, 0, 0, SIZE, SIZE, px);
  renderer.setRenderTarget(null);
  target.dispose();
  let top = 0;
  for (let k = 0; k < px.length; k += 4) top = Math.max(top, DataUtils.fromHalfFloat(px[k]!));
  return top;
}

describe.runIf(gl)('차 부품 묶음 재질', () => {
  // 상대 차의 모서리가 한 프레임씩 하얗게 번쩍였다(2026-12-27, 모든 브라우저): 화소보다 가는 삼각형에서 색이 꼭짓점 값의 밖으로 튀어 반사가 수십 배가 됐다.
  it.each([
    ['색', false],
    ['금속성과 코팅', true],
  ])('화소보다 가는 삼각형도 넓은 삼각형보다 밝게 튀지 않는다(꼭짓점마다 %s이 다른 곳)', (_what, rim) => {
    const renderer = new WebGLRenderer({ canvas: document.createElement('canvas') });
    const wide = brightest(renderer, slivers(20, rim));
    expect(wide).toBeGreaterThan(0.1);
    // 가장 밝은 꼭짓점이 0.8이라, 색이 0~1 안에 머물면 1.25배까지다(맥의 파이어폭스는 centroid를 무시한다)
    for (const thin of [0.6, 0.3, 0.1, 0.05]) expect(brightest(renderer, slivers(thin, rim)), `폭 ${thin}화소`).toBeLessThan(wide * 1.3);
    renderer.dispose();
  });
});
