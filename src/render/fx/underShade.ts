import {
  AddEquation,
  CustomBlending,
  Group,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  OneFactor,
  PlaneGeometry,
  ShaderMaterial,
  SrcColorFactor,
  Vector3,
  ZeroFactor,
  type Matrix4,
} from 'three';
import type { CarSpec } from '../../sim/vehicle/types';

/**
 * 나란히 선 차들의 밑 그늘(친구 방 대기실). 차 모델에 딸린 그림자는 달리는 차를 뒤에서 볼 때에 맞춰 옅어, 낮은 카메라로 앞에서 보면
 * 불 밝힌 노면 위에 차가 떠 보인다 — 차 밑을 더 어둡게, 타이어가 닿은 자리를 가장 검게 깐다. 여덟 대를 한 번에 그린다.
 */
const PAD = 0.5;

const VERT = /* glsl */ `
attribute vec3 aAt;
attribute vec3 aFront;
/** 차의 폭 · 길이 · 앞바퀴 축의 자리(m, 판 가운데에서) · 짙기(0 = 없음). */
attribute vec4 aCar;
varying vec2 vP;
varying vec4 vCar;
void main() {
  vP = position.xy * (aCar.xy + ${(PAD * 2).toFixed(1)});
  vCar = aCar;
  vec3 side = normalize(cross(aFront, vec3(0.0, 1.0, 0.0)));
  gl_Position = projectionMatrix * viewMatrix * vec4(aAt + (side * vP.x + aFront * vP.y) * step(1e-4, aCar.w), 1.0);
}
`;
const FRAG = /* glsl */ `
varying vec2 vP;
varying vec4 vCar;
void main() {
  vec2 p = abs(vP), q = p - (vCar.xy * 0.5 - 0.35);
  float out_ = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0);
  float body = 1.0 - smoothstep(-0.1, 0.55, out_);
  vec2 tyre = vec2(p.x - (vCar.x * 0.5 - 0.15), p.y - vCar.z);
  float touch = exp(-dot(tyre * tyre, vec2(28.0, 11.0)));
  gl_FragColor = vec4(vec3((1.0 - 0.8 * body * vCar.w) * (1.0 - 0.75 * touch * vCar.w)), 1.0);
}
`;

const at = new Vector3(), front = new Vector3();

export class UnderShade {
  readonly root = new Group();
  private readonly mesh: Mesh<InstancedBufferGeometry, ShaderMaterial>;
  private readonly on: boolean[];

  /** count = 차의 수(자리는 0부터). */
  constructor(count: number) {
    this.on = Array.from({ length: count }, () => false);
    const base = new PlaneGeometry(1, 1), g = new InstancedBufferGeometry();
    g.index = base.index;
    g.setAttribute('position', base.getAttribute('position'));
    for (const [name, size] of [['aAt', 3], ['aFront', 3], ['aCar', 4]] as const) g.setAttribute(name, new InstancedBufferAttribute(new Float32Array(count * size), size));
    g.instanceCount = count;
    // 노면의 색에 곱한다. 알파는 그대로: 젖은 노면은 거기에 반사 표시를 적어 둔다
    this.mesh = new Mesh(g, new ShaderMaterial({
      vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthWrite: false, toneMapped: false,
      blending: CustomBlending, blendEquation: AddEquation, blendSrc: ZeroFactor, blendDst: SrcColorFactor, blendSrcAlpha: ZeroFactor, blendDstAlpha: OneFactor,
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -8,
    }));
    this.mesh.name = 'under-shade';
    this.mesh.frustumCulled = this.mesh.visible = false;
    this.mesh.userData['treatAsOpaque'] = true;
    this.root.add(this.mesh);
  }

  /** i번째 자리의 차. depth = 짙기(0~1). model은 차 원점(노면 위)의 변환이고 world 행렬이 맞춰져 있어야 한다. */
  set(i: number, model: { readonly matrixWorld: Matrix4 }, { dims, weightFront }: Pick<CarSpec, 'dims' | 'weightFront'>, depth = 1): void {
    const a = this.mesh.geometry.attributes, m = model.matrixWorld;
    front.setFromMatrixColumn(m, 2).normalize();
    at.set(0, 0.02, (0.5 - weightFront) * dims.wheelbase).applyMatrix4(m);
    a['aAt']!.setXYZ(i, at.x, at.y, at.z);
    a['aFront']!.setXYZ(i, front.x, front.y, front.z);
    a['aCar']!.setXYZW(i, dims.width, dims.length, dims.wheelbase / 2, depth);
    this.on[i] = true;
  }

  clear(i: number): void {
    this.on[i] = false;
    this.mesh.geometry.attributes['aCar']!.setW(i, 0);
  }

  /** 이번 프레임의 자리를 GPU로 넘긴다. */
  update(): void {
    this.mesh.visible = this.on.some(Boolean);
    if (this.mesh.visible) for (const [name, a] of Object.entries(this.mesh.geometry.attributes)) if (name.startsWith('a')) a.needsUpdate = true;
  }

  dispose(): void {
    this.root.removeFromParent();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}
