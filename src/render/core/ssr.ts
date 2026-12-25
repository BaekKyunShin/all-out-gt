import { Pass } from 'postprocessing';
import {
  Color,
  GLSL3,
  HalfFloatType,
  LinearFilter,
  LinearMipmapLinearFilter,
  Matrix4,
  NoBlending,
  RGBAFormat,
  ShaderMaterial,
  Vector2,
  Vector3,
  WebGLRenderTarget,
  type PerspectiveCamera,
  type Texture,
  type WebGLRenderer,
} from 'three';
import { MAX_REFLECTED_CARS, REFLECTION_MATH_GLSL } from './reflectionMath';
import { ROAD_REFLECTIONS, ROAD_SSR_UNIFORMS, reflectionPassActive, trackReflectionPass } from './ssrState';

export { ROAD_REFLECTIONS, ROAD_SSR_MIN_WETNESS, ROAD_SSR_UNIFORMS, roadReflectionsActive } from './ssrState';

/**
 * 젖은 노면 화면 공간 반사(SSR) 패스: RenderPass·AO 뒤, 속도·모션 블러·블룸 앞에 끼운다.
 *
 * 약속(ssrState.ts): 반사를 받는 재질(노면·연석·런오프)은 반사가 켜진 프레임에 출력 알파에 −반사 세기(물 덮임 0~1)를 적고,
 * 다음 프레임에 이 패스가 만든 반사 버퍼를 자기 월드 위치로 되짚어 읽어 환경 반사 대신 쓴다.
 * 장면 버퍼는 읽기만 하고 쓰지 않는다(전체 화면 복사·MSAA 쓰기 없음).
 *
 * 1) 추적(반 해상도): 노면 픽셀에서 위로 튄 광선을 깊이 버퍼 위로 걸어(가까운 곳 촘촘히 → 이분 탐색) 맞은 곳 색을 가져온다.
 * 2) 번짐(반 해상도): 거칠기·시선 각·접촉 거리로 세로로 긴 줄기 모양으로 모은다(밉맵으로 가로 폭).
 * 그리기 2회. 마른 날(젖음 < ROAD_SSR_MIN_WETNESS)이고 반사 받는 수면(바다)도 없으면 패스 전체를 건너뛴다.
 * 수면은 날씨와 무관하게 받는다(ssrState.waterReflectionsActive) — 마른 날에는 수면 픽셀만 알파에 표시해 광선을 쏜다.
 */

const VERTEX = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = position.xy * 0.5 + 0.5;
  gl_Position = vec4(position.xy, 1.0, 1.0);
}
`;

const COMMON = /* glsl */ `
precision highp float;
#include <packing>
uniform sampler2D tDepth;
uniform float uNear;
uniform float uFar;
uniform vec2 uNdcToView;
uniform vec3 uUpView;
varying vec2 vUv;
${REFLECTION_MATH_GLSL}
/** 깊이 → 뷰 공간 위치(대칭 원근 투영). */
vec3 viewPosition(vec2 uv, float d) {
  float z = perspectiveDepthToViewZ(d, uNear, uFar);
  return vec3((uv * 2.0 - 1.0) * uNdcToView * -z, z);
}
/** 화면 위치의 장면 깊이(카메라 축 거리, m). */
float sceneW(vec2 uv) {
  return -perspectiveDepthToViewZ(textureLod(tDepth, uv, 0.0).r, uNear, uFar);
}
/** 픽셀마다 고정된 잡음(시간에 따라 바뀌지 않아 주행 중 반짝이지 않는다). */
float ign(vec2 p) {
  return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715))));
}
`;

const TRACE = /* glsl */ `
${COMMON}
uniform sampler2D tColor;
uniform mat4 uProj;
uniform vec2 uFullSize;
uniform int uCarCount;
uniform mat4 uCarFromView[${MAX_REFLECTED_CARS}];
uniform vec2 uCarSize[${MAX_REFLECTED_CARS}];
layout(location = 0) out vec4 outColor;
layout(location = 1) out vec4 outInfo;

/** 장면 알파 → 반사 세기: 노면은 −세기(−1~0), 수면은 −1 − 세기(−2~−1). 반사를 안 받으면 0. */
float reflectWeight(float a) {
  float m = max(-a, 0.0);
  return m > 1.0 ? m - 1.0 : m;
}

