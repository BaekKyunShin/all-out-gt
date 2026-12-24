import {
  Color,
  CustomBlending,
  DataTexture,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  LinearFilter,
  LinearMipmapLinearFilter,
  Mesh,
  OneFactor,
  OneMinusSrcAlphaFactor,
  PlaneGeometry,
  RedFormat,
  ShaderMaterial,
  SrcAlphaFactor,
  ZeroFactor,
  type Scene,
} from 'three';
import { clamp, smoothstep } from '../../core/math';
import { SHARP } from '../core/motionBlur';
import { SNOW_LOOK, type SnowSpray } from './snowSpray';

/** 눈구름 무늬 한 칸의 픽셀 수와 칸 수(가로·세로 각 2칸). */
const TILE = 96;
const TILES = 2;

/** 뭉게뭉게한 눈구름 무늬 네 가지(짙은 정도, 0~255). 가장자리는 0이라 칸끼리 번지지 않는다. */
function puffPattern(): Uint8Array<ArrayBuffer> {
  const side = TILE * TILES, px = new Uint8Array(side * side);
  const hash = (x: number, y: number, k: number): number => {
    const h = Math.sin(x * 127.1 + y * 311.7 + k * 74.7) * 43758.5453;
    return h - Math.floor(h);
  };
  const noise = (x: number, y: number, k: number): number => {
    const ix = Math.floor(x), iy = Math.floor(y), u = smoothstep(0, 1, x - ix), v = smoothstep(0, 1, y - iy);
    const a = hash(ix, iy, k), b = hash(ix + 1, iy, k), c = hash(ix, iy + 1, k), d = hash(ix + 1, iy + 1, k);
    return (a + (b - a) * u) * (1 - v) + (c + (d - c) * u) * v;
  };
  for (let j = 0; j < side; j++) {
    for (let i = 0; i < side; i++) {
      const k = Math.floor(j / TILE) * TILES + Math.floor(i / TILE);
      const x = ((i % TILE) + 0.5) / TILE, y = ((j % TILE) + 0.5) / TILE;
      const n = noise(x * 4, y * 4, k) * 0.45 + noise(x * 10, y * 10, k + 9) * 0.28 + noise(x * 34, y * 34, k + 19) * 0.27;
      const r = Math.hypot(x - 0.5, y - 0.5) * 2;
      px[j * side + i] = Math.round(255 * clamp(smoothstep(0.02, 0.95, 1 - r + (n - 0.5) * 0.8) * smoothstep(0.94, 0.7, r) * (0.55 + 0.6 * n), 0, 1));
    }
  }
  return px;
}

const VERT = /* glsl */ `
attribute vec4 iPos;
attribute vec4 iLook;
attribute vec3 iDrag;
uniform float uHeight;
varying vec2 vUv;
varying vec2 vSpun;
flat varying vec2 vPick;
varying float vAlpha;
varying float vLook;
varying float vLift;
varying float vRise;
#include <common>
#include <fog_pars_vertex>
void main() {
  vec3 center = iPos.xyz;
  float dist = distance(cameraPosition, center);
  // 지름 1m가 화면 높이에서 차지하는 비율
  float share = projectionMatrix[1][1] * 0.5 / max(dist, 0.01);
  vLook = iLook.z;
  // 화면에서 차지하는 크기의 상한: 화면 높이의 30%
  float size = min(iPos.w, 0.3 / share), wide = size;
  vAlpha = iLook.w * smoothstep(1.1, 3.2, dist);
  // 코앞에서 사라진 눈은 한 점으로 접어 그리는 넓이도 없앤다
  if (vAlpha < 0.01) wide = 0.0;
  // 부푼 눈구름이 바닥에 반쯤 묻혀 잘리지 않게 띄운다
  center.y = max(center.y, iLook.y + size * 0.3);
  // 날아가는 쪽으로 늘인다(화면에 비친 만큼만): 눈가루는 가루 줄기로, 눈구름은 조금 쓸린 덩어리로
  vec3 toCam = normalize(cameraPosition - center);
  vec3 sweep = iDrag - toCam * dot(iDrag, toCam);
  float len = length(sweep);
  vec3 along = len > 0.001 ? sweep / len : vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
  vec3 side = normalize(cross(along, toCam));
  float reach = wide > 0.0 ? clamp(size + len, wide, max(wide, 0.3 / share)) : 0.0;
  vec3 world = center + side * position.x * wide + along * position.y * reach;
  vLift = world.y - iLook.y;
  vRise = 0.5 + (world.y - center.y) / max(size, 0.01);
  vUv = uv;
  // 무늬는 네 가지를 저마다 다르게 돌려 쓴다(빛은 돌리지 않는다 — 늘 위가 밝다)
  float pick = floor(iLook.x * 4.0), turn = iLook.x * 25.1;
  vSpun = mat2(cos(turn), sin(turn), -sin(turn), cos(turn)) * position.xy + 0.5;
  vPick = vec2(mod(pick, 2.0), floor(pick * 0.5));
  vec4 mvPosition = viewMatrix * vec4(world, 1.0);
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}
`;

