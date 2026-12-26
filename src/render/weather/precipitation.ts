import {
  Color,
  CustomBlending,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  OneFactor,
  OneMinusSrcAlphaFactor,
  PlaneGeometry,
  ShaderMaterial,
  SrcAlphaFactor,
  Vector3,
  ZeroFactor,
  type Camera,
  type Material,
  type Scene,
} from 'three';
import type { Conditions } from '../../data/conditions';
import { WET_UNIFORMS } from './wetSurface';

/**
 * 색은 보통(또는 가산) 혼합, 알파는 그대로 둔다: 노면이 알파에 적어 둔 반사 세기(ssr.ts)를 빗줄기가 지우지 않게.
 */
function keepAlpha<M extends Material>(m: M, additive: boolean): M {
  m.blending = CustomBlending;
  m.blendSrc = SrcAlphaFactor;
  m.blendDst = additive ? OneFactor : OneMinusSrcAlphaFactor;
  m.blendSrcAlpha = ZeroFactor;
  m.blendDstAlpha = OneFactor;
  return m;
}

/**
 * 비·눈: 카메라를 감싼 상자 안의 입자를 GPU에서 순환 배치한다(CPU 갱신 없음).
 * 빗줄기는 (낙하 속도 − 카메라 속도) 방향으로 늘여 고속에서 비스듬히 날아든다.
 */
const VERT = /* glsl */ `
attribute vec4 aSeed;
uniform vec3 uCam;
uniform vec3 uBox;
uniform vec3 uFall;
uniform vec3 uRel;
uniform float uTime;
uniform float uLength;
uniform float uWidth;
uniform float uSnow;
varying float vFade;
varying vec2 vUv;
void main() {
  vec3 base = aSeed.xyz * uBox;
  float speed = 0.75 + aSeed.w * 0.5;
  vec3 p = base + uFall * speed * uTime;
  if (uSnow > 0.5) p.xz += vec2(sin(uTime * 1.3 + aSeed.w * 40.0), cos(uTime * 1.1 + aSeed.x * 30.0)) * 0.6;
  // 카메라를 중심으로 상자 안에서 순환
  vec3 rel = mod(p - uCam + uBox * 0.5, uBox) - uBox * 0.5;
  vec3 center = uCam + rel;
  vec3 dir = normalize(uRel * speed);
  vec3 toCam = normalize(cameraPosition - center);
  vec3 side = normalize(cross(dir, toCam));
  float len = uLength * (0.7 + 0.6 * aSeed.w);
  vec3 world = center + side * position.x * uWidth + dir * position.y * len;
  vFade = (1.0 - smoothstep(uBox.x * 0.25, uBox.x * 0.5, length(rel.xz))) * smoothstep(0.8, 3.0, length(rel));
  vUv = uv;
  gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
}
`;

const FRAG = /* glsl */ `
uniform vec3 uColor;
uniform float uOpacity;
uniform float uSnow;
varying float vFade;
varying vec2 vUv;
void main() {
  float a;
  if (uSnow > 0.5) {
    a = 1.0 - smoothstep(0.15, 0.5, length(vUv - 0.5));
  } else {
    a = (1.0 - abs(vUv.x - 0.5) * 2.0) * smoothstep(0.0, 0.35, vUv.y) * (1.0 - smoothstep(0.65, 1.0, vUv.y));
  }
  a *= vFade * uOpacity;
  if (a < 0.01) discard;
  gl_FragColor = vec4(uColor, a);
}
`;

/** 노면 물 튀김: 차 주변 바닥에 퍼지는 고리(위상마다 커지며 사라짐). */
const SPLASH_VERT = /* glsl */ `
attribute vec3 aSeed;
uniform vec3 uCenter;
uniform float uTime;
uniform float uRadius;
varying vec2 vUv;
varying float vLife;
void main() {
  float t = fract(uTime * (1.6 + aSeed.z) + aSeed.z * 13.0);
  float cycle = floor(uTime * (1.6 + aSeed.z) + aSeed.z * 13.0);
  vec2 jitter = fract(vec2(sin(cycle * 12.9 + aSeed.x * 78.2), sin(cycle * 39.3 + aSeed.y * 11.7)) * 43758.5453);
  vec2 at = (fract(aSeed.xy + jitter) - 0.5) * uRadius * 2.0;
  float size = 0.05 + t * 0.32;
  vec3 world = uCenter + vec3(at.x + position.x * size, 0.03, at.y + position.y * size);
  vUv = uv;
  vLife = 1.0 - t;
  gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
}
`;