/** 이 광선이 가장 먼저 드는 차까지의 거리(m). 어느 차에도 안 들면 −1. */
float carAhead(vec3 o, vec3 d) {
  float near = -1.0;
  for (int i = 0; i < uCarCount; i++) {
    float t = carEntry((uCarFromView[i] * vec4(o, 1.0)).xyz, mat3(uCarFromView[i]) * d, uCarSize[i]);
    if (t >= 0.0 && (near < 0.0 || t < near)) near = t;
  }
  return near;
}

void main() {
  ivec2 full = ivec2(uFullSize);
  ivec2 base = min(ivec2(gl_FragCoord.xy) * 2, full - 2);
  // 2×2 원 해상도 픽셀 중 반사가 가장 센 곳에서 쏜다(차 가장자리에 걸쳐도 노면이면 빈칸이 안 생기게).
  float a00 = texelFetch(tColor, base, 0).a;
  float a10 = texelFetch(tColor, base + ivec2(1, 0), 0).a;
  float a01 = texelFetch(tColor, base + ivec2(0, 1), 0).a;
  float a11 = texelFetch(tColor, base + ivec2(1, 1), 0).a;
  ivec2 pick = base;
  float amin = a00;
  if (a10 < amin) { amin = a10; pick = base + ivec2(1, 0); }
  if (a01 < amin) { amin = a01; pick = base + ivec2(0, 1); }
  if (a11 < amin) { amin = a11; pick = base + ivec2(1, 1); }
  if (amin > -0.004) {
    outColor = vec4(0.0);
    outInfo = vec4(0.0);
    return;
  }
  float cnt = step(a00, -0.004) + step(a10, -0.004) + step(a01, -0.004) + step(a11, -0.004);
  float weight = clamp((reflectWeight(a00) + reflectWeight(a10) + reflectWeight(a01) + reflectWeight(a11)) / max(cnt, 1.0), 0.0, 1.0);

  vec2 uv = (vec2(pick) + 0.5) / uFullSize;
  vec3 P = viewPosition(uv, texelFetch(tDepth, pick, 0).r);
  float viewDist = length(P);
  vec3 V = P / viewDist;
  vec3 R = reflect(V, uUpView);
  // 노면 바로 위에서 출발(깊이 정밀도·경사로 자기 자신에 맞지 않게).
  vec3 P0 = P + uUpView * (0.03 + 0.004 * viewDist);
  float len = 400.0;
  if (R.z > 1e-4) len = min(len, (-uNear * 2.0 - P0.z) / R.z);
  vec4 info = vec4(1.0, 1.0, weight, 0.0);
  if (len <= 0.0 || R.z > -0.02) {
    outColor = vec4(0.0);
    outInfo = info;
    return;
  }
  vec4 h0 = uProj * vec4(P0, 1.0);
  vec4 h1 = uProj * vec4(P0 + R * len, 1.0);
  float k0 = 1.0 / h0.w;
  float k1 = 1.0 / h1.w;
  vec2 s0 = h0.xy * k0 * 0.5 + 0.5;
  vec2 dir = (h1.xy * k1 * 0.5 + 0.5) - s0;
  // 화면 밖으로 나가는 부분은 버린다(정보 없음 → 재질이 환경맵을 쓴다).
  float tMax = 1.0;
  if (dir.x > 1e-6) tMax = min(tMax, (1.0 - s0.x) / dir.x);
  else if (dir.x < -1e-6) tMax = min(tMax, -s0.x / dir.x);
  if (dir.y > 1e-6) tMax = min(tMax, (1.0 - s0.y) / dir.y);
  else if (dir.y < -1e-6) tMax = min(tMax, -s0.y / dir.y);

  float jitter = ign(gl_FragCoord.xy);
  float tPrev = 0.0;
  float wPrev = 1.0 / k0;
  float tLo = 0.0;
  float tHi = -1.0;
  for (int i = 0; i < REFLECT_STEPS; i++) {
    float t = marchT(float(i), float(REFLECT_STEPS), jitter) * tMax;
    float rayW = 1.0 / mix(k0, k1, t);
    float sw = sceneW(s0 + dir * t);
    if (rayW > sw && rayW - sw < hitThickness(sw, rayW - wPrev)) {
      // 수면 픽셀(알파 −1 아래)은 가리개로 치지 않는다: 스치는 반사 광선이 앞 물결 마루에 막혀 반사가 사라지지 않게.
      if (textureLod(tColor, s0 + dir * t, 0.0).a < -1.0) {
        tPrev = t;
        wPrev = rayW;
        continue;
      }
      tLo = tPrev;
      tHi = t;
      break;
    }
    tPrev = t;
    wPrev = rayW;
  }
  // 범퍼 밑으로 들어간 광선은 화면에 맞을 면이 없다: 못 맞은 것으로 두면 하늘이 비쳐 차가 떠 보인다 → 어두운 밑바닥으로.
  float under = carAhead(P0, R);
  if (tHi < 0.0) {
    if (under >= 0.0) info.g = contactFactor(under, viewDist);
    outColor = vec4(0.0, 0.0, 0.0, under >= 0.0 ? 1.0 : 0.0);
    outInfo = info;
    return;
  }
  for (int j = 0; j < REFINE_STEPS; j++) {
    float tm = 0.5 * (tLo + tHi);
    if (1.0 / mix(k0, k1, tm) > sceneW(s0 + dir * tm)) tHi = tm;
    else tLo = tm;
  }
  vec2 hs = s0 + dir * tHi;
  float conf = edgeFade(hs, 0.08) * (1.0 - smoothstep(0.85, 1.0, tHi)) * smoothstep(-0.02, -0.12, R.z);
  vec3 c = textureLod(tColor, hs, 0.0).rgb;
  if (amin < -1.0) {
    // 수면: 먼 가로등처럼 화면에서 한두 픽셀인 광원도 물결에 쪼개진 빛기둥이 되도록 맞은 곳 둘레(4×4)의 가장 밝은 빛을 쓴다.
    vec2 o = 1.5 / uFullSize;
    c = max(max(c, textureLod(tColor, hs + o, 0.0).rgb), max(textureLod(tColor, hs - o, 0.0).rgb, textureLod(tColor, hs + vec2(o.x, -o.y), 0.0).rgb));
    c = max(c, textureLod(tColor, hs + vec2(-o.x, o.y), 0.0).rgb);
  }
  // 광원(가로등·간판·테일램프)은 실제로 장면 값보다 훨씬 밝다: 반사에서 조금 더 살려 줄기가 또렷하게.
  // 빨간 테일램프처럼 한 채널만 밝은 빛도 광원으로 본다(밝기 대신 가장 센 채널).
  // 아주 밝은 점 하나가 번짐 전체를 덮지 않게 상한(반짝임 방지).
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  float boost = 1.0 + HIGHLIGHT_BOOST * smoothstep(1.0, 6.0, max(c.r, max(c.g, c.b)));
  c *= min(boost, 24.0 / max(l, 1e-4));
  vec3 H = viewPosition(hs, textureLod(tDepth, hs, 0.0).r);
  float reach = distance(P, H);
  // 차 너머에서 맞은 것도 차에 가려 보이지 않는다.
  if (under >= 0.0 && reach > under + CAR_REACH) {
    c = vec3(0.0);
    conf = 1.0;
    reach = under;
  }
  info.g = contactFactor(reach, viewDist);
  outColor = vec4(c * conf, conf);
  outInfo = info;
}
`;

const BLUR_TAPS = 12;

const BLUR = /* glsl */ `
${COMMON}
uniform sampler2D tTrace;
uniform sampler2D tInfo;
uniform vec2 uHalfSize;
uniform float uTanHalfFov;
uniform float uAspect;
uniform float uFill;
layout(location = 0) out vec4 outColor;