const FRAG = /* glsl */ `
uniform sampler2D uPuff;
uniform vec3 uLight;
uniform float uSoft;
varying vec2 vUv;
varying vec2 vSpun;
flat varying vec2 vPick;
varying float vAlpha;
varying float vLook;
varying float vLift;
varying float vRise;
#include <common>
#include <fog_pars_fragment>
void main() {
  float d = length(vUv - 0.5) * 2.0;
  // 돌린 네모의 귀퉁이는 칸 밖이다: 픽셀마다 칸 안으로 당긴다(칸 가장자리는 비어 있다)
  float body = texture2D(uPuff, (clamp(vSpun, 0.02, 0.98) + vPick) * 0.5).r;
  // 눈가루는 덩어리 없이 고른 안개에 가깝다. 눈구름도 결을 눅인다: 차체 위에서는 모션 블러가 없어 결이 그대로 연기처럼 보인다. 입자가 적은 품질은 더 고르게(솜뭉치로 보이지 않게).
  body = mix(body, (1.0 - smoothstep(0.0, 1.0, d)) * 0.75, vLook < 0.25 ? 0.75 : max(uSoft, 0.45));
  // 바닥과 만나는 선이 칼로 자른 듯 보이지 않게 바닥 가까이에서 옅어진다
  float a = body * smoothstep(0.0, 0.3, vLift);
  float lit = clamp(vRise * 1.15 - 0.2 + a * 0.35, 0.0, 1.0);
  a *= vAlpha;
  if (a < 0.004) discard;
  // 흰 눈밭 위에서도 덩어리가 읽히게 아래쪽은 옅은 그늘(짙으면 회색 연기로 보인다)
  gl_FragColor = vec4(mix(vec3(0.55, 0.6, 0.68), vec3(1.4, 1.4, 1.42), lit) * uLight, a);
  #include <fog_fragment>
}
`;

/** 눈덩이가 카메라에서 본 만큼 움직인 자국의 길이(초). 짧게 — 길면 눈발이나 빗줄기로 보인다. */
const SHUTTER = 1 / 100;

