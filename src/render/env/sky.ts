import { BackSide, Color, Mesh, ShaderMaterial, SphereGeometry, Vector2, Vector3, type Texture } from 'three';

/** 하늘 사진 유니폼. 먼 산이 뒤의 하늘과 똑같은 색으로 사라지도록 하늘 돔과 같은 객체를 나눠 쓴다(게임의 하늘은 하나다). */
export const SKY_PHOTO_UNIFORMS = {
  skyMap: { value: null as Texture | null },
  skyMix: { value: 0 },
  skyScale: { value: 1 },
  skyTint: { value: new Color(1, 1, 1) },
  skyTintTop: { value: new Color(1, 1, 1) },
  skyFlatten: { value: 0 },
  skyGrey: { value: 0 },
  skyRot: { value: 0 },
  skyFog: { value: new Color() },
  skyFogBlend: { value: 0 },
};

export const SKY_PHOTO_PARS = /* glsl */ `
uniform sampler2D skyMap;
uniform float skyMix;
uniform float skyScale;
uniform vec3 skyTint;
uniform vec3 skyTintTop;
uniform float skyFlatten;
uniform float skyGrey;
uniform float skyRot;
uniform vec3 skyFog;
uniform float skyFogBlend;
`;

export const SKY_PHOTO_FN = /* glsl */ `
// 실사 하늘 사진(위쪽 반구 정방형). 이음매(u=0/1)에서 밉맵이 튀지 않게 미분을 감싸서 쓴다.
// 색조는 지평선(skyTint) → 천정(skyTintTop)으로 이어진다. 보통은 둘이 같고, 흐린 밤만 다르다(구름에 비친 도시 불빛):
// 불빛은 지평선에 붙어 있고 고도 30°면 87%가 천정 색이다. skyFlatten은 밝은 구름을 눌러 하늘을 고르게 하고, skyGrey는 같은 밝기의 잿빛으로 바꾼다(둘 다 0 = 그대로).
vec3 photoSky(vec3 dir) {
  float u = atan(dir.z, dir.x) * 0.15915494 + 0.5 + skyRot * 0.15915494;
  float v = asin(clamp(dir.y, 0.0, 1.0)) * 0.63661977;
  vec2 uv = vec2(u, max(v, 0.002));
  vec2 dx = dFdx(uv);
  vec2 dy = dFdy(uv);
  dx.x -= floor(dx.x + 0.5);
  dy.x -= floor(dy.x + 0.5);
  vec3 photo = textureGrad(skyMap, vec2(fract(uv.x), uv.y), dx, dy).rgb;
  photo += (dot(photo, vec3(0.2126, 0.7152, 0.0722)) - photo) * skyGrey;
  photo /= 1.0 + skyFlatten * dot(photo, vec3(0.2126, 0.7152, 0.0722));
  // mix() 대신 차이를 더한다: 두 색조가 같으면 정확히 skyTint(다른 시간대·날씨의 화면이 한 비트도 안 바뀐다).
  vec3 tint = skyTint + (skyTintTop - skyTint) * (1.0 - exp(-4.0 * clamp(dir.y, 0.0, 1.0)));
  return photo * skyScale * tint;
}
vec3 skyHaze(vec3 photo, float h) {
  return mix(photo, skyFog, skyFogBlend * (1.0 - smoothstep(0.0, 0.35, max(h, 0.0))));
}
`;

/**
 * 하늘 돔: 고도 그라데이션 + 태양(또는 달) 원반·후광 + 구름층 + 별.
 * 카메라를 따라다니고, 불투명 물체를 다 그린 뒤 먼 평면에 그려 가려진 픽셀은 계산하지 않는다.
 */
const vertexShader = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = position;
  vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  gl_Position = p.xyww;
}
`;

const fragmentShader = /* glsl */ `
uniform vec3 zenith;
uniform vec3 horizon;
uniform vec3 ground;
uniform vec3 sunDir;
uniform vec3 sunColor;
uniform float sunDisk;
uniform float sunGlow;
uniform float haze;
uniform float moon;
uniform float cloudCover;
uniform vec3 cloudLit;
uniform vec3 cloudShade;
uniform vec2 cloudOffset;
uniform float stars;
uniform float time;
uniform float flash;
${SKY_PHOTO_PARS}varying vec3 vDir;

