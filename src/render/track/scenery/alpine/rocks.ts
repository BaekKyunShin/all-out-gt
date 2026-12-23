import { BatchedMesh, BufferGeometry, Euler, Float32BufferAttribute, Matrix4, MeshStandardMaterial, Quaternion, Vector3, type Mesh } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { patchMaterial } from '../../../core/materialPatch';
import { unpackBoulders, type Boulder } from './bake/boulders';
import { DETAIL, shadedSunBegin, type GroundUniforms } from './ground';
import { alpsUrl } from './meta';

/** 해안 방파석과 같은 바위 스캔(가장 긴 변 1m). */
const MODELS = ['rock_a', 'rock_b'] as const;

const SURFACE = /* glsl */ `
vec3 rN = normalize(vRockN);
rKind = texture(groundKind, (vRockAt.xz - groundBox.xy) / groundBox.z);
{
  vec3 w = pow(abs(rN), vec3(4.0));
  w /= w.x + w.y + w.z;
  vec4 rx = texture(groundDetail, vec3(vRockAt.zy * 0.31, ${DETAIL.rock.toFixed(1)}));
  vec4 ry = texture(groundDetail, vec3(vRockAt.xz * 0.31, ${DETAIL.rock.toFixed(1)}));
  vec4 rz = texture(groundDetail, vec3(vRockAt.xy * 0.31, ${DETAIL.rock.toFixed(1)}));
  float tone = (rx.x * w.x + ry.x * w.y + rz.x * w.z) * 1.9922;
  vec3 stone = mix(vec3(0.20, 0.19, 0.165), vec3(0.27, 0.262, 0.235), vRockTint) * tone;
  // 위를 보는 면에는 이끼와 흙이 앉고, 땅에 닿는 곳은 어둡다.
  stone = mix(stone, vec3(0.085, 0.095, 0.04) * (0.6 + 0.6 * tone), smoothstep(0.55, 0.95, rN.y + (tone - 1.0) * 0.5) * 0.55);
  rFoot = smoothstep(-0.06, 0.05, vRockUp);
  stone *= (1.0 - 0.35 * uWetness);
  float snow = uSnow * smoothstep(0.35, 0.65, rN.y + (tone - 1.0) * 0.2);
  diffuseColor.rgb = mix(stone, vec3(0.80, 0.83, 0.88), snow * 0.96);
  vec3 bump = vec3(0.0, rx.w * 2.0 - 1.0, rx.z * 2.0 - 1.0) * w.x + vec3(ry.z * 2.0 - 1.0, 0.0, 1.0 - ry.w * 2.0) * w.y + vec3(rz.z * 2.0 - 1.0, rz.w * 2.0 - 1.0, 0.0) * w.z;
  rN = normalize(rN + bump * (1.0 - snow * 0.75));
}
`;

function createMaterial(ground: GroundUniforms): MeshStandardMaterial {
  const { groundKind, groundDetail, groundBox } = ground;
  return patchMaterial(new MeshStandardMaterial({ roughness: 0.94, metalness: 0 }), {
    key: 'alps-rock',
    uniforms: { groundKind, groundDetail, groundBox },
    vertexHeader: 'varying vec3 vRockAt;\nvarying vec3 vRockN;\nvarying float vRockUp;\nvarying float vRockTint;',
    vertexAfter: [
      ['#include <begin_vertex>', `
vRockAt = (batchingMatrix * vec4(position, 1.0)).xyz;
vRockN = mat3(batchingMatrix) * normal;
vRockUp = position.y;
vRockTint = fract(dot(batchingMatrix[3].xz, vec2(0.731, 0.517)));`],
    ],
    fragmentHeader: 'uniform sampler2D groundKind;\nuniform sampler2DArray groundDetail;\nuniform vec3 groundBox;\nvarying vec3 vRockAt;\nvarying vec3 vRockN;\nvarying float vRockUp;\nvarying float vRockTint;\nvec4 rKind;\nfloat rFoot;',
    fragmentAfter: [
      ['#include <map_fragment>', SURFACE],
      ['#include <roughnessmap_fragment>', 'roughnessFactor = mix(roughnessFactor, 0.6, uWetness);'],
      ['#include <normal_fragment_maps>', 'normal = normalize(mat3(viewMatrix) * rN);'],
      ['#include <aomap_fragment>', 'reflectedLight.indirectDiffuse *= rKind.b * mix(0.55, 1.0, rFoot);\nreflectedLight.indirectSpecular *= 0.4 * rKind.b * rFoot;'],
    ],
    fragmentReplace: [['#include <lights_fragment_begin>', shadedSunBegin('rKind.a')]],
  });
}

