import { InstancedBufferAttribute, InstancedBufferGeometry, Mesh, PlaneGeometry, ShaderMaterial, Vector3, type Scene } from 'three';
import { SHARP } from '../core/motionBlur';
import type { Sparks } from './sparks';

/** 셔터가 열린 시간(초): 불꽃이 그동안 카메라에서 본 만큼 움직인 길이가 줄기의 길이다. */
const SHUTTER = 1 / 42;

const VERT = /* glsl */ `
attribute vec4 iPos;
attribute vec4 iVel;
uniform vec3 uView;
uniform float uHeight;
varying vec2 vUv;
varying float vHeat;
varying float vThin;
void main() {
  // 차와 나란히 나는 불꽃은 점으로, 뒤로 처지는 불꽃은 줄로 보인다. 머리(uv.y = 1)가 지금 자리다.
  vec3 v = iVel.xyz - uView;
  float speed = length(v);
  vec3 axis = speed > 0.01 ? v / speed : vec3(0.0, 1.0, 0.0);
  vec3 toCam = cameraPosition - iPos.xyz;
  float dist = length(toCam);
  // 먼 불꽃도 두 픽셀보다 가늘어지지 않고(깜빡거린다 — 넓힌 만큼 옅게), 코앞의 불꽃도 화면 높이의 1/300보다 굵어지지 않는다(널빤지처럼 보인다).
  float pixel = dist * 2.0 / (projectionMatrix[1][1] * uHeight);
  float width = max(min(iPos.w, pixel * uHeight / 300.0), pixel * 2.0);
  vThin = clamp(iPos.w / width, 0.45, 1.0) * smoothstep(0.3, 2.6, dist);
  vec3 side = normalize(cross(axis, toCam) + vec3(1e-5, 0.0, 0.0));
  vec3 world = iPos.xyz + side * position.x * width + axis * ((position.y - 0.5) * speed * ${SHUTTER.toFixed(4)} + position.y * width);
  vHeat = iVel.w;
  vUv = uv;
  gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
}
`;

const FRAG = /* glsl */ `
varying vec2 vUv;
varying float vHeat;
varying float vThin;
void main() {
  float across = 1.0 - abs(vUv.x - 0.5) * 2.0;
  float along = smoothstep(0.0, 0.75, vUv.y) * (1.0 - smoothstep(0.88, 1.0, vUv.y));
  // 머리는 희노랗고 꼬리와 가장자리로 갈수록, 식을수록 붉다
  float heat = vHeat * (0.45 + 0.55 * vUv.y) * (0.6 + 0.4 * across);
  vec3 color = mix(vec3(0.55, 0.05, 0.005), vec3(1.0, 0.25, 0.012), smoothstep(0.05, 0.45, heat));
  color = mix(color, vec3(1.0, 0.6, 0.14), smoothstep(0.5, 0.95, heat));
  float light = (0.8 + 30.0 * heat * heat) * across * along * vThin;
  if (light < 0.02) discard;
  gl_FragColor = vec4(color * light, ${SHARP.opacity.toFixed(1)});
}
`;

/** 불꽃 줄기를 그리기 한 번으로. 장면에 늘 걸어 두어 첫 충돌에서 셰이더를 짓느라 멈추지 않는다(0개면 그리지 않는다). */
export class SparkRenderer {
  private readonly mesh: Mesh<InstancedBufferGeometry, ShaderMaterial>;
  private readonly pos: InstancedBufferAttribute;
  private readonly vel: InstancedBufferAttribute;

  constructor(scene: Scene, capacity: number) {
    const quad = new PlaneGeometry(1, 1), geo = new InstancedBufferGeometry();
    geo.index = quad.index;
    geo.setAttribute('position', quad.getAttribute('position'));
    geo.setAttribute('uv', quad.getAttribute('uv'));
    geo.setAttribute('iPos', (this.pos = new InstancedBufferAttribute(new Float32Array(capacity * 4), 4)));
    geo.setAttribute('iVel', (this.vel = new InstancedBufferAttribute(new Float32Array(capacity * 4), 4)));
    geo.instanceCount = 0;
    this.mesh = new Mesh(geo, new ShaderMaterial({
      vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthWrite: false, ...SHARP,
      uniforms: { uView: { value: new Vector3() }, uHeight: { value: 720 } },
    }));
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 12;
    this.mesh.userData['treatAsOpaque'] = true;
    this.mesh.onBeforeRender = (gl) => {
      this.mesh.material.uniforms['uHeight']!.value = gl.getRenderTarget()?.height ?? gl.domElement.height;
    };
    scene.add(this.mesh);
  }

  /** view = 카메라가 따라가는 차의 속도. */
  sync(s: Sparks, view: { vx: number; vz: number }): void {
    const p = this.pos.array as Float32Array, v = this.vel.array as Float32Array;
    let n = 0;
    if (s.count > 0) for (let i = 0; i < s.capacity; i++) {
      if (s.life[i]! <= 0) continue;
      const k = n++ * 4;
      p[k] = s.px[i]!; p[k + 1] = s.py[i]!; p[k + 2] = s.pz[i]!; p[k + 3] = s.width[i]!;
      v[k] = s.vx[i]!; v[k + 1] = s.vy[i]!; v[k + 2] = s.vz[i]!; v[k + 3] = s.heat[i]! * (1 - s.age[i]! / s.life[i]!);
    }
    this.mesh.geometry.instanceCount = n;
    if (n === 0) return;
    this.mesh.material.uniforms['uView']!.value.set(view.vx, 0, view.vz);
    for (const a of [this.pos, this.vel]) {
      a.clearUpdateRanges();
      a.addUpdateRange(0, n * 4);
      a.needsUpdate = true;
    }
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}
