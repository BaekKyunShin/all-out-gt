import { Effect, EffectAttribute } from 'postprocessing';
import { Uniform, Vector2, type PerspectiveCamera, type WebGLRenderer, type WebGLRenderTarget } from 'three';
import { MOTION_BLUR_GLSL, MotionBlur } from './motionBlur';

/**
 * 속도감 효과: 화면 중심으로 모이는 방사형 블러 + 가장자리 색수차 + 속도선 (+ 카메라 모션 블러).
 * 다른 화면 픽셀을 읽는 컨볼루션 효과라 효과 패스 맨 앞에 온다(한 패스에 컨볼루션은 하나뿐이라 모션 블러도 여기서 함께 모은다).
 * 모든 세기가 0이면 원본 그대로.
 */
const COMMON = /* glsl */ `
uniform float strength;
uniform float aberration;
uniform float lines;
uniform float lineLight;
uniform vec2 center;

float hash11(float p) {
  p = fract(p * 0.1031);
  p *= p + 33.33;
  p *= p + p;
  return fract(p);
}

/** 각도 칸마다 일부만 선을 두고, 바깥으로 흘러가게. */
vec3 speedLines(vec2 dir, float dist) {
  float a = atan(dir.y, dir.x) * 0.15915494 + 0.5;
  float cell = floor(a * 180.0);
  float h = hash11(cell);
  float across = 1.0 - abs(fract(a * 180.0) - 0.5) * 2.0;
  float flow = fract(dist * 1.6 - time * (1.4 + h * 1.8) + h * 9.0);
  float streak = step(0.82, h) * pow(across, 6.0) * smoothstep(0.55, 0.95, flow) * smoothstep(0.32, 0.75, dist);
  return vec3(0.85, 0.95, 1.0) * streak * lines * lineLight;
}
`;

/** 방사형 블러·색수차·속도선만(깊이 없음). */
const RADIAL_SHADER = /* glsl */ `
${COMMON}
void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
  if (strength + aberration + lines < 0.0005) {
    outputColor = inputColor;
    return;
  }
  vec2 dir = uv - center;
  float dist = length(dir * vec2(aspect, 1.0));
  float mask = smoothstep(0.16, 0.8, dist);
  float amount = strength * 0.075 * mask;
  float ca = aberration * 0.006 * mask;
  vec3 col = vec3(0.0);
  for (int i = 0; i < 8; i++) {
    float s = 1.0 - amount * (float(i) / 7.0);
    vec2 p = center + dir * s;
    col.r += texture2D(inputBuffer, p + dir * ca).r;
    col.g += texture2D(inputBuffer, p).g;
    col.b += texture2D(inputBuffer, p - dir * ca).b;
  }
  col *= 0.125;
  if (lines > 0.0005) col += speedLines(dir, dist);
  outputColor = vec4(col, inputColor.a);
}
`;

/**
 * 방사형 블러 + 카메라 모션 블러를 한 번에: 표본 구간 = 가운데 쪽 방사(amount) + 현재 위치 앞뒤 화면 속도(mv).
 * 모션이 없으면 방사형만 쓸 때와 같은 위치(i/7)에서 같은 수(8)를 모은다.
 */
const MOTION_SHADER = /* glsl */ `
${COMMON}
${MOTION_BLUR_GLSL}
void mainImage(const in vec4 inputColor, const in vec2 uv, const in float depth, out vec4 outputColor) {
  if (strength + aberration + lines + motion < 0.0005 || isSharp(inputColor.a)) {
    outputColor = inputColor;
    return;
  }
  bool world = true;
  vec2 mv = motion > 0.0 ? motionVector(uv, depth, world) : vec2(0.0);
  bool moving = mv.x != 0.0 || mv.y != 0.0;
  if (!moving && strength + aberration + lines < 0.0005) {
    outputColor = inputColor;
    return;
  }
  vec2 dir = uv - center;
  float dist = length(dir * vec2(aspect, 1.0));
  float mask = smoothstep(0.16, 0.8, dist);
  float amount = strength * 0.075 * mask;
  float ca = aberration * 0.006 * mask;
  float jitter = moving ? gradientNoise(gl_FragCoord.xy) : 0.0;
  bool guard = moving && world && nearPlayer(uv - mv * 0.5, uv + mv * 0.5);
  vec3 col = vec3(0.0);
  float weight = 0.0;
  for (int i = 0; i < 8; i++) {
    float t = moving ? (float(i) + jitter) / 8.0 : float(i) / 7.0;
    vec2 p = uv - dir * (amount * t) + mv * (t - 0.5);
    if (guard && onPlayer(p)) continue;
    vec4 mid = texture2D(inputBuffer, p);
    if (isSharp(mid.a)) continue;
    vec4 red = texture2D(inputBuffer, p + dir * ca);
    vec4 blue = texture2D(inputBuffer, p - dir * ca);
    col += vec3(isSharp(red.a) ? mid.r : red.r, mid.g, isSharp(blue.a) ? mid.b : blue.b);
    weight += 1.0;
  }
  col = weight > 0.0 ? col / weight : inputColor.rgb;
  if (lines > 0.0005) col += speedLines(dir, dist);
  outputColor = vec4(col, inputColor.a);
}
`;

export class SpeedEffect extends Effect {
  /** 카메라 모션 블러(카메라를 주고 만들었을 때만, 깊이 버퍼 필요). 세기 0이면 원래와 같다. */
  readonly motion?: MotionBlur;

  constructor(camera?: PerspectiveCamera) {
    const motion = camera ? new MotionBlur(camera) : undefined;
    super('SpeedEffect', motion ? MOTION_SHADER : RADIAL_SHADER, {
      attributes: motion ? EffectAttribute.CONVOLUTION | EffectAttribute.DEPTH : EffectAttribute.CONVOLUTION,
      uniforms: new Map<string, Uniform>([
        ['strength', new Uniform(0)],
        ['aberration', new Uniform(0)],
        ['lines', new Uniform(0)],
        ['lineLight', new Uniform(1.4)],
        ['center', new Uniform(new Vector2(0.5, 0.47))],
        ...(motion?.uniforms ?? []),
      ]),
    });
    this.motion = motion;
  }

  override update(_renderer: WebGLRenderer, _inputBuffer: WebGLRenderTarget, deltaTime = 0): void {
    this.motion?.update(deltaTime);
  }

  /** 0~1: 방사형 블러. */
  set strength(v: number) {
    this.uniforms.get('strength')!.value = v;
  }

  /** 0~1: 가장자리 색수차. */
  set aberration(v: number) {
    this.uniforms.get('aberration')!.value = v;
  }

  /** 0~1: 속도선. */
  set lines(v: number) {
    this.uniforms.get('lines')!.value = v;
  }

  /** 속도선의 밝기(장면의 빛 — Conditions.speedLines). 조건이 바뀔 때 정한다. */
  set lineLight(v: number) {
    this.uniforms.get('lineLight')!.value = v;
  }
}
