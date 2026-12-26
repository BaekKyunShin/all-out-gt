import { BufferAttribute, BufferGeometry, Color, MeshStandardMaterial, type Mesh } from 'three';
import { patchMaterial } from '../../../core/materialPatch';
import { boulderMatrix, RockBatch } from '../land/rockBatch';
import { shadedSunBegin } from '../land/shadedSun';
import { DETAIL, DETAIL_PARS, type DetailUniforms } from './detail';
import { CANYON_LIGHT_PARS, canyonIndirect, type CanyonLightUniforms } from './light';
import type { RockParts } from './rockParts';

/** 바위의 색(선형): 위쪽 큰 절벽에서 떨어진 밝은 사암과, 발치의 얇은 층에서 떨어진 짙은 붉은 돌. 둘의 평균이 구운 절벽의 평균색이다. */
export const ROCK_PALE = [0.43, 0.205, 0.125] as const;
export const ROCK_RED = [0.29, 0.122, 0.068] as const;

/** 절벽(cliffs.ts)과 같은 바위 결을 세계에서 그 면을 가장 바로 보는 쪽에서 비춘다: 굵은 결 하나와 잔결 하나. */
const SURFACE = /* glsl */ `
vec3 rFlat = normalize(vRockN);
rSun = canyonSun(vRockAt + vec3(0.0, 0.2, 0.0));
vec3 rDx = dFdx(vRockAt);
vec3 rDy = dFdy(vRockAt);
vec3 rAxis = abs(rFlat);
bool rTop = rAxis.y > 0.66;
bool rSide = rAxis.x > rAxis.z;
// 바위마다 무늬가 다르게.
vec2 rAt = (rTop ? vRockAt.xz : rSide ? vRockAt.zy : vRockAt.xy) + vRockLook.x * 37.0;
vec2 rGx = rTop ? rDx.xz : rSide ? rDx.zy : rDx.xy;
vec2 rGy = rTop ? rDy.xz : rSide ? rDy.zy : rDy.xy;
bool rThin = vRockLook.z > 0.5;
vec4 rWide = grain(rAt, rGx, rGy, 0.21, rThin ? ${DETAIL.layered.toFixed(1)} : ${DETAIL.rock.toFixed(1)});
vec4 rFine = grain(rAt.yx, rGx.yx, rGy.yx, 0.83, ${DETAIL.rock.toFixed(1)});
float rNear = 1.0 - smoothstep(14.0, 50.0, length(vViewPosition));
vec3 rStone = mix(vec3(${ROCK_PALE.join(', ')}), vec3(${ROCK_RED.join(', ')}), vRockLook.z);
// 윗면에는 붉은 먼지가 앉아 있고, 땅에 닿는 곳은 흙이 묻어 있다.
rStone = mix(rStone, vec3(0.36, 0.165, 0.09), 0.35 * smoothstep(0.55, 0.95, rFlat.y) + 0.5 * (1.0 - smoothstep(0.0, 0.16, vRockUp)));
diffuseColor.rgb = canyonWet(rStone * (0.88 + 0.24 * vRockLook.x) * pow(max(rWide.x, 0.05), 1.25) * mix(1.0, rFine.x, 0.7 * rNear), 1.0);
float rHand = rTop ? 1.0 : rSide ? -sign(rFlat.x) : sign(rFlat.z);
vec2 rTilt = vec2(rWide.z * rHand, rWide.w) * 0.8 + vec2(rFine.w, rFine.z * rHand) * 0.55 * rNear;
vec3 rAlong = normalize(vec3(rFlat.z, 0.0, -rFlat.x) + 1e-4);
rFace = normalize(rFlat + (rTop ? vec3(rTilt.x, 0.0, -rTilt.y) : rAlong * rTilt.x + cross(rFlat, rAlong) * rTilt.y));
float rSnow = uSnow * smoothstep(0.35, 0.7, rFlat.y * 0.7 + rFace.y * 0.4);
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.80, 0.83, 0.88), rSnow * 0.96);
`;

