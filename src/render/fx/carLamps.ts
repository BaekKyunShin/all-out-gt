import {
  AdditiveBlending,
  AddEquation,
  CustomBlending,
  DstColorFactor,
  Group,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  OneFactor,
  PlaneGeometry,
  ShaderMaterial,
  Vector3,
  ZeroFactor,
  type IUniform,
  type Matrix4,
} from 'three';
import type { Conditions, TimeOfDay, Weather } from '../../data/conditions';
import type { Headlamp } from '../car/headlamps';

/**
 * 여러 대가 켠 전조등(친구 방 대기실): 알이 타는 빛과 그 번짐, 차 앞 노면에 떨어지는 빛.
 * 광원을 쓰지 않는다 — 여덟 대에 스포트라이트 열여섯 개를 두면 모든 재질의 셰이더가 다시 지어지고 프레임마다 값을 치른다.
 * 대수(자리)는 만들 때 고정하고, 꺼진 자리는 세기 0으로 접어 둔다. 모두 꺼지면 그리지 않는다.
 */

/** 빛의 색(차 재질의 램프 속과 같다). */
const TINT = 'vec3(1.0, 0.95, 0.88)';

const GLOW_VERT = /* glsl */ `
attribute vec4 aAt;
attribute vec3 aFront;
uniform float uSize;
varying vec2 vP;
varying float vPower;
void main() {
  vec3 toCam = cameraPosition - aAt.xyz;
  float far = length(toCam);
  toCam /= far;
  // 렌즈는 앞을 비춘다: 옆으로 갈수록 약하고, 뒤에서는 보이지 않는다.
  float facing = dot(aFront, toCam);
  vPower = aAt.w * smoothstep(0.02, 0.5, facing) * (0.55 + 0.45 * facing);
  vP = position.xy * 2.0;
  // 차체에 박히지 않게 카메라 쪽으로 조금 나온다
  vec4 view = viewMatrix * vec4(aAt.xyz + toCam * min(0.32, far * 0.2), 1.0);
  view.xy += position.xy * uSize * step(1e-4, vPower);
  gl_Position = projectionMatrix * view;
}
`;

const GLOW_FRAG = /* glsl */ `
uniform float uSize;
uniform float uCore;
uniform float uHalo;
varying vec2 vP;
varying float vPower;
void main() {
  float r = length(vP) * uSize * 0.5;
  float edge = 1.0 - smoothstep(0.7, 1.0, length(vP));
  // 알(반지름 6cm쯤)은 하얗게 타고, 둘레는 거리의 제곱으로 옅어진다. 렌즈에 맺힌 가로 줄기는 아주 옅게.
  float core = exp(-pow(r / 0.062, 2.0));
  float halo = 1.0 / (1.0 + pow(r / 0.085, 2.0));
  float streak = exp(-abs(vP.y) * uSize * 26.0) * exp(-abs(vP.x) * uSize * 3.2);
  gl_FragColor = vec4(${TINT} * vPower * (core * uCore + (halo * halo * 0.75 + halo * 0.25 + streak * 0.35) * uHalo * edge), 1.0);
}
`;

/** 노면 빛 판의 길이 · 반폭(m). 빛은 판의 가장자리에 닿기 전에 다 사라진다. */
const POOL_LENGTH = 17, POOL_HALF = 6.5;

const POOL_VERT = /* glsl */ `
attribute vec4 aAt;
attribute vec3 aFront;
attribute float aSpread;
varying vec2 vP;
varying float vPower;
varying float vSpread;
void main() {
  // x = 옆(m. 판의 앞면이 위를 보게 오른쪽이 +), y = 램프에서 앞으로(m)
  vP = vec2(position.x * ${(POOL_HALF * 2).toFixed(1)}, position.y * ${POOL_LENGTH.toFixed(1)});
  vPower = aAt.w;
  vSpread = aSpread;
  vec3 side = normalize(cross(aFront, vec3(0.0, 1.0, 0.0)));
  gl_Position = projectionMatrix * viewMatrix * vec4(aAt.xyz + (side * vP.x + aFront * vP.y) * step(1e-4, aAt.w), 1.0);
}
`;