const UP = new Vector3(0, 1, 0);
/** 바위 가운데가 땅 위로 나오는 높이 ÷ 바위 높이: 절반 가까이 묻는다(성긴 땅 메시와의 틈도 가린다). */
const OUT_OF_GROUND = 0.1;

/** 바위 하나를 놓는 행렬: 땅의 비탈을 따라 눕히고 조금 기울여 묻는다. */
export function boulderMatrix(b: Boulder, height: number, out = new Matrix4()): Matrix4 {
  const normal = new Vector3(b.nx, Math.sqrt(Math.max(0, 1 - b.nx * b.nx - b.nz * b.nz)), b.nz);
  const lean = Math.sin(b.x * 12.9 + b.z * 78.2) * 0.2;
  const q = new Quaternion().setFromUnitVectors(UP, normal).multiply(new Quaternion().setFromEuler(new Euler(lean, b.yaw, lean * 0.6, 'YXZ')));
  return out.compose(new Vector3(b.x, b.y, b.z).addScaledVector(normal, height * b.size * OUT_OF_GROUND - 0.07), q, new Vector3(b.size, b.size, b.size));
}

/** 길가 바위: 벽 밑에 굴러 떨어진 것과 풀밭의 것. 한 묶음으로 그린다. */
export class Rocks {
  mesh?: BatchedMesh;
  private readonly material: MeshStandardMaterial;
  private dead = false;

  constructor(ground: GroundUniforms) {
    this.material = createMaterial(ground);
  }

  async load(): Promise<void> {
    const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
    const [spots, ...models] = await Promise.all([
      fetch(alpsUrl('boulders.bin')).then(async (r) => {
        if (!r.ok) throw new Error(`boulders.bin: ${r.status}`);
        return unpackBoulders(new Uint8Array(await r.arrayBuffer()));
      }),
      ...MODELS.map((k) => loader.loadAsync(`${import.meta.env.BASE_URL}assets/props/${k}.glb`).then((g) => plain(g.scene.getObjectByProperty('isMesh', true) as Mesh))),
    ]);
    if (this.dead) {
      for (const g of models) g.dispose();
      return;
    }
    const total = (f: (g: BufferGeometry) => number): number => models.reduce((a, g) => a + f(g), 0);
    const mesh = new BatchedMesh(spots.length, total((g) => g.getAttribute('position').count), total((g) => g.getIndex()!.count), this.material);
    mesh.name = 'rocks';
    const ids = models.map((g) => mesh.addGeometry(g));
    const tall = models.map((g) => g.boundingBox!.max.y - g.boundingBox!.min.y);
    for (const b of spots) mesh.setMatrixAt(mesh.addInstance(ids[b.kind]!), boulderMatrix(b, tall[b.kind]!));
    for (const g of models) g.dispose();
    mesh.sortObjects = false;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.renderOrder = 0.5;
    mesh.userData['probeWorthy'] = false;
    mesh.computeBoundingSphere();
    this.mesh = mesh;
  }

  dispose(): void {
    this.dead = true;
    this.mesh?.dispose();
    this.material.dispose();
  }
}

/** 압축된 꼭짓점을 풀어 가운데를 원점에 둔 자리·노멀만 남긴다. */
function plain(m: Mesh): BufferGeometry {
  m.updateWorldMatrix(true, false);
  const src = m.geometry;
  const [p, n] = [src.getAttribute('position'), src.getAttribute('normal')];
  const g = new BufferGeometry();
  const read = (a: typeof p): Float32Array => Float32Array.from({ length: a.count * 3 }, (_, k) => a.getComponent(Math.floor(k / 3), k % 3));
  g.setAttribute('position', new Float32BufferAttribute(read(p), 3));
  g.setAttribute('normal', new Float32BufferAttribute(read(n), 3));
  g.setIndex(Array.from(src.getIndex()!.array));
  g.applyMatrix4(m.matrixWorld);
  g.computeBoundingBox();
  const c = g.boundingBox!.getCenter(new Vector3());
  g.translate(-c.x, -c.y, -c.z);
  g.computeBoundingBox();
  src.dispose();
  return g;
}
