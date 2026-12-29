import { Color, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, NormalBlending, PlaneGeometry, ShaderMaterial, Vector3, type Scene } from 'three';
import { damp } from '../../core/math';
import type { Conditions } from '../../data/conditions';

/**
 * 슬립스트림 바람 터널: 앞차 꽁무니에서 시작해 내 차 둘레(옆·위)를 감싸며 뒤로 흘러가는 옅은 공기 줄무늬.
 * 앞차 기준으로 줄무늬가 흐르는 관(tube)을 GPU에서 순환 배치하고(CPU 갱신은 앞차·내 차 위치뿐),
 * 흐르는 방향으로 늘여 그린다. 카메라 가까이 오면 흐려져 화면을 덮지 않는다. 세기가 0이면 그리지 않는다(그리기 0회).
 */
const VERT = /* glsl */ `
attribute vec4 aSeed;
uniform vec3 uFrom;
uniform vec3 uDir;
uniform vec3 uSide;
uniform float uLen;
uniform float uTime;
uniform float uFlow;
uniform float uStrength;
varying float vFade;
varying vec2 vUv;
void main() {
  // 앞차 꽁무니(0) → 내 차 뒤(1)로 흐르며 관이 점점 넓어진다.
  float t = fract(aSeed.z + uTime * uFlow / uLen);
  float s = t * uLen;
  float r = mix(0.5, 1.8, smoothstep(0.0, 1.0, t)) * (0.8 + 0.4 * aSeed.y);
  // 위를 0으로 양옆 ±112°(바닥 아래로는 가지 않게)
  float ang = (aSeed.x * 2.0 - 1.0) * 1.95;
  vec3 center = uFrom + uDir * s + uSide * (sin(ang) * r * 1.15) + vec3(0.0, cos(ang) * r * 0.7, 0.0);
  vec3 toCam = normalize(cameraPosition - center);
  vec3 side = normalize(cross(uDir, toCam));
  float len = 0.8 + 2.0 * aSeed.w;
  vec3 world = center + side * position.x * 0.028 + uDir * position.y * len;
  gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
  float camD = length(cameraPosition - center);
  vFade = uStrength * smoothstep(0.0, 0.12, t) * (1.0 - smoothstep(0.72, 1.0, t)) * smoothstep(1.6, 4.0, camD) * (0.45 + 0.55 * aSeed.w);
  vUv = uv;
}
`;

const FRAG = /* glsl */ `
uniform vec3 uColor;
uniform float uOpacity;
varying float vFade;
varying vec2 vUv;
void main() {
  float a = (1.0 - abs(vUv.x - 0.5) * 2.0) * smoothstep(0.0, 0.35, vUv.y) * (1.0 - smoothstep(0.6, 1.0, vUv.y));
  a *= vFade * uOpacity;
  if (a < 0.004) discard;
  gl_FragColor = vec4(uColor, a);
}
`;

export interface SlipLead {
  x: number;
  y: number;
  z: number;
  yaw: number;
  halfLength: number;
}

export interface SlipFollower {
  x: number;
  y: number;
  z: number;
}

const UP = new Vector3(0, 1, 0);
/** 관 가운데 높이(차체 중간쯤, m). */
const CORE_HEIGHT = 0.55;

export class SlipstreamFx {
  private readonly mesh: Mesh<InstancedBufferGeometry, ShaderMaterial>;
  private readonly from = new Vector3();
  private readonly dir = new Vector3(0, 0, -1);
  private readonly side = new Vector3(1, 0, 0);
  private level = 0;
  private time = 0;
  private enabled = true;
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
          uFrom: { value: this.from },
          uDir: { value: this.dir },
          uSide: { value: this.side },
          uLen: { value: 20 },
          uTime: { value: 0 },
          uFlow: { value: 16 },
          uStrength: { value: 0 },
          uColor: { value: new Color(0.86, 0.95, 1) },
          uOpacity: { value: 0.3 },
        },
      }),
    );
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 10;
    this.mesh.visible = false;
    // AO는 투명 물체를 한 번 더 그리는데, 옅은 줄무늬에는 필요 없어 빼서 그리기 1회로 둔다(공기 줄무늬와 같음).
    this.mesh.userData['treatAsOpaque'] = true;
    scene.add(this.mesh);
  }

  get visible(): boolean {
    return this.mesh.visible;
  }

  /** 비·눈이면 끄고(물보라·강수가 대신), 시간대에 맞춰 밝기를 정한다(등 없는 산골의 밤은 노출이 높은 만큼 더 옅게). */
  apply(c: Conditions): void {
    this.enabled = c.precipitation === 'none';
    this.light = c.time === 'night' ? 0.455 / c.seenExposure : c.time === 'sunset' ? 0.8 : 1;
  }

  /** 매 프레임. lead = 슬립스트림을 주는 앞차(없으면 null), me = 내 차, strength 0~1. 들고 날 때 부드럽게. */
  update(dt: number, lead: SlipLead | null, me: SlipFollower, strength: number): void {
    this.level = damp(this.level, lead && this.enabled ? strength : 0, lead ? 5 : 4, dt);
    if (this.level < 0.01) this.level = 0;
    this.time += dt;
    this.mesh.visible = this.level > 0 && this.enabled;
    if (lead) {
      this.from.set(lead.x - Math.sin(lead.yaw) * lead.halfLength, lead.y + CORE_HEIGHT, lead.z - Math.cos(lead.yaw) * lead.halfLength);
      this.dir.set(me.x - this.from.x, 0, me.z - this.from.z);
      const d = this.dir.length();
      if (d > 0.5) {
        this.dir.divideScalar(d);
        this.side.crossVectors(this.dir, UP).normalize();
        this.mesh.material.uniforms['uLen']!.value = d + 8;
      }
    }
    if (!this.mesh.visible) return;
    const u = this.mesh.material.uniforms;
    u['uTime']!.value = this.time;
    u['uStrength']!.value = this.level;
    u['uOpacity']!.value = 0.3 * this.light;
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}