const SPLASH_FRAG = /* glsl */ `
uniform vec3 uColor;
uniform float uOpacity;
varying vec2 vUv;
varying float vLife;
void main() {
  float d = length(vUv - 0.5) * 2.0;
  float ring = smoothstep(0.55, 0.85, d) * (1.0 - smoothstep(0.85, 1.0, d));
  float a = ring * vLife * uOpacity;
  if (a < 0.01) discard;
  gl_FragColor = vec4(uColor, a);
}
`;

const cam = new Vector3();
const moved = new Vector3();
/** 카메라가 이보다(m/s) 빨리 옮겨 갔으면 달린 것이 아니라 건너뛴 것이다(연출 컷 · 시점 바꾸기 · 트랙 복귀). airStreaks와 같은 값. */
const JUMP_SPEED = 150;

/** 낮의 색(선형): 빗줄기 · 눈송이 · 바닥의 물 튀김. */
const RAIN = [0.72, 0.78, 0.86] as const;
const FLAKE = [0.95, 0.96, 1] as const;
const RING = [0.55, 0.6, 0.68] as const;
/** 하늘빛을 받는 서킷에서, 차 둘레의 흰 알갱이(Conditions.air)보다 이만큼 밝다: 물방울과 눈송이는 가장 밝은 쪽 하늘을 모아 비춘다. 낮의 색보다 밝아지지는 않는다. */
const FALL_SKY = 2.2;
/** 밤에 전조등에 비쳐 보이는 몫(낮의 색에 곱한다). */
const FALL_LAMP = 0.16;

/** 이 시간의 색: 낮의 색에 밤 배수를 곱한 것, 하늘빛을 받는 서킷이면 하늘과 전조등에서 받는 만큼. */
function tone(out: Color, day: readonly [number, number, number], { air, time }: Conditions, night: number): void {
  const dark = time === 'night';
  if (!air) {
    out.setRGB(...day).multiplyScalar(dark ? night : 1);
    return;
  }
  const [r, g, b] = day.map((d, i) => d * Math.min(1, (air.sky[i]! + air.sun[i]!) * FALL_SKY + (dark ? FALL_LAMP : 0)));
  out.setRGB(r!, g!, b!);
}

export class Precipitation {
  private readonly mesh: Mesh<InstancedBufferGeometry, ShaderMaterial>;
  private readonly splash: Mesh<InstancedBufferGeometry, ShaderMaterial>;
  private readonly camVel = new Vector3();
  /** 직전 프레임의 카메라 자리(첫 프레임 전에는 없다). */
  private lastCam?: Vector3;
  private kind: 'none' | 'rain' | 'snow' = 'none';
  private time = 0;

