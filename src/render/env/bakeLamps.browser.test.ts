import { FloatType, Group, Mesh, MeshStandardMaterial, OrthographicCamera, PlaneGeometry, Scene, WebGLRenderer, WebGLRenderTarget } from 'three';
import { afterAll, describe, expect, it } from 'vitest';
import { resolveConditions } from '../../data/conditions';
import { GLOBAL_UNIFORMS, patchMaterial } from '../core/materialPatch';
import { qualitySettings } from '../core/quality';
import { Environment } from './environment';

/** 등이 비추는 넓은 바닥을 반사맵에 넣고, 아래를 보는 흰 면이 받는 빛을 잰다. */
function under(renderer: WebGLRenderer, lampsOff: boolean): number {
  const scene = new Scene();
  const env = new Environment(scene, renderer, qualitySettings('low'));
  const floor = new Mesh(
    new PlaneGeometry(400, 400).rotateX(-Math.PI / 2),
    patchMaterial(new MeshStandardMaterial({ color: 0x000000 }), { key: 'lamp-floor', fragmentAfter: [['#include <emissivemap_fragment>', 'totalEmissiveRadiance += vec3(3.0) * uStreetLights;']] }),
  );
  const props = new Group();
  props.userData['keep'] = true;
  props.userData['eye'] = [0, 2, 0];
  if (lampsOff) props.userData['lampsOff'] = true;
  props.add(floor);
  const c = resolveConditions('night', 'clear');
  env.apply(c, undefined, { bakeProps: props });
  // 굽고 나면 등은 다시 켜져 있다.
  expect(GLOBAL_UNIFORMS.uStreetLights.value).toBe(c.streetLights);

  const probe = new Scene();
  probe.environment = scene.environment;
  const face = new Mesh(new PlaneGeometry(2, 2), new MeshStandardMaterial({ color: 0xffffff, roughness: 1, metalness: 0 }));
  face.rotation.x = Math.PI / 2;
  probe.add(face);
  const cam = new OrthographicCamera(-1, 1, 1, -1, 0.1, 10);
  cam.position.set(0, -3, 0);
  cam.up.set(0, 0, 1);
  cam.lookAt(0, 0, 0);
  const target = new WebGLRenderTarget(8, 8, { type: FloatType });
  renderer.setRenderTarget(target);
  renderer.render(probe, cam);
  renderer.setRenderTarget(null);
  const px = new Float32Array(4);
  renderer.readRenderTargetPixels(target, 4, 4, 1, 1, px);
  target.dispose();
  return px[1]!;
}

describe('반사맵을 구울 때의 등(userData.lampsOff)', () => {
  const renderer = new WebGLRenderer({ canvas: document.createElement('canvas') });
  afterAll(() => {
    GLOBAL_UNIFORMS.uStreetLights.value = 0;
    renderer.dispose();
  });

  it('끄고 굽는 배경은 등 밑의 환한 바닥이 서킷 전체의 빛에 섞이지 않는다. 표시가 없으면 예전대로 섞인다', () => {
    const [on, off] = [under(renderer, false), under(renderer, true)];
    expect(on).toBeGreaterThan(0.3);
    expect(off).toBeLessThan(on * 0.1);
  });
});
