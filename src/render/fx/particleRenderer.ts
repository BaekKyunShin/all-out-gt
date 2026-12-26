import {
  AdditiveBlending,
  Color,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  NormalBlending,
  PlaneGeometry,
  ShaderMaterial,
  type Scene,
} from 'three';
import type { ParticlePool } from './fxCore';

const VERT = /* glsl */ `
attribute vec4 iPos;
attribute vec4 iCol;
attribute vec3 iVel;
attribute float iFloor;
uniform float uStretch;
varying vec4 vCol;
varying vec2 vUv;
varying float vLift;
#include <common>
#include <fog_pars_vertex>
void main() {
  vec3 center = iPos.xyz;
  float size = iPos.w;
  vec3 toCam = normalize(cameraPosition - center);
  vec3 axis;
  float len = size;
  float speed = length(iVel);
  if (uStretch > 0.5 && speed > 0.5) {
    axis = iVel / speed;
    len = size + speed * 0.035;
  } else {
    axis = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
  }
  vec3 side = normalize(cross(axis, toCam));
  vec3 world = center + side * position.x * size + axis * position.y * len;
  vCol = iCol;
  vUv = uv;
  vLift = world.y - iFloor;
  vec4 mvPosition = viewMatrix * vec4(world, 1.0);
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}
`;

const FRAG = /* glsl */ `
uniform vec3 uLight;
uniform float uGlow;
uniform float uMelt;
varying vec4 vCol;
varying vec2 vUv;
varying float vLift;
#include <common>
#include <fog_pars_fragment>
void main() {
  float d = length(vUv - 0.5) * 2.0;
  float a = uGlow > 0.5 ? pow(max(0.0, 1.0 - d), 1.6) : (1.0 - smoothstep(0.35, 1.0, d)) * (0.75 + 0.25 * sin(vUv.x * 9.0 + vUv.y * 7.0));
  a *= vCol.a;
  // 땅과 만나는 줄이 칼로 자른 듯 보이지 않게 땅 가까이에서 옅어진다.
  if (uMelt > 0.5) a *= smoothstep(0.0, 0.45, vLift);
  if (a < 0.004) discard;
  vec3 col = uGlow > 0.5 ? vCol.rgb : vCol.rgb * uLight;
  gl_FragColor = vec4(col, a);
  #include <fog_fragment>
}
`;

function makeLayer(capacity: number, glow: boolean): Mesh<InstancedBufferGeometry, ShaderMaterial> {
  const quad = new PlaneGeometry(1, 1);
  const geo = new InstancedBufferGeometry();
  geo.index = quad.index;
  geo.setAttribute('position', quad.getAttribute('position'));
  geo.setAttribute('uv', quad.getAttribute('uv'));
  geo.setAttribute('iPos', new InstancedBufferAttribute(new Float32Array(capacity * 4), 4));
  geo.setAttribute('iCol', new InstancedBufferAttribute(new Float32Array(capacity * 4), 4));
  geo.setAttribute('iVel', new InstancedBufferAttribute(new Float32Array(capacity * 3), 3));
  geo.setAttribute('iFloor', new InstancedBufferAttribute(new Float32Array(capacity), 1));
  geo.instanceCount = 0;
  const mat = new ShaderMaterial({
    vertexShader: VERT,
    fragmentShader: FRAG,
    transparent: true,
    depthWrite: false,
    fog: true,
    blending: glow ? AdditiveBlending : NormalBlending,
    uniforms: {
      uLight: { value: new Color(1, 1, 1) },
      uGlow: { value: glow ? 1 : 0 },
      uStretch: { value: glow ? 1 : 0 },
      uMelt: { value: 0 },
      fogColor: { value: new Color() },
      fogNear: { value: 1 },
      fogFar: { value: 1000 },
      fogDensity: { value: 0.001 },
    },
  });
  const m = new Mesh(geo, mat);
  m.frustumCulled = false;
  m.renderOrder = glow ? 12 : 11;
  return m;
}

/** 입자 풀 → 화면: 연기·먼지·물보라(일반 혼합) + 불꽃·화염(가산 혼합), 각각 그리기 1회. */
export class ParticleRenderer {
  private readonly soft: Mesh<InstancedBufferGeometry, ShaderMaterial>;
  private readonly glow: Mesh<InstancedBufferGeometry, ShaderMaterial>;

  constructor(scene: Scene, capacity: number) {
    this.soft = makeLayer(capacity, false);
    this.glow = makeLayer(capacity, true);
    scene.add(this.soft, this.glow);
  }

  /** 연기 밝기(시간대·날씨에 맞춰 주변광 색). */
  setLight(r: number, g: number, b: number): void {
    this.soft.material.uniforms['uLight']!.value.setRGB(r, g, b);
  }

  /** 땅과 만나는 줄을 녹인다(땅의 높이를 준 입자만). */
  setMelt(on: boolean): void {
    for (const layer of [this.soft, this.glow]) layer.material.uniforms['uMelt']!.value = on ? 1 : 0;
  }

  sync(pool: ParticlePool): void {
    const layers = [this.soft, this.glow];
    const counts = [0, 0];
    for (let i = 0; i < pool.capacity; i++) {
      if (pool.life[i]! <= 0) continue;
      const g = pool.glow[i]!;
      const layer = layers[g]!;
      const n = counts[g]!++;
      const t = pool.age[i]! / pool.life[i]!;
      const pos = layer.geometry.getAttribute('iPos') as InstancedBufferAttribute;
      const col = layer.geometry.getAttribute('iCol') as InstancedBufferAttribute;
      const vel = layer.geometry.getAttribute('iVel') as InstancedBufferAttribute;
      const pa = pos.array as Float32Array;
      const ca = col.array as Float32Array;
      const va = vel.array as Float32Array;
      pa[n * 4] = pool.px[i]!;
      pa[n * 4 + 1] = pool.py[i]!;
      pa[n * 4 + 2] = pool.pz[i]!;
      pa[n * 4 + 3] = pool.size0[i]! + (pool.size1[i]! - pool.size0[i]!) * t;
      const c = i * 4;
      const fadeIn = Math.min(1, t * 8);
      ca[n * 4] = pool.color[c]!;
      ca[n * 4 + 1] = pool.color[c + 1]!;
      ca[n * 4 + 2] = pool.color[c + 2]!;
      ca[n * 4 + 3] = pool.color[c + 3]! * (1 - t) * (g ? 1 : fadeIn);
      va[n * 3] = pool.vx[i]!;
      va[n * 3 + 1] = pool.vy[i]!;
      va[n * 3 + 2] = pool.vz[i]!;
      (layer.geometry.getAttribute('iFloor').array as Float32Array)[n] = pool.floor[i]!;
    }
    layers.forEach((layer, k) => {
      layer.geometry.instanceCount = counts[k]!;
      for (const name of ['iPos', 'iCol', 'iVel', 'iFloor']) {
        const a = layer.geometry.getAttribute(name) as InstancedBufferAttribute;
        a.clearUpdateRanges();
        a.addUpdateRange(0, counts[k]! * a.itemSize);
        a.needsUpdate = true;
      }
    });
  }
}