const CHUNK_VERT = /* glsl */ `
attribute vec4 iPos;
attribute vec4 iTail;
uniform float uHeight;
varying vec2 vSpun;
flat varying vec2 vPick;
varying vec2 vAt;
varying float vRise;
flat varying float vTiny;
#include <common>
#include <fog_pars_vertex>
void main() {
  vec3 toCam = cameraPosition - iPos.xyz;
  float dist = length(toCam);
  float pixel = dist * 2.0 / (projectionMatrix[1][1] * uHeight);
  // 화면 높이의 0.85%보다 커지지 않고, 멀어도 두 픽셀 반보다 작아지지 않는다(깜빡거린다). 카메라로 날아온 것은 작아지며 사라진다.
  float size = max(min(iPos.w, uHeight * 0.0085 * pixel), pixel * 2.5) * smoothstep(1.0, 3.6, dist);
  toCam /= max(dist, 0.001);
  vec3 sweep = iTail.xyz - toCam * dot(iTail.xyz, toCam);
  float len = length(sweep);
  vec3 along = len > 0.001 ? sweep / len : vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
  vec3 side = normalize(cross(along, toCam));
  vec3 off = side * position.x * size + along * position.y * (size + min(len, size * 1.3));
  vTiny = 1.0 - smoothstep(3.0, 7.0, size / pixel);
  vRise = 0.5 + off.y / max(size, 0.001);
  vAt = position.xy * 2.0;
  float pick = floor(iTail.w * 4.0), turn = iTail.w * 25.1;
  vSpun = mat2(cos(turn), sin(turn), -sin(turn), cos(turn)) * position.xy + 0.5;
  vPick = vec2(mod(pick, 2.0), floor(pick * 0.5));
  vec4 mvPosition = viewMatrix * vec4(iPos.xyz + off, 1.0);
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}
`;

const CHUNK_FRAG = /* glsl */ `
uniform sampler2D uPuff;
uniform vec3 uLight;
varying vec2 vSpun;
flat varying vec2 vPick;
varying vec2 vAt;
varying float vRise;
flat varying float vTiny;
#include <common>
#include <fog_pars_fragment>
void main() {
  // 울퉁불퉁한 덩이: 눈구름 무늬를 딱 잘라 쓴다. 몇 픽셀짜리는 그냥 둥근 점이다.
  float lump = texture2D(uPuff, (clamp(vSpun, 0.02, 0.98) + vPick) * 0.5).r;
  // 가장자리와 끝은 부드럽게 — 딱 자르면 오려 붙인 종잇조각으로 보인다.
  float body = mix(smoothstep(0.1, 0.5, lump), smoothstep(1.0, 0.35, length(vAt)), vTiny);
#ifdef MARK
  if (body < 0.3) discard;
  gl_FragColor = vec4(${SHARP.opacity.toFixed(1)});
#else
  if (body < 0.01) discard;
  gl_FragColor = vec4(mix(vec3(0.95, 0.99, 1.07), vec3(1.6, 1.6, 1.62), smoothstep(0.15, 0.7, vRise)) * uLight, body);
  #include <fog_fragment>
#endif
}
`;

/**
 * 눈 입자를 그리기 세 번으로: 옅은 층(눈가루·눈구름), 눈덩이의 색, 눈덩이의 표시(알파만). 장면에 늘 걸어 두어 첫 드리프트에서 셰이더를 짓느라 멈추지 않는다(0개면 그리지 않는다).
 * 눈덩이는 깊이를 쓰지 않아 모션 블러가 뒤 노면의 움직임으로 줄처럼 번지게 한다 → 불꽃처럼 SHARP 알파를 적어 건너뛰게 한다.
 * 색은 가장자리가 부드러운 보통 혼합이라 알파를 같이 적을 수 없어 표시를 따로 그린다.
 */
export class SnowRenderer {
  private readonly mesh: Mesh<InstancedBufferGeometry, ShaderMaterial>;
  private readonly pos: InstancedBufferAttribute;
  /** 무늬 난수 · 바닥 높이 · 꼴(SNOW_LOOK) · 불투명도. */
  private readonly look: InstancedBufferAttribute;
  /** 날아가는 쪽으로 늘여 그릴 길이(m). */
  private readonly drag: InstancedBufferAttribute;
  private readonly puff: DataTexture;
  private readonly chunks: Mesh<InstancedBufferGeometry, ShaderMaterial>;
  private readonly marks: Mesh<InstancedBufferGeometry, ShaderMaterial>;
  private readonly chunkPos: InstancedBufferAttribute;
  /** 카메라에서 본 자국(m) · 무늬 난수. */
  private readonly chunkTail: InstancedBufferAttribute;