const POOL_FRAG = /* glsl */ `
uniform float uGain;
varying vec2 vP;
varying float vPower;
varying float vSpread;
/** 하향등 한 짝이 노면에 떨구는 빛: 앞으로 갈수록 퍼지며 옅어진다. */
float beam(vec2 p) {
  float wide = 0.55 + p.y * 0.3;
  float across = exp(-pow(p.x / wide, 2.0));
  float along = smoothstep(0.2, 3.0, p.y) * exp(-p.y / 4.4);
  return across * along * 2.2;
}
void main() {
  float light = beam(vP - vec2(vSpread, 0.0)) + beam(vP + vec2(vSpread, 0.0));
  light *= (1.0 - smoothstep(9.0, ${(POOL_LENGTH - 0.5).toFixed(1)}, vP.y)) * (1.0 - smoothstep(4.0, ${(POOL_HALF - 0.2).toFixed(1)}, abs(vP.x)));
  gl_FragColor = vec4(${TINT} * light * vPower * uGain, 0.0);
}
`;

/** 노면 빛의 세기: 노면이 이미 받은 빛의 몇 배를 더하나. 해가 있으면 겨우 비친다. 밤에도 출발 자리는 관중석 조명 아래라 몇 배면 넉넉하다. */
const POOL_GAIN: Readonly<Record<TimeOfDay, number>> = { day: 0.3, sunset: 1.1, night: 2.1 };
/** 젖은 노면은 빛을 앞으로 튕겨 내고(곱하면 비친 등까지 하얗게 날아간다), 눈은 이미 밝다. */
const POOL_ON: Readonly<Record<Weather, number>> = { clear: 1, fog: 1, rain: 0.4, snow: 0.45 };
/** 켠 차가 한 대 늘 때마다 저마다의 노면 빛을 이만큼 나눈다: 옆 차의 빛과 겹치면 곱으로 밝아져 노면이 하얗게 날아간다. */
const POOL_SHARE = 0.25;
/** 알의 밝기(흰 종이 = 1, 기본 노출 1). 낮에도 하얗게 탄다. */
const CORE = 7;
const HALO: Readonly<Record<TimeOfDay, number>> = { day: 0.85, sunset: 1, night: 1.15 };
/** 번짐 판의 한 변(m). 안개나 비에는 공기가 빛나 더 넓고 짙다. */
const GLOW_SIZE = 1.7, HAZE_SIZE = 1.5;

const at = new Vector3(), front = new Vector3(), side = new Vector3();

function plane(geometry: PlaneGeometry, count: number, extra: Record<string, number>): InstancedBufferGeometry {
  const g = new InstancedBufferGeometry();
  g.index = geometry.index;
  g.setAttribute('position', geometry.getAttribute('position'));
  for (const [name, size] of Object.entries({ aAt: 4, aFront: 3, ...extra })) g.setAttribute(name, new InstancedBufferAttribute(new Float32Array(count * size), size));
  g.instanceCount = count;
  return g;
}

export class CarLamps {
  readonly root = new Group();
  private readonly count: number;
  private readonly glow: Mesh<InstancedBufferGeometry, ShaderMaterial>;
  private readonly pool: Mesh<InstancedBufferGeometry, ShaderMaterial>;
  private readonly glowU: Record<'uSize' | 'uCore' | 'uHalo', IUniform<number>> = { uSize: { value: GLOW_SIZE }, uCore: { value: CORE }, uHalo: { value: 1 } };
  private readonly poolU: Record<'uGain', IUniform<number>> = { uGain: { value: 1 } };
  private readonly power: Float32Array;
  private gain = 1;