function createMaterial(light: CanyonLightUniforms, detail: DetailUniforms): MeshStandardMaterial {
  return patchMaterial(new MeshStandardMaterial({ roughness: 0.94, metalness: 0 }), {
    key: 'canyon-rock',
    uniforms: { ...light, ...detail } as unknown as Record<string, { value: unknown }>,
    vertexHeader: 'attribute float aSky;\nvarying vec3 vRockAt;\nvarying vec3 vRockN;\nvarying vec3 vRockLook;\nvarying float vRockUp;\nvarying float vRockSky;',
    vertexAfter: [
      ['#include <begin_vertex>', `
vRockAt = (batchingMatrix * vec4(position, 1.0)).xyz;
vRockN = mat3(batchingMatrix) * normal;
// 색 칸 = 밝기 · 그 땅에서 하늘이 보이는 몫 · 짙은 붉은 돌인 정도.
vRockLook = getBatchingColor(getIndirectIndex(gl_DrawID)).rgb;
vRockSky = aSky * vRockLook.y;
vRockUp = (mat3(batchingMatrix) * position).y - (batchingMatrix * vec4(0.0, -0.5, 0.0, 0.0)).y * 0.3;`],
    ],
    fragmentHeader: `varying vec3 vRockAt;\nvarying vec3 vRockN;\nvarying vec3 vRockLook;\nvarying float vRockUp;\nvarying float vRockSky;\nfloat rSun;\nvec3 rFace;\n${CANYON_LIGHT_PARS}${DETAIL_PARS}`,
    fragmentAfter: [
      ['#include <map_fragment>', SURFACE],
      ['#include <roughnessmap_fragment>', 'roughnessFactor = mix(roughnessFactor, 0.62, uWetness);'],
      ['#include <normal_fragment_maps>', 'normal = normalize(mat3(viewMatrix) * rFace);'],
      ['#include <aomap_fragment>', canyonIndirect('(vRockSky * (0.5 + 0.5 * rFlat.y))', 'rFace.y')],
    ],
    // 색 칸은 색이 아니라 표시다 → three가 바탕색에 곱하지 않게 한다.
    fragmentReplace: [['#include <color_fragment>', ''], ['#include <lights_fragment_begin>', shadedSunBegin('rSun')]],
  });
}

/** 땅에 묻히는 깊이: 가운데가 땅 위로 나오는 높이 ÷ 바위 높이. */
const LIFT = 0.24;

/** 절벽 밑에 굴러 떨어진 바위와 길가의 돌. 한 묶음으로 그린다. */
export class Rocks {
  readonly material: MeshStandardMaterial;
  private readonly owned: { dispose(): void }[] = [];
  private dead = false;

  constructor(light: CanyonLightUniforms, detail: DetailUniforms) {
    this.material = createMaterial(light, detail);
  }

  build({ boulders, shapes }: Pick<RockParts, 'boulders' | 'shapes'>): Mesh | undefined {
    if (this.dead || boulders.length === 0) return undefined;
    const models = shapes.map((s) => {
      const g = new BufferGeometry();
      g.setAttribute('position', new BufferAttribute(s.position, 3));
      g.setAttribute('normal', new BufferAttribute(s.normal, 3));
      g.setAttribute('aSky', new BufferAttribute(s.sky, 1));
      g.setIndex(new BufferAttribute(s.index, 1));
      return g;
    });
    const total = (f: (g: BufferGeometry) => number): number => models.reduce((a, g) => a + f(g), 0);
    const mesh = new RockBatch(boulders, total((g) => g.getAttribute('position').count), total((g) => g.getIndex()!.count), this.material, true);
    mesh.name = 'rocks';
    const ids = models.map((g) => mesh.addGeometry(g));
    const look = new Color();
    for (const b of boulders) {
      const id = mesh.addInstance(ids[b.kind]!);
      mesh.setMatrixAt(id, boulderMatrix(b, shapes[b.kind]!.tall, undefined, LIFT));
      const own = Math.abs(Math.sin(b.x * 3.7 + b.z * 9.1));
      mesh.setColorAt(id, look.setRGB(own, b.open, (own * 7.3) % 1 < 0.4 ? 1 : 0));
    }
    for (const g of models) g.dispose();
    // 거리와 보는 쪽으로 거른다(RockBatch): 하나씩 화면 안인지 보는 셈은 수천 개를 프레임마다 두 번 훑어 도리어 비싸다.
    mesh.perObjectFrustumCulled = false;
    mesh.sortObjects = false;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.renderOrder = 0.6;
    mesh.userData['probeWorthy'] = false;
    mesh.computeBoundingSphere();
    this.owned.push(mesh);
    return mesh;
  }

  dispose(): void {
    this.dead = true;
    for (const d of this.owned) d.dispose();
    this.material.dispose();
  }
}