  constructor(scene: Scene, capacity: number) {
    const quad = new PlaneGeometry(1, 1), geo = new InstancedBufferGeometry();
    geo.index = quad.index;
    geo.setAttribute('position', quad.getAttribute('position'));
    geo.setAttribute('uv', quad.getAttribute('uv'));
    geo.setAttribute('iPos', (this.pos = new InstancedBufferAttribute(new Float32Array(capacity * 4), 4)));
    geo.setAttribute('iLook', (this.look = new InstancedBufferAttribute(new Float32Array(capacity * 4), 4)));
    geo.setAttribute('iDrag', (this.drag = new InstancedBufferAttribute(new Float32Array(capacity * 3), 3)));
    geo.instanceCount = 0;
    this.puff = new DataTexture(puffPattern(), TILE * TILES, TILE * TILES, RedFormat);
    this.puff.minFilter = LinearMipmapLinearFilter;
    this.puff.magFilter = LinearFilter;
    this.puff.generateMipmaps = true;
    this.puff.needsUpdate = true;
    this.mesh = new Mesh(geo, new ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      transparent: true,
      depthWrite: false,
      fog: true,
      uniforms: {
        uPuff: { value: this.puff },
        uLight: { value: new Color(1, 1, 1) },
        uHeight: { value: 720 },
        uSoft: { value: 0 },
        fogColor: { value: new Color() },
        fogNear: { value: 1 },
        fogFar: { value: 1000 },
        fogDensity: { value: 0.001 },
      },
    }));
    this.mesh.name = 'snow-spray';
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 11;
    this.mesh.onBeforeRender = (gl) => {
      this.mesh.material.uniforms['uHeight']!.value = gl.getRenderTarget()?.height ?? gl.domElement.height;
    };
    scene.add(this.mesh);

    const lumps = new InstancedBufferGeometry();
    lumps.index = quad.index;
    lumps.setAttribute('position', quad.getAttribute('position'));
    lumps.setAttribute('iPos', (this.chunkPos = new InstancedBufferAttribute(new Float32Array(capacity * 4), 4)));
    lumps.setAttribute('iTail', (this.chunkTail = new InstancedBufferAttribute(new Float32Array(capacity * 4), 4)));
    lumps.instanceCount = 0;
    this.chunks = new Mesh(lumps, new ShaderMaterial({
      vertexShader: CHUNK_VERT,
      fragmentShader: CHUNK_FRAG,
      transparent: true,
      blending: CustomBlending,
      blendSrc: SrcAlphaFactor,
      blendDst: OneMinusSrcAlphaFactor,
      blendSrcAlpha: ZeroFactor,
      blendDstAlpha: OneFactor,
      depthWrite: false,
      fog: true,
      uniforms: {
        uPuff: { value: this.puff },
        uLight: { value: this.mesh.material.uniforms['uLight']!.value },
        uHeight: { value: 720 },
        fogColor: { value: new Color() },
        fogNear: { value: 1 },
        fogFar: { value: 1000 },
        fogDensity: { value: 0.001 },
      },
    }));
    this.chunks.name = 'snow-chunks';
    this.chunks.frustumCulled = false;
    this.chunks.renderOrder = 11.5;
    this.chunks.userData['treatAsOpaque'] = true;
    this.chunks.onBeforeRender = (gl) => {
      this.chunks.material.uniforms['uHeight']!.value = gl.getRenderTarget()?.height ?? gl.domElement.height;
    };
    scene.add(this.chunks);

    const { uniforms } = this.chunks.material;
    this.marks = new Mesh(lumps, new ShaderMaterial({
      vertexShader: CHUNK_VERT,
      fragmentShader: CHUNK_FRAG,
      defines: { MARK: '' },
      transparent: true,
      blending: CustomBlending,
      blendSrc: ZeroFactor,
      blendDst: OneFactor,
      blendSrcAlpha: OneFactor,
      blendDstAlpha: ZeroFactor,
      depthWrite: false,
      fog: true,
      uniforms,
    }));
    this.marks.name = 'snow-marks';
    this.marks.frustumCulled = false;
    this.marks.renderOrder = 11.6;
    this.marks.userData['treatAsOpaque'] = true;
    scene.add(this.marks);
  }

  setLight(r: number, g: number, b: number): void {
    this.mesh.material.uniforms['uLight']!.value.setRGB(r, g, b);
  }

  /** view = 카메라가 따라가는 차의 속도(눈덩이의 자국은 카메라에서 본 만큼만). */
  sync(snow: SnowSpray, view: { vx: number; vz: number }): void {
    // 입자가 적은 품질은 덩어리를 고르게 펴고 날아가는 쪽으로 더 늘인다(솜뭉치·쌀알로 보이지 않게)
    const sparse = 1 - snow.density;
    this.mesh.material.uniforms['uSoft']!.value = Math.min(0.85, sparse * 1.6);
    const { pool } = snow, p = this.pos.array as Float32Array, l = this.look.array as Float32Array, d = this.drag.array as Float32Array;
    const cp = this.chunkPos.array as Float32Array, ct = this.chunkTail.array as Float32Array;
    let n = 0, m = 0;
    const { powder, grain } = SNOW_LOOK;
    if (snow.alive > 0) for (let i = 0; i < pool.capacity; i++) {
      if (pool.life[i]! <= 0) continue;
      const t = pool.age[i]! / pool.life[i]!, look = pool.color[i * 4 + 2]!;
      if (look === grain) {
        const k = m++ * 4, open = Math.min(SHUTTER, pool.age[i]!);
        cp[k] = pool.px[i]!;
        cp[k + 1] = pool.py[i]!;
        cp[k + 2] = pool.pz[i]!;
        cp[k + 3] = pool.size0[i]! * Math.min(1, (1 - t) * 4); // 옅어지는 대신 작아지며 사라진다
        ct[k] = (pool.vx[i]! - view.vx) * open;
        ct[k + 1] = pool.vy[i]! * open;
        ct[k + 2] = (pool.vz[i]! - view.vz) * open;
        ct[k + 3] = pool.color[i * 4]!;
        continue;
      }
      const j = n++, k = j * 4;
      p[k] = pool.px[i]!;
      p[k + 1] = pool.py[i]!;
      p[k + 2] = pool.pz[i]!;
      // 눈구름은 처음에 확 부풀고 천천히 멈춘다
      p[k + 3] = pool.size0[i]! + (pool.size1[i]! - pool.size0[i]!) * (1 - (1 - t) * (1 - t));
      l[k] = pool.color[i * 4]!;
      l[k + 1] = pool.color[i * 4 + 1]!;
      l[k + 2] = look;
      l[k + 3] = pool.color[i * 4 + 3]! * smoothstep(0, look === powder ? 0.22 : 0.3, t) * (1 - t) * (look === powder ? 1.35 * (1 - t) : 1);
      const open = look === powder ? 1 / 18 : 1 / 40 + sparse / 60;
      d[j * 3] = pool.vx[i]! * open;
      d[j * 3 + 1] = pool.vy[i]! * open;
      d[j * 3 + 2] = pool.vz[i]! * open;
    }
    this.mesh.geometry.instanceCount = n;
    this.chunks.geometry.instanceCount = m;
    for (const [a, used] of [[this.pos, n], [this.look, n], [this.drag, n], [this.chunkPos, m], [this.chunkTail, m]] as const) {
      if (used === 0) continue;
      a.clearUpdateRanges();
      a.addUpdateRange(0, used * a.itemSize);
      a.needsUpdate = true;
    }
  }

  dispose(): void {
    for (const m of [this.mesh, this.chunks, this.marks]) {
      m.removeFromParent();
      m.geometry.dispose();
      m.material.dispose();
    }
    this.puff.dispose();
  }
}
