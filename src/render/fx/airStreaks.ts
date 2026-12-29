import {
  Color,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  NormalBlending,
  PlaneGeometry,
  ShaderMaterial,
  Vector3,
  type Camera,
  type Scene,
} from 'three';
import type { Conditions } from '../../data/conditions';

/**
 * 고속에서 카메라 곁을 스치는 공기·먼지 줄무늬. 카메라를 감싼 상자 안 입자를 GPU에서 순환 배치하고(CPU 갱신 없음),
 * 카메라 속도 방향으로 늘여 그린다. 화면 가운데(차 자리)는 비우고 가장자리에만, 아주 옅게.
 * 비·눈은 강수 입자가 같은 역할을 하므로 끈다. 세기가 0이면 그리지 않는다(그리기 0회).
 */
const VERT = /* glsl */ `
attribute vec4 aSeed;
uniform vec3 uCam;
uniform vec3 uBox;
uniform vec3 uOffset;
uniform vec3 uVel;
uniform float uExposure;
uniform float uWidth;
varying float vFade;
varying vec2 vUv;
void main() {
  // 세계에 고정된 점(카메라가 지나가며 스친다)을 카메라 둘레 상자 안에서 순환(상자는 노면 아래를 빼고 조금 위로)
  vec3 box = uCam + uOffset;
  vec3 rel = mod(aSeed.xyz * uBox - box + uBox * 0.5, uBox) - uBox * 0.5 + uOffset;
  vec3 center = uCam + rel;
  float sp = length(uVel);
  vec3 dir = sp > 0.1 ? uVel / sp : vec3(0.0, 0.0, 1.0);
  vec3 toCam = normalize(cameraPosition - center);
  vec3 side = normalize(cross(dir, toCam));
  float len = sp * uExposure * (0.6 + 0.8 * aSeed.w);
  vec3 world = center + side * position.x * uWidth + dir * position.y * len;
  vec4 clip = projectionMatrix * viewMatrix * vec4(world, 1.0);
  // 너무 가까운 것·상자 가장자리(순환 경계)는 흐리게, 화면 가운데는 비운다
  vec2 ndc = clip.xy / max(clip.w, 0.001);
  vFade = smoothstep(1.5, 3.5, length(rel)) * (1.0 - smoothstep(uBox.x * 0.3, uBox.x * 0.5, length(rel.xz)))
    * smoothstep(0.45, 0.85, length(ndc * vec2(1.0, 0.85)));
  vUv = uv;
  gl_Position = clip;
}
`;

const FRAG = /* glsl */ `
uniform vec3 uColor;
uniform float uOpacity;
varying float vFade;
varying vec2 vUv;
void main() {
  float a = (1.0 - abs(vUv.x - 0.5) * 2.0) * smoothstep(0.0, 0.3, vUv.y) * (1.0 - smoothstep(0.55, 1.0, vUv.y));
  a *= vFade * uOpacity;
  if (a < 0.004) discard;
  gl_FragColor = vec4(uColor, a);
}
`;

const pos = new Vector3();

export class AirStreaks {
  private readonly mesh: Mesh<InstancedBufferGeometry, ShaderMaterial>;
  private readonly last = new Vector3();
  private readonly vel = new Vector3();
  private hasLast = false;
  private enabled = true;
  /** 시간대별 밝기(밤에는 거의 안 보이게 — 등 없는 산골의 밤은 노출이 높은 만큼 더 옅게). */
  private light = 1;

  constructor(scene: Scene, count: number) {
    const quad = new PlaneGeometry(1, 1).translate(0, 0.5, 0);
    const geo = new InstancedBufferGeometry();
    geo.index = quad.index;
    geo.setAttribute('position', quad.getAttribute('position'));
    geo.setAttribute('uv', quad.getAttribute('uv'));
    const seeds = new Float32Array(count * 4);
    for (let i = 0; i < seeds.length; i++) seeds[i] = Math.random();
    geo.setAttribute('aSeed', new InstancedBufferAttribute(seeds, 4));
    geo.instanceCount = count;
    this.mesh = new Mesh(
      geo,
      new ShaderMaterial({
        vertexShader: VERT,
        fragmentShader: FRAG,
        transparent: true,
        depthWrite: false,
        blending: NormalBlending,
        uniforms: {
          uCam: { value: new Vector3() },
          uBox: { value: new Vector3(24, 6, 24) },
          uOffset: { value: new Vector3(0, 1, 0) },
          uVel: { value: new Vector3() },
          uExposure: { value: 1 / 28 },
          uWidth: { value: 0.015 },
          uColor: { value: new Color(0.92, 0.94, 0.97) },
          uOpacity: { value: 0 },
        },
      }),
    );
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 10;
    this.mesh.visible = false;
    // AO(N8AO)는 투명 물체를 한 번 더 그려 그늘을 가리는데, 옅은 줄무늬에는 필요 없어 빼서 그리기 1회로 둔다.
    this.mesh.userData['treatAsOpaque'] = true;
    scene.add(this.mesh);
  }

  /** 비·눈이면 끄고, 시간대에 맞춰 밝기를 정한다. */
  apply(c: Conditions): void {
    this.enabled = c.precipitation === 'none';
    this.light = c.time === 'night' ? 0.39 / c.seenExposure : c.time === 'sunset' ? 0.75 : 1;
  }

  /** strength 0~1(속도감 표의 air). 카메라 속도는 직전 프레임 위치와의 차로 구한다. */
  update(dt: number, camera: Camera, strength: number): void {
    camera.getWorldPosition(pos);
    if (this.hasLast && dt > 0) {
      this.vel.subVectors(pos, this.last).divideScalar(dt);
      // 순간이동(리셋·카메라 전환)은 속도로 치지 않는다
      if (this.vel.lengthSq() > 150 * 150) this.vel.set(0, 0, 0);
    }
    this.last.copy(pos);
    this.hasLast = true;
    const opacity = this.enabled ? strength * 0.4 * this.light : 0;
    this.mesh.visible = opacity > 0.005;
    if (!this.mesh.visible) return;
    const u = this.mesh.material.uniforms;
    (u['uCam']!.value as Vector3).copy(pos);
    (u['uVel']!.value as Vector3).copy(this.vel);
    u['uOpacity']!.value = opacity;
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}