${SKY_PHOTO_FN}
float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

float hash13(vec3 p3) {
  p3 = fract(p3 * 0.1031);
  p3 += dot(p3, p3.zyx + 31.32);
  return fract((p3.x + p3.y) * p3.z);
}

float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash12(i), hash12(i + vec2(1.0, 0.0)), u.x), mix(hash12(i + vec2(0.0, 1.0)), hash12(i + vec2(1.0, 1.0)), u.x), u.y);
}

float fbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 5; i++) {
    v += a * noise(p);
    p = p * 2.03 + vec2(17.1, 9.2);
    a *= 0.5;
  }
  return v;
}

void main() {
  vec3 dir = normalize(vDir);
  float h = dir.y;
  float up = clamp(h, 0.0, 1.0);
  vec3 col = mix(horizon, zenith, pow(up, 0.42));
  col = mix(col, ground, smoothstep(0.0, -0.12, h));

  float mu = max(dot(dir, sunDir), 0.0);
  float horizonBand = 1.0 - smoothstep(0.0, 0.35, abs(h));
  col += sunColor * (pow(mu, 6.0) * 0.18 + pow(mu, 48.0) * 0.5) * sunGlow;
  col += sunColor * pow(mu, 2.5) * horizonBand * haze;

  // 구름: 높이에 따라 늘어나는 평면 투영.
  float cloud = 0.0;
  if (h > -0.02) {
    vec2 cuv = dir.xz / (h + 0.12) * 0.55 + cloudOffset;
    float n = fbm(cuv);
    float lo = 1.0 - cloudCover;
    cloud = smoothstep(lo - 0.2, lo + 0.3, n) * smoothstep(-0.02, 0.1, h);
  }

  float disk = smoothstep(0.99965, 0.99985, dot(dir, sunDir));
  if (moon > 0.5) {
    float m = noise(dir.xz * 380.0) * 0.25 + 0.75;
    col += vec3(0.95, 0.97, 1.0) * disk * 6.0 * m * (1.0 - cloud * 0.85);
    col += vec3(0.5, 0.6, 0.9) * pow(mu, 200.0) * 0.4;
  } else {
    col += sunColor * disk * sunDisk * (1.0 - cloud * 0.9);
  }

  if (stars > 0.0 && h > 0.0) {
    vec3 q = dir * 260.0;
    vec3 id = floor(q);
    float r = hash13(id);
    vec3 f = fract(q) - 0.5;
    float tw = 0.6 + 0.4 * sin(time * (1.5 + r * 3.0) + r * 60.0);
    float s = step(0.9972, r) * smoothstep(0.22, 0.0, length(f)) * tw;
    col += vec3(0.9, 0.95, 1.0) * s * stars * 2.5 * smoothstep(0.0, 0.25, h) * (1.0 - cloud);
  }

  vec3 cloudCol = mix(cloudShade, cloudLit, 0.35 + 0.65 * pow(mu, 3.0));
  col = mix(col, cloudCol, cloud * 0.92);
  if (skyMix > 0.0) {
    vec3 photo = photoSky(dir);
    // 지평선 아래는 지평선 색을 어둡게 이어 붙이고, 지평선 근처는 안개색으로 살짝 녹인다.
    photo = mix(photo, skyFog * 0.55, smoothstep(0.0, -0.12, h));
    photo = skyHaze(photo, h);
    col = mix(col, photo, skyMix);
  }
  col += vec3(0.6, 0.65, 0.9) * flash * (0.4 + cloud);
  gl_FragColor = vec4(col, 1.0);
}
`;

export interface SkyParams {
  zenith: Color;
  horizon: Color;
  ground: Color;
  sunDir: Vector3;
  sunColor: Color;
  sunDisk: number;
  sunGlow: number;
  haze: number;
  moon: boolean;
  cloudCover: number;
  cloudLit: Color;
  cloudShade: Color;
  stars: number;
}

export class Sky {
  readonly mesh: Mesh<SphereGeometry, ShaderMaterial>;
  private readonly u: ShaderMaterial['uniforms'];

  constructor(radius = 4000) {
    const material = new ShaderMaterial({
      vertexShader,
      fragmentShader,
      side: BackSide,
      depthWrite: false,
      fog: false,
      uniforms: {
        zenith: { value: new Color() },
        horizon: { value: new Color() },
        ground: { value: new Color() },
        sunDir: { value: new Vector3(0, 1, 0) },
        sunColor: { value: new Color() },
        sunDisk: { value: 40 },
        sunGlow: { value: 1 },
        haze: { value: 0.3 },
        moon: { value: 0 },
        cloudCover: { value: 0.2 },
        cloudLit: { value: new Color(1, 1, 1) },
        cloudShade: { value: new Color(0.5, 0.5, 0.5) },
        cloudOffset: { value: new Vector2() },
        stars: { value: 0 },
        time: { value: 0 },
        flash: { value: 0 },
        ...SKY_PHOTO_UNIFORMS,
      },
    });
    this.mesh = new Mesh(new SphereGeometry(radius, 48, 24), material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 1000;
    this.mesh.name = 'sky';
    this.u = material.uniforms;
  }

  set(p: SkyParams): void {
    const u = this.u;
    (u['zenith']!.value as Color).copy(p.zenith);
    (u['horizon']!.value as Color).copy(p.horizon);
    (u['ground']!.value as Color).copy(p.ground);
    (u['sunDir']!.value as Vector3).copy(p.sunDir).normalize();
    (u['sunColor']!.value as Color).copy(p.sunColor);
    u['sunDisk']!.value = p.sunDisk;
    u['sunGlow']!.value = p.sunGlow;
    u['haze']!.value = p.haze;
    u['moon']!.value = p.moon ? 1 : 0;
    u['cloudCover']!.value = p.cloudCover;
    (u['cloudLit']!.value as Color).copy(p.cloudLit);
    (u['cloudShade']!.value as Color).copy(p.cloudShade);
    u['stars']!.value = p.stars;
  }

  /**
   * 실사 하늘 사진을 쓴다(null이면 계산 하늘). scale = 저장 배율 × 밝기, rotation = 방위 회전(rad).
   * tint = 지평선 쪽 색조, tintTop = 천정 쪽 색조(같으면 하늘 전체가 한 색조), flatten = 밝은 구름 누르기, grey = 잿빛으로 바꾸기(0 = 그대로).
   */
  setPhoto(map: Texture | null, scale: number, tint: Color, tintTop: Color, flatten: number, rotation: number, fog: Color, fogBlend: number, grey = 0): void {
    const u = this.u;
    u['skyMap']!.value = map;
    u['skyMix']!.value = map ? 1 : 0;
    u['skyScale']!.value = scale;
    (u['skyTint']!.value as Color).copy(tint);
    (u['skyTintTop']!.value as Color).copy(tintTop);
    u['skyFlatten']!.value = flatten;
    u['skyGrey']!.value = grey;
    u['skyRot']!.value = rotation;
    (u['skyFog']!.value as Color).copy(fog);
    u['skyFogBlend']!.value = fogBlend;
  }

  update(dt: number, cameraX: number, cameraY: number, cameraZ: number, flash: number): void {
    this.mesh.position.set(cameraX, cameraY, cameraZ);
    this.u['time']!.value += dt;
    (this.u['cloudOffset']!.value as Vector2).x += dt * 0.004;
    this.u['flash']!.value = flash;
  }

  /** 같은 하늘을 다른 장면(반사맵 굽기용)에 넣을 때 쓰는 복제본. */
  cloneForBake(radius: number): Mesh {
    const m = new Mesh(new SphereGeometry(radius, 32, 16), this.mesh.material);
    m.renderOrder = -1;
    return m;
  }
}