  /** count = 켤 수 있는 차의 수(자리는 0부터). */
  constructor(count: number) {
    this.count = count;
    this.power = new Float32Array(count);
    this.glow = new Mesh(
      plane(new PlaneGeometry(1, 1), count * 2, {}),
      new ShaderMaterial({ vertexShader: GLOW_VERT, fragmentShader: GLOW_FRAG, uniforms: this.glowU, transparent: true, depthWrite: false, blending: AdditiveBlending, toneMapped: false }),
    );
    // 노면의 밝기에 곱해 더한다(노면의 결이 그대로 살고 그늘은 덜 밝다). 알파는 건드리지 않는다: 젖은 노면은 거기에 반사 표시를 적어 둔다.
    this.pool = new Mesh(
      plane(new PlaneGeometry(1, 1).translate(0, 0.5, 0), count, { aSpread: 1 }),
      new ShaderMaterial({
        vertexShader: POOL_VERT, fragmentShader: POOL_FRAG, uniforms: this.poolU, transparent: true, depthWrite: false, toneMapped: false,
        blending: CustomBlending, blendEquation: AddEquation, blendSrc: DstColorFactor, blendDst: OneFactor, blendSrcAlpha: ZeroFactor, blendDstAlpha: OneFactor,
        polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -8,
      }),
    );
    // 노면 빛은 차와 번짐보다 먼저: 투명한 것들 가운데 맨 처음 그린다
    this.pool.renderOrder = -1;
    this.pool.name = 'car-lamp-pool';
    this.glow.name = 'car-lamp-glow';
    for (const m of [this.pool, this.glow]) {
      m.frustumCulled = false;
      m.visible = false;
      m.userData['treatAsOpaque'] = true;
      this.root.add(m);
    }
  }

  apply(c: Conditions): void {
    const haze = Math.min(1, (c.weather === 'fog' ? 1 : 0) + (c.precipitation === 'rain' ? 0.35 : c.precipitation === 'snow' ? 0.45 : 0));
    this.glowU.uSize.value = GLOW_SIZE + HAZE_SIZE * haze;
    this.glowU.uCore.value = CORE / c.exposure;
    this.glowU.uHalo.value = (HALO[c.time] * (1 + haze * 0.6)) / c.exposure;
    this.gain = POOL_GAIN[c.time] * POOL_ON[c.weather] * (1 + c.overcast * (c.time === 'night' ? 0 : 0.9));
  }

  /** i번째 차의 전조등을 power(0~1)로 켠다. model은 차 원점(노면 위)의 변환이고 world 행렬이 맞춰져 있어야 한다. */
  set(i: number, model: { readonly matrixWorld: Matrix4 }, lamp: Headlamp, power: number): void {
    this.power[i] = power;
    const m = model.matrixWorld;
    front.setFromMatrixColumn(m, 2).normalize();
    side.setFromMatrixColumn(m, 0).normalize();
    const glow = this.glow.geometry.attributes, pool = this.pool.geometry.attributes;
    for (const k of [0, 1]) {
      at.set(k === 0 ? lamp.x : -lamp.x, lamp.y, lamp.z).applyMatrix4(m);
      glow['aAt']!.setXYZW(i * 2 + k, at.x, at.y, at.z, power);
      glow['aFront']!.setXYZ(i * 2 + k, front.x, front.y, front.z);
    }
    at.set(0, 0.015, lamp.z).applyMatrix4(m);
    pool['aAt']!.setXYZW(i, at.x, at.y, at.z, power);
    pool['aFront']!.setXYZ(i, front.x, front.y, front.z);
    pool['aSpread']!.setX(i, lamp.x);
  }

  /** 자리를 비운다. */
  clear(i: number): void {
    this.power[i] = 0;
    this.pool.geometry.attributes['aAt']!.setW(i, 0);
    for (const k of [0, 1]) this.glow.geometry.attributes['aAt']!.setW(i * 2 + k, 0);
  }

  /** 이번 프레임에 켜고 끈 것을 GPU로 넘긴다. */
  update(): void {
    let lit = 0;
    for (let i = 0; i < this.count; i++) lit += this.power[i]!;
    this.glow.visible = this.pool.visible = lit > 1e-3;
    if (!this.glow.visible) return;
    this.poolU.uGain.value = this.gain / (1 + POOL_SHARE * Math.max(0, lit - 1));
    for (const m of [this.glow, this.pool]) for (const [name, a] of Object.entries(m.geometry.attributes)) if (name.startsWith('a')) a.needsUpdate = true;
  }

  dispose(): void {
    this.root.removeFromParent();
    for (const m of [this.glow, this.pool]) {
      m.geometry.dispose();
      m.material.dispose();
    }
  }
}
