import { BoxGeometry, Color, DirectionalLight, DoubleSide, Group, HemisphereLight, Mesh, MeshPhysicalMaterial, PerspectiveCamera, Scene, TorusKnotGeometry, WebGLRenderer, type Material } from 'three';
import { describe, expect, it } from 'vitest';
import { patchMaterial } from '../core/materialPatch';
import { drawnTwice, facesOf, splitMesh } from './twoFaces';

const SIZE = 160;

/** 유리 두 겹(앞뒤가 겹쳐 비친다)과 그 안의 상자. split이면 뒷면 · 앞면 메시로 나눈다. */
function glassy(split: boolean): { scene: Scene; materials: Material[] } {
  const scene = new Scene();
  scene.background = new Color(0.2, 0.3, 0.5);
  scene.add(new HemisphereLight(0xffffff, 0x334455, 1));
  const sun = new DirectionalLight(0xffffff, 2);
  sun.position.set(2, 3, 4);
  scene.add(sun, new Mesh(new BoxGeometry(0.6, 0.6, 0.6), new MeshPhysicalMaterial({ color: 0xcc8844 })));
  const car = new Group();
  scene.add(car);
  const materials: Material[] = [];
  for (const [k, color] of [0x88ccff, 0xff4433].entries()) {
    // 셰이더에 끼운 조각과 유니폼도 그대로여야 한다
    const m = patchMaterial(new MeshPhysicalMaterial({ color, transparent: true, opacity: 0.45, roughness: 0.2, side: DoubleSide, depthWrite: false }), {
      key: `two-faces-test-${k}`,
      uniforms: { uTint: { value: 0.8 } },
      fragmentHeader: 'uniform float uTint;',
      fragmentAfter: [['#include <color_fragment>', 'diffuseColor.g *= uTint;']],
    });
    const mesh = new Mesh(new TorusKnotGeometry(0.7 + k * 0.35, 0.16, 90, 14), m);
    car.add(mesh);
    if (split) {
      const faces = facesOf(m);
      splitMesh(mesh, faces);
      materials.push(faces.back, faces.front);
    } else materials.push(m);
  }
  return { scene, materials };
}

describe('투명한 양면 재질을 뒷면 · 앞면 메시로 나누기', () => {
  it('three가 두 번에 나눠 그리는 재질만 고른다', () => {
    expect(drawnTwice(new MeshPhysicalMaterial({ transparent: true, side: DoubleSide }))).toBe(true);
    expect(drawnTwice(new MeshPhysicalMaterial({ transparent: true, side: DoubleSide, forceSinglePass: true }))).toBe(false);
    expect(drawnTwice(new MeshPhysicalMaterial({ transparent: true }))).toBe(false);
    expect(drawnTwice(new MeshPhysicalMaterial({ side: DoubleSide }))).toBe(false);
  });

  // three는 이런 재질을 그릴 때마다 새것으로 표시해 프로그램을 다시 고른다: 가까운 상대 차 셋이면 프레임마다 120번, JS 시간의 3분의 1(2026-12-27).
  it('그림은 화소까지 같고, 그려도 재질이 새것으로 표시되지 않는다', () => {
    const renderer = new WebGLRenderer({ canvas: document.createElement('canvas'), preserveDrawingBuffer: true });
    renderer.setSize(SIZE, SIZE, false);
    const camera = new PerspectiveCamera(45, 1, 0.1, 20);
    camera.position.set(1.6, 1.1, 2.6);
    camera.lookAt(0, 0, 0);
    const gl = renderer.getContext();
    const draw = ({ scene, materials }: ReturnType<typeof glassy>): { px: Uint8Array; calls: number; renewed: number } => {
      renderer.render(scene, camera);
      const before = materials.map((m) => m.version);
      renderer.render(scene, camera);
      const px = new Uint8Array(SIZE * SIZE * 4);
      gl.readPixels(0, 0, SIZE, SIZE, gl.RGBA, gl.UNSIGNED_BYTE, px);
      return { px, calls: renderer.info.render.calls, renewed: materials.reduce((n, m, i) => n + m.version - before[i]!, 0) };
    };
    const three = draw(glassy(false)), ours = draw(glassy(true));
    expect(three.renewed).toBeGreaterThan(0);
    expect(ours.renewed).toBe(0);
    expect(ours.calls).toBe(three.calls);
    let other = 0;
    for (let k = 0; k < ours.px.length; k++) if (ours.px[k] !== three.px[k]) other++;
    expect(other).toBe(0);
    renderer.dispose();
  });
});
