import { DoubleSide, Mesh, MeshBasicMaterial, MeshDepthMaterial, Vector3, type BufferGeometry } from 'three';
import { patchMaterial, type PatchOptions } from '../../../core/materialPatch';
import type { FloodUniforms } from './floodlights';

/** 땅을 해 쪽으로 민 거리(m). 관중석 높이(15m)를 넘고 그림자 광원(350m)보다 가깝다. */
const LIFT = 220;

/** 막의 한 자리가 볕인지 묻는 셰이더 조각(볕이면 그림자맵에 찍지 않는다). */
export interface ShadeTest {
  key: string;
  uniforms: PatchOptions['uniforms'];
  pars: string;
  /** 볕이면 참. vShadeAt = 땅의 자리, vShadeTop = 해 쪽으로 민 자리(세계 좌표). */
  lit: string;
}

/** 땅에 구운 그늘로 묻는다. 그늘을 드리우는 산이 막보다 멀 때만 맞다(가까우면 막이 산 앞에 서서 산의 볕 드는 면까지 가린다). */
export const bakedShade = (floods: FloodUniforms): ShadeTest => ({
  key: 'baked',
  uniforms: { ...floods },
  pars: 'uniform sampler2D floodMap;\nuniform vec3 floodBox;\n',
  lit: 'texture2D(floodMap, (vShadeAt.xz - floodBox.xy) / floodBox.z).g > 0.5',
});

/**
 * 산 그늘을 차와 구조물에도 드리운다: 성긴 땅을 해 쪽으로 그대로 민 막이, 산에 가려 해가 들지 않는 칸에서만 그림자맵에 찍힌다.
 * 해가 보면 땅과 정확히 겹치므로 그늘의 자리가 땅에 구운 그늘과 같다. 화면에는 그리지 않는다.
 * sun이 0이면 끈다(보이기를 끄고 켜면 저녁에 처음 켤 때 셰이더를 짓느라 멈춘다). lift = 미는 거리(m).
 */
export function hillShade(geometry: BufferGeometry, test: ShadeTest): { mesh: Mesh; sun: Vector3; lift: { value: number }; dispose(): void } {
  const sun = { value: new Vector3() };
  const lift = { value: LIFT };
  const hidden = patchMaterial(new MeshBasicMaterial({ colorWrite: false, depthWrite: false, side: DoubleSide }), {
    key: 'alps-shade-hidden',
    vertexAfter: [['#include <project_vertex>', 'gl_Position = vec4(2.0, 2.0, 2.0, 1.0);']],
  });
  const depth = patchMaterial(new MeshDepthMaterial({ side: DoubleSide }), {
    key: `hill-shade-${test.key}`,
    uniforms: { ...test.uniforms, uShadeSun: sun, uShadeLift: lift },
    vertexHeader: 'uniform vec3 uShadeSun;\nuniform float uShadeLift;\nvarying vec3 vShadeAt;\nvarying vec3 vShadeTop;',
    vertexAfter: [['#include <project_vertex>', `{
  vShadeAt = (modelMatrix * vec4(position, 1.0)).xyz;
  vShadeTop = vShadeAt + uShadeSun * uShadeLift;
  gl_Position = dot(uShadeSun, uShadeSun) > 0.0 ? projectionMatrix * viewMatrix * vec4(vShadeTop, 1.0) : vec4(2.0, 2.0, 2.0, 1.0);
}`]],
    fragmentHeader: `varying vec3 vShadeAt;\nvarying vec3 vShadeTop;\n${test.pars}`,
    fragmentAfter: [['#include <map_fragment>', `if (${test.lit}) discard;`]],
  });
  const mesh = new Mesh(geometry, hidden);
  mesh.name = 'hillShade';
  mesh.customDepthMaterial = depth;
  mesh.castShadow = true;
  mesh.frustumCulled = false;
  mesh.userData['probeWorthy'] = false;
  return {
    mesh,
    sun: sun.value,
    lift,
    dispose() {
      hidden.dispose();
      depth.dispose();
    },
  };
}