/**
 * 반사가 비어 있는 자리(차체 · 그늘 판에 덮인 노면). 차가 앞으로 가면 다음 프레임에 드러난 노면이 여기를 읽는데, 비워 두면 하늘이 비친다
 * → 가장 가까운 노면의 반사로 메운다(uFill). 끄면 빈칸 그대로.
 */
vec4 nearestRoad() {
  if (uFill > 0.5) {
    for (float l = 1.0; l < 6.5; l += 1.0) {
      float v = textureLod(tInfo, vUv, l).r;
      if (v > 0.02) return textureLod(tTrace, vUv, l) / v;
    }
  }
  return vec4(0.0);
}

void main() {
  vec4 info = textureLod(tInfo, vUv, 0.0);
  if (info.r < 0.01) {
    // 노면 바로 옆(차 가장자리 등)도 채워 둬야 재질이 겹선형으로 읽을 때 빈칸이 끼지 않는다.
    info = textureLod(tInfo, vUv, 1.5);
    if (info.r < 0.01) {
      outColor = nearestRoad();
      return;
    }
  }
  float rough = coverageRoughness(info.b / info.r);
  float contact = info.g / info.r;
  vec3 P = viewPosition(vUv, textureLod(tDepth, vUv, 0.0).r);
  float nDotV = clamp(dot(uUpView, normalize(-P)), 0.0, 1.0);
  vec3 k = streakKernel(rough, nDotV, contact, uTanHalfFov, uAspect);
  float span = k.x + k.y;
  // 가로 폭은 밉맵 단계로, 세로는 표본으로. 표본 간격이 아주 넓으면 단계를 조금 올려 틈을 메운다.
  float spacing = span * uHalfSize.y / float(${BLUR_TAPS});
  float lod = clamp(log2(max(1.0, max(k.z * uHalfSize.x, spacing * 0.35))), 0.0, 4.0);
  if (span * uHalfSize.y < 1.5) {
    vec4 c = textureLod(tTrace, vUv, lod);
    float v = textureLod(tInfo, vUv, lod).r;
    outColor = v > 1e-4 ? c / v : nearestRoad();
    return;
  }
  float jitter = ign(gl_FragCoord.xy) - 0.5;
  vec4 sum = vec4(0.0);
  float vsum = 0.0;
  for (int i = 0; i < ${BLUR_TAPS}; i++) {
    float f = (float(i) + 0.5 + jitter * 0.9) / float(${BLUR_TAPS});
    float o = mix(-k.y, k.x, f);
    float x = o / max(o > 0.0 ? k.x : k.y, 1e-5);
    // 가운데가 밝고 꼬리가 긴 모양(GGX 꼬리).
    float w = 1.0 / (1.0 + 9.0 * x * x);
    vec2 suv = vUv + vec2(0.0, o);
    sum += textureLod(tTrace, suv, lod) * w;
    vsum += textureLod(tInfo, suv, lod).r * w;
  }
  outColor = vsum > 1e-4 ? sum / vsum : nearestRoad();
}
`;

function fullscreen(fragmentShader: string, uniforms: Record<string, { value: unknown }>): ShaderMaterial {
  return new ShaderMaterial({
    glslVersion: GLSL3,
    vertexShader: VERTEX,
    fragmentShader,
    uniforms,
    depthTest: false,
    depthWrite: false,
    blending: NoBlending,
  });
}

const UP = new Vector3(0, 1, 0);
const CLEAR_KEEP = new Color();

/** 번진 반사 버퍼(반 해상도): 다음 프레임 노면 재질이 읽는다. */
function blurTarget(width: number, height: number): WebGLRenderTarget {
  const t = new WebGLRenderTarget(width, height, { type: HalfFloatType, format: RGBAFormat, depthBuffer: false, minFilter: LinearFilter, magFilter: LinearFilter });
  t.texture.name = 'RoadReflections.Blur';
  return t;
}

/** 젖은 길에 비치는 차: 자리(차 기준 x 옆 · y 위 · z 앞, 바닥 한가운데가 원점)와 크기(m). */
export interface ReflectedCar {
  readonly matrixWorld: Matrix4;
  readonly length: number;
  readonly width: number;
  readonly hidden?: boolean;
}

/** 이보다 먼 차(m)는 범퍼 밑이 몇 픽셀뿐이라 보지 않는다. */
const CAR_RANGE = 70;

/** 젖은 노면 반사 후처리 패스(설명은 파일 머리). */
export class RoadReflections extends Pass {
  private readonly view: PerspectiveCamera;
  private readonly traceTarget: WebGLRenderTarget;
  private blurTarget: WebGLRenderTarget;
  /**
   * 크기가 바뀌기 전 반사 버퍼: 다음 프레임 노면 재질이 아직 이것을 읽는다(새 버퍼는 이번 프레임 패스가 채우기 전까지 비어 있다).
   * 패스가 새 버퍼를 채우면 버린다. 이렇게 해야 해상도가 바뀌는 프레임에 반사가 한 프레임 꺼졌다 켜지지 않는다.
   */
  private retiredBlur: WebGLRenderTarget | null = null;
  private readonly traceMaterial: ShaderMaterial;
  private readonly blurMaterial: ShaderMaterial;
  private readonly shared: Record<string, { value: unknown }>;
  private readonly fullSize = new Vector2(1, 1);
  private readonly halfSize = new Vector2(1, 1);
  /** 차 밑과 바로 뒤의 노면에 하늘이 비치지 않게 할 차들(없으면 예전 그대로). 앞에서부터 MAX_REFLECTED_CARS대까지. */
  cars: readonly ReflectedCar[] = [];
  private wanted = true;
  private wasActive = false;
  private disposed = false;

  constructor(camera: PerspectiveCamera) {
    super('RoadReflections');
    this.view = camera;
    this.needsDepthTexture = true;
    // 장면 버퍼는 읽기만 한다(반사는 다음 프레임 재질이 읽는다).
    this.needsSwap = false;
    trackReflectionPass(1);
    // 날씨가 마르고 수면도 없으면 합성기가 이 패스를 건너뛴다. 꺼지는 순간 반사 버퍼를 비워, 다시 켜질 때 옛 반사가 비치지 않게 한다.
    Object.defineProperty(this, 'enabled', {
      get: () => {
        const active = this.wanted && !this.disposed && reflectionPassActive();
        if (!active && this.wasActive) this.clearReflections();
        this.wasActive = active;
        return active;
      },
      set: (v: boolean) => {
        this.wanted = v;
      },
    });

    this.traceTarget = new WebGLRenderTarget(1, 1, {
      count: 2,
      type: HalfFloatType,
      format: RGBAFormat,
      depthBuffer: false,
      minFilter: LinearMipmapLinearFilter,
      magFilter: LinearFilter,
      generateMipmaps: true,
    });
    this.traceTarget.textures.forEach((t, i) => (t.name = `RoadReflections.Trace${i}`));
    this.blurTarget = blurTarget(1, 1);

    this.shared = {
      tDepth: { value: null },
      uNear: { value: 0.1 },
      uFar: { value: 1000 },
      uNdcToView: { value: new Vector2(1, 1) },
      uUpView: { value: new Vector3(0, 1, 0) },
    };
    this.traceMaterial = fullscreen(TRACE, {
      ...this.shared,
      tColor: { value: null },
      uProj: { value: camera.projectionMatrix },
      uFullSize: { value: this.fullSize },
      uCarCount: { value: 0 },
      uCarFromView: { value: Array.from({ length: MAX_REFLECTED_CARS }, () => new Matrix4()) },
      uCarSize: { value: Array.from({ length: MAX_REFLECTED_CARS }, () => new Vector2()) },
    });
    this.blurMaterial = fullscreen(BLUR, {
      ...this.shared,
      tTrace: { value: this.traceTarget.textures[0] },
      tInfo: { value: this.traceTarget.textures[1] },
      uHalfSize: { value: this.halfSize },
      uTanHalfFov: { value: 0.577 },
      uAspect: { value: 1 },
      uFill: { value: 0 },
    });
    this.fullscreenMaterial = this.traceMaterial;
  }

  override setDepthTexture(depthTexture: Texture): void {
    this.shared['tDepth']!.value = depthTexture;
  }

  /**
   * 크기가 바뀌면 타깃을 새로 만든다(새 텍스처는 0으로 시작). 반사 버퍼는 다음 프레임 노면이 읽어야 하므로
   * 옛것을 남겨 두고(재질은 화면 좌표로 읽어 크기와 무관) 새 버퍼에 그린 뒤 버린다.
   */
  override setSize(width: number, height: number): void {
    this.fullSize.set(Math.max(1, width), Math.max(1, height));
    this.halfSize.set(Math.max(1, Math.ceil(width / 2)), Math.max(1, Math.ceil(height / 2)));
    this.traceTarget.setSize(this.halfSize.x, this.halfSize.y);
    const b = this.blurTarget;
    if (b.width === this.halfSize.x && b.height === this.halfSize.y) return;
    if (ROAD_SSR_UNIFORMS.tSsr.value === b.texture) {
      this.retiredBlur?.dispose();
      this.retiredBlur = b;
    } else {
      b.dispose();
    }
    this.blurTarget = blurTarget(this.halfSize.x, this.halfSize.y);
  }

  private clearReflections(): void {
    ROAD_SSR_UNIFORMS.tSsr.value = null;
    this.dropRetired();
    const r = this.renderer;
    if (!r) return;
    const prev = r.getRenderTarget();
    const color = r.getClearColor(CLEAR_KEEP);
    const alpha = r.getClearAlpha();
    r.setRenderTarget(this.blurTarget);
    r.setClearColor(0x000000, 0);
    r.clear(true, false, false);
    r.setClearColor(color, alpha);
    r.setRenderTarget(prev);
  }

  override render(renderer: WebGLRenderer, inputBuffer: WebGLRenderTarget): void {
    const cam = this.view;
    const e = cam.projectionMatrix.elements;
    const s = this.shared;
    s['uNear']!.value = cam.near;
    s['uFar']!.value = cam.far;
    (s['uNdcToView']!.value as Vector2).set(1 / e[0]!, 1 / e[5]!);
    (s['uUpView']!.value as Vector3).copy(UP).transformDirection(cam.matrixWorldInverse);
    const bu = this.blurMaterial.uniforms;
    bu['uTanHalfFov']!.value = 1 / e[5]!;
    bu['uAspect']!.value = e[5]! / e[0]!;
    this.traceMaterial.uniforms['tColor']!.value = inputBuffer.texture;
    this.placeCars();

    this.fullscreenMaterial = this.traceMaterial;
    renderer.setRenderTarget(this.traceTarget);
    renderer.render(this.scene, this.camera);
    this.fullscreenMaterial = this.blurMaterial;
    renderer.setRenderTarget(this.blurTarget);
    renderer.render(this.scene, this.camera);
    // 다음 프레임 재질이 이 반사를 지금 카메라 기준으로 되짚어 읽는다.
    ROAD_SSR_UNIFORMS.tSsr.value = ROAD_REFLECTIONS.strength > 0 ? this.blurTarget.texture : null;
    ROAD_SSR_UNIFORMS.uSsrViewProj.value.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    this.dropRetired();
  }

  /** 가까운 차들의 자리를 뷰 공간 기준으로 셰이더에 넘긴다. */
  private placeCars(): void {
    const u = this.traceMaterial.uniforms;
    const inv = u['uCarFromView']!.value as Matrix4[];
    const size = u['uCarSize']!.value as Vector2[];
    const eye = this.view.matrixWorld;
    let n = 0;
    for (const c of this.cars) {
      if (n === MAX_REFLECTED_CARS) break;
      if (c.hidden) continue;
      const m = c.matrixWorld;
      const [dx, dy, dz] = [m.elements[12]! - eye.elements[12]!, m.elements[13]! - eye.elements[13]!, m.elements[14]! - eye.elements[14]!];
      if (dx * dx + dy * dy + dz * dz > CAR_RANGE * CAR_RANGE) continue;
      inv[n]!.copy(m).invert().multiply(eye);
      size[n]!.set(c.width / 2, c.length / 2);
      n++;
    }
    u['uCarCount']!.value = n;
    this.blurMaterial.uniforms['uFill']!.value = n > 0 ? 1 : 0;
  }

  /** 크기 바꾸기 전 반사 버퍼(이번 프레임 노면이 마지막으로 읽었다)를 버린다. */
  private dropRetired(): void {
    this.retiredBlur?.dispose();
    this.retiredBlur = null;
  }

  /** 타깃·재질은 Pass.dispose가 지운다(필드를 훑음). */
  override dispose(): void {
    if (!this.disposed) {
      this.disposed = true;
      trackReflectionPass(-1);
      ROAD_SSR_UNIFORMS.tSsr.value = null;
    }
    super.dispose();
  }
}
