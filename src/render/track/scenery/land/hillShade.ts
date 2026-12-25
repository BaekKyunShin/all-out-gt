import { DoubleSide, Mesh, MeshBasicMaterial, MeshDepthMaterial, Vector3, type BufferGeometry } from 'three';
import { patchMaterial } from '../../../core/materialPatch';
import type { FloodUniforms } from './floodlights';

/** 땅을 해 쪽으로 민 거리(m). 관중석 높이(15m)를 넘고 그림자 광원(350m)보다 가깝다. 그늘을 드리우는 산이 이보다 가까우면 줄인다(막이 산 앞에 서면 산의 볕 드는 면까지 가린다). */
const LIFT = 220;

/**
 * 산 그늘을 차와 구조물에도 드리운다: 성긴 땅을 해 쪽으로 그대로 민 막이, 산에 가려 해가 들지 않는 칸에서만 그림자맵에 찍힌다.
 * 해가 보면 땅과 정확히 겹치므로 그늘의 자리가 땅에 구운 그늘과 같다. 화면에는 그리지 않는다.
 * sun이 0이면 끈다(보이기를 끄고 켜면 저녁에 처음 켤 때 셰이더를 짓느라 멈춘다).
 */
export function hillShade(geometry: BufferGeometry, floods: FloodUniforms, lift = LIFT): { mesh: Mesh; sun: Vector3; dispose(): void } {
  const sun = { value: new Vector3() };
  const hidden = patchMaterial(new MeshBasicMaterial({ colorWrite: false, depthWrite: false, side: DoubleSide }), {
    key: 'alps-shade-hidden',
    vertexAfter: [['#include <project_vertex>', 'gl_Position = vec4(2.0, 2.0, 2.0, 1.0);']],
  });
  const depth = patchMaterial(new MeshDepthMaterial({ side: DoubleSide }), {
    key: 'alps-shade-depth',
    uniforms: { ...floods, uShadeSun: sun, uShadeLift: { value: lift } },
    vertexHeader: 'uniform vec3 uShadeSun;\nuniform float uShadeLift;\nvarying vec2 vShadeAt;',
    vertexAfter: [['#include <project_vertex>', `{
  vec4 shadeAt = modelMatrix * vec4(position, 1.0);
  vShadeAt = shadeAt.xz;
  gl_Position = dot(uShadeSun, uShadeSun) > 0.0 ? projectionMatrix * viewMatrix * vec4(shadeAt.xyz + uShadeSun * uShadeLift, 1.0) : vec4(2.0, 2.0, 2.0, 1.0);
}`]],
    fragmentHeader: 'uniform sampler2D floodMap;\nuniform vec3 floodBox;\nvarying vec2 vShadeAt;',
    fragmentAfter: [['#include <map_fragment>', 'if (texture2D(floodMap, (vShadeAt - floodBox.xy) / floodBox.z).g > 0.5) discard;']],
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
    dispose() {
      hidden.dispose();
      depth.dispose();
    },
  };
}