  constructor(scene: Scene, maxParticles: number) {
    const quad = new PlaneGeometry(1, 1).translate(0, 0.5, 0);
    const geo = new InstancedBufferGeometry();
    geo.index = quad.index;
    geo.setAttribute('position', quad.getAttribute('position'));
    geo.setAttribute('uv', quad.getAttribute('uv'));
    const seeds = new Float32Array(maxParticles * 4);
    for (let i = 0; i < seeds.length; i++) seeds[i] = Math.random();
    geo.setAttribute('aSeed', new InstancedBufferAttribute(seeds, 4));
    geo.instanceCount = maxParticles;
    const mat = keepAlpha(
      new ShaderMaterial({
        vertexShader: VERT,
        fragmentShader: FRAG,
        transparent: true,
        depthWrite: false,
        uniforms: {
          uCam: { value: new Vector3() },
          uBox: { value: new Vector3(56, 26, 56) },
          uFall: { value: new Vector3(0, -9, 0) },
          uRel: { value: new Vector3(0, -9, 0) },
          uTime: { value: 0 },
          uLength: { value: 0.75 },
          uWidth: { value: 0.012 },
          uSnow: { value: 0 },
          uColor: { value: new Color(0.75, 0.8, 0.88) },
          uOpacity: { value: 0.35 },
        },
      }),
      false,
    );
    this.mesh = new Mesh(geo, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 10;
    this.mesh.visible = false;
    scene.add(this.mesh);

    const sq = new PlaneGeometry(1, 1);
    const sgeo = new InstancedBufferGeometry();
    sgeo.index = sq.index;
    sgeo.setAttribute('position', sq.getAttribute('position'));
    sgeo.setAttribute('uv', sq.getAttribute('uv'));
    const count = Math.round(maxParticles / 12);
    const ss = new Float32Array(count * 3);
    for (let i = 0; i < ss.length; i++) ss[i] = Math.random();
    sgeo.setAttribute('aSeed', new InstancedBufferAttribute(ss, 3));
    sgeo.instanceCount = count;
    this.splash = new Mesh(
      sgeo,
      keepAlpha(
        new ShaderMaterial({
          vertexShader: SPLASH_VERT,
          fragmentShader: SPLASH_FRAG,
          transparent: true,
          depthWrite: false,
          uniforms: {
            uCenter: { value: new Vector3() },
            uTime: { value: 0 },
            uRadius: { value: 16 },
            uColor: { value: new Color(0.6, 0.65, 0.72) },
            uOpacity: { value: 0.5 },
          },
        }),
        true,
      ),
    );
    this.splash.frustumCulled = false;
    this.splash.renderOrder = 9;
    this.splash.visible = false;
    scene.add(this.splash);
  }

  apply(c: Conditions): void {
    this.kind = c.precipitation;
    // 노면 웅덩이 빗방울 파문 세기(비가 아니면 0).
    WET_UNIFORMS.uRain.value = this.kind === 'rain' ? c.precipitationRate : 0;
    const u = this.mesh.material.uniforms;
    this.mesh.visible = this.kind !== 'none';
    this.splash.visible = this.kind === 'rain';
    if (this.kind === 'rain') {
      u['uSnow']!.value = 0;
      (u['uFall']!.value as Vector3).set(1.2, -11, 0.6);
      u['uLength']!.value = 0.8;
      u['uWidth']!.value = 0.011;
      tone(u['uColor']!.value as Color, RAIN, c, 0.55);
      u['uOpacity']!.value = 0.32 * c.precipitationRate + 0.08;
      this.mesh.geometry.instanceCount = Math.round(this.mesh.geometry.getAttribute('aSeed').count * c.precipitationRate);
    } else if (this.kind === 'snow') {
      u['uSnow']!.value = 1;
      (u['uFall']!.value as Vector3).set(0.4, -1.5, 0.2);
      u['uLength']!.value = 0.06;
      u['uWidth']!.value = 0.06;
      tone(u['uColor']!.value as Color, FLAKE, c, 0.6);
      u['uOpacity']!.value = 0.85;
      this.mesh.geometry.instanceCount = Math.round(this.mesh.geometry.getAttribute('aSeed').count * c.precipitationRate);
    }
    tone(this.splash.material.uniforms['uColor']!.value as Color, RING, c, 0.6);
  }

  update(dt: number, camera: Camera, groundY: number, focusX: number, focusZ: number): void {
    // 카메라는 비·눈이 없을 때도 따라간다: 그사이 옮겨 간 거리를 켠 순간의 속도로 치면 눈발이 한 프레임 긴 줄로 번쩍인다.
    camera.getWorldPosition(cam);
    if (this.lastCam && dt > 0) {
      moved.subVectors(cam, this.lastCam).divideScalar(dt);
      if (moved.length() < JUMP_SPEED) this.camVel.copy(moved).clampLength(0, 120);
    }
    (this.lastCam ??= new Vector3()).copy(cam);
    if (this.kind === 'none') return;
    this.time += dt;
    const u = this.mesh.material.uniforms;
    (u['uCam']!.value as Vector3).copy(cam);
    u['uTime']!.value = this.time;
    const fall = u['uFall']!.value as Vector3;
    // 빗줄기 방향: 낙하 − 카메라 속도(고속에서 앞에서 날아드는 느낌).
    (u['uRel']!.value as Vector3).copy(fall).addScaledVector(this.camVel, this.kind === 'rain' ? -0.55 : -0.25);
    if (this.kind === 'snow') u['uLength']!.value = 0.06 + Math.min(1.2, this.camVel.length() * 0.012);
    const su = this.splash.material.uniforms;
    (su['uCenter']!.value as Vector3).set(focusX, groundY, focusZ);
    su['uTime']!.value = this.time;
  }
}
