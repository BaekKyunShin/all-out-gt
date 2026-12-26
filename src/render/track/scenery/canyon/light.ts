import { Color, DataTexture, FloatType, HalfFloatType, LinearFilter, NearestFilter, RedFormat, Vector4, type Texture } from 'three';
import type { Conditions } from '../../../../data/conditions';
import type { Heights } from '../land/heightCodec';
import type { ShadeTest } from '../land/hillShade';
import { ShadePool, shadesOf, type Ground, type Shades } from './shades';

/**
 * 협곡의 빛 가운데 다른 서킷에 없는 두 가지: 벽이 드리우는 그늘(「이 높이 아래는 그늘」 그림 한 장)과, 그늘로 되튀는 붉은 빛.
 * 해·하늘빛의 색과 세기, 안개, 노출은 다른 재질과 똑같이 게임 것을 쓴다(차와 한 빛으로 보이게).
 */
export interface CanyonLightUniforms {
  canyonShade: { value: Texture };
  /** 그늘 그림의 네모: x0 · z0 · 1/너비 · 1/높이. */
  canyonBox: { value: Vector4 };
  /** 코스 둘레 밖의 성긴 그늘. */
  canyonShadeFar: { value: Texture };
  canyonBoxFar: { value: Vector4 };
  /** 되튀는 빛: 벽과 흙의 색 × 해. */
  canyonBounce: { value: Color };
  /** 바닥이 받는 해의 몫(해가 낮으면 바닥은 거의 튀기지 못한다). */
  canyonFloor: { value: number };
}

/** 맞은편 벽과 바닥에서 튀는 색(절벽과 흙의 평균 × 그 면이 해를 비스듬히 받는 몫). 실제 사진의 그늘은 볕의 2할 밝기이고 하늘빛이 섞인 짙은 갈색이다. */
const ROCK = [0.1, 0.065, 0.05] as const;
/** 시간대마다 되튀는 몫: 낮은 해는 벽을 정면으로 비춰 더 많이 튀고, 달빛의 붉은 기는 눈에 잘 띄지 않는다. */
const SIDEWAYS: Record<Conditions['time'], number> = { day: 1, sunset: 1.4, night: 0.6 };
/** 구름에 가린 날의 몫. */
const DULL = 0.15;

const sunKey = (c: Conditions): string => `${c.sunAzimuthDeg}_${c.sunElevationDeg}`;

export class CanyonLight {
  readonly uniforms: CanyonLightUniforms;
  private readonly blank: DataTexture;
  private ground?: Ground;
  /** 지금 끼운 그늘. */
  private made?: { key: string; near: DataTexture; far: DataTexture; line: Float32Array };
  /** 미리 셈해 둔 그늘과, 마지막으로 맡겨 셈하는 중인 것. */
  private ahead?: { key: string; shades: Shades };
  private asked?: { key: string; job: Promise<void> };
  private pool?: ShadePool;

  constructor() {
    this.blank = new DataTexture(new Float32Array([-1e4]), 1, 1, RedFormat, FloatType);
    this.blank.minFilter = this.blank.magFilter = NearestFilter;
    this.blank.needsUpdate = true;
    this.uniforms = { canyonShade: { value: this.blank }, canyonBox: { value: new Vector4(0, 0, 1, 1) }, canyonShadeFar: { value: this.blank }, canyonBoxFar: { value: new Vector4(0, 0, 1, 1) }, canyonBounce: { value: new Color(0, 0, 0) }, canyonFloor: { value: 1 } };
  }

  setHeights(near: Heights, far: Heights): void {
    this.ground = { near, far };
    for (const [h, box] of [[near, this.uniforms.canyonBox], [far, this.uniforms.canyonBoxFar]] as const) box.value.set(h.x0 - h.step / 2, h.z0 - h.step / 2, 1 / (h.w * h.step), 1 / (h.h * h.step));
  }

  /** 이 조건의 그늘을 워커에서 미리 셈해 둔다(끼우지는 않는다). 못 하면 apply가 그 자리에서 셈한다. */
  prepare(c: Conditions): Promise<void> {
    const key = sunKey(c);
    if (c.weather !== 'clear' || !this.ground || this.made?.key === key || this.ahead?.key === key) return Promise.resolve();
    if (this.asked?.key === key) return this.asked.job;
    const fresh = !this.pool;
    this.pool ??= new ShadePool();
    const settle = (shades?: Shades): void => {
      if (this.asked?.job !== job) return; // 그사이 다른 시간대를 물었거나 내놓았다
      this.asked = undefined;
      if (shades) this.ahead = { key, shades };
    };
    // 빠르게 넘기면 마지막 것을 먼저 셈한다.
    const job: Promise<void> = this.pool.run({ ground: fresh ? this.ground : undefined, azimuth: c.sunAzimuthDeg, elevation: c.sunElevationDeg }, [], true).then(settle, () => settle());
    this.asked = { key, job };
    return job;
  }

  /** 미리 셈해 둔 것과 워커를 내놓는다(메뉴를 떠날 때). */
  release(): void {
    this.asked = this.ahead = undefined;
    this.pool?.close();
    this.pool = undefined;
  }

  /** 이 조건의 그늘과 되튀는 빛으로. 해가 없는 날(비·안개·눈)은 그늘 그림을 비운다. */
  apply(c: Conditions): void {
    const clear = c.weather === 'clear';
    const b = c.sunIntensity * (clear ? 1 : DULL) * SIDEWAYS[c.time];
    this.uniforms.canyonFloor.value = clear ? Math.min(1, Math.sin((c.sunElevationDeg * Math.PI) / 180) / 0.74) : 1;
    this.uniforms.canyonBounce.value.setRGB(b * ROCK[0] * c.sunColor[0], b * ROCK[1] * c.sunColor[1], b * ROCK[2] * c.sunColor[2]);
    if (!clear || !this.ground) {
      this.uniforms.canyonShade.value = this.uniforms.canyonShadeFar.value = this.blank;
      return;
    }
    const key = sunKey(c);
    if (this.made?.key !== key) {
      const { line, near, far } = this.ahead?.key === key ? this.ahead.shades : shadesOf(this.ground, c.sunAzimuthDeg, c.sunElevationDeg);
      this.ahead = undefined;
      this.made?.near.dispose();
      this.made?.far.dispose();
      this.made = { key, near: shadeTexture(this.ground.near, near), far: shadeTexture(this.ground.far, far), line };
    }
    this.uniforms.canyonShade.value = this.made.near;
    this.uniforms.canyonShadeFar.value = this.made.far;
  }

  /** 이 자리의 땅에 해가 닿는 정도(0~1). 흐린 날과 코스 둘레 밖은 1. */
  sunAt(x: number, z: number): number {
    const h = this.ground?.near;
    const line = this.uniforms.canyonShade.value === this.blank ? undefined : this.made?.line;
    if (!h || !line) return 1;
    const i = Math.round((x - h.x0) / h.step);
    const j = Math.round((z - h.z0) / h.step);
    if (i < 0 || j < 0 || i >= h.w || j >= h.h) return 1;
    const k = j * h.w + i;
    return Math.min(1, Math.max(0, (h.data[k]! - line[k]! + 1.2) / 1.8));
  }

  /** 네모(x0·z0·한 변 size)를 n칸으로 나눈 자리마다 땅에 해가 닿는가(0~255) — 노면·난간이 읽는 그림과 차 그늘이 쓴다. */
  groundLit(box: { x0: number; z0: number; size: number }, n: number): (cell: number) => number {
    const step = box.size / n;
    return (cell) => Math.round(255 * this.sunAt(box.x0 + ((cell % n) + 0.5) * step, box.z0 + (Math.floor(cell / n) + 0.5) * step));
  }

  dispose(): void {
    this.release();
    this.blank.dispose();
    this.made?.near.dispose();
    this.made?.far.dispose();
  }
}

function shadeTexture(h: Heights, half: Uint16Array): DataTexture {
  const t = new DataTexture(half, h.w, h.h, RedFormat, HalfFloatType);
  t.minFilter = t.magFilter = LinearFilter;
  t.needsUpdate = true;
  return t;
}

export const CANYON_LIGHT_PARS = /* glsl */ `
uniform sampler2D canyonShade;
uniform vec4 canyonBox;
uniform sampler2D canyonShadeFar;
uniform vec4 canyonBoxFar;
uniform vec3 canyonBounce;
uniform float canyonFloor;
/** 젖은 바위와 흙: 어두워지며 색이 깊어진다(잿빛이 되지 않게). */
vec3 canyonWet(vec3 c, float much) {
  vec3 deep = pow(max(c, vec3(1e-4)), vec3(1.0, 1.22, 1.3)) * vec3(0.72, 0.9, 0.95);
  return mix(c, deep, much * uWetness);
}
/** 눈이 쌓인 정도: 40°보다 누운 면은 희고 55°보다 선 면은 맨 바위다. 벽과 흙이 같은 비탈에서 끊겨야 두 메시가 만나는 줄이 톱니로 드러나지 않는다. */
float canyonSnow(float up) {
  return uSnow * smoothstep(0.56, 0.78, up);
}
/** 해가 닿는 정도: 이 자리의 그늘 높이보다 위면 1. 그늘 그림에는 밉맵이 없어 분기 안에서 읽어도 된다. */
float canyonSun(vec3 at) {
  vec2 uv = (at.xz - canyonBox.xy) * canyonBox.zw;
  if (min(uv.x, uv.y) > 0.0 && max(uv.x, uv.y) < 1.0) return smoothstep(-0.9, 0.9, at.y - texture2D(canyonShade, uv).r + 0.35);
  uv = (at.xz - canyonBoxFar.xy) * canyonBoxFar.zw;
  if (min(uv.x, uv.y) < 0.0 || max(uv.x, uv.y) > 1.0) return 1.0;
  return smoothstep(-5.0, 5.0, at.y - texture2D(canyonShadeFar, uv).r + 3.0);
}
`;

/**
 * 차에 산그늘을 드리우는 막(land/hillShade)이 묻는 것. 땅이 아니라 막이 놓인 그 높이에서 벽 · 흙과 같은 셈으로 묻는다:
 * 그늘을 드리우는 둔덕이 막보다 가까우면 막은 이미 볕에 나와 있다 → 찍지 않으므로 둔덕 너머의 볕 드는 면을 가리지 않는다.
 */
export const canyonShadeTest = (uniforms: CanyonLightUniforms): ShadeTest => ({ key: 'canyon', uniforms: { ...uniforms }, pars: CANYON_LIGHT_PARS, lit: 'canyonSun(vShadeTop) > 0.5' });

/**
 * 하늘이 보이는 몫(0~1)만큼만 하늘빛을 받고, 나머지는 바닥과 마주 선 벽에서 튄 붉은 빛이 메운다. up = 면 방향의 위쪽 성분.
 * 선 면이 보는 바닥의 몫은 (1 − up) ÷ 2 — 해가 낮으면 그 바닥은 거의 그늘이다.
 */
export const canyonIndirect = (sky: string, up: string): string => /* glsl */ `
{
  float open = clamp(${sky} * 1.02, 0.0, 1.0);
  float ground = min(1.0 - open, 0.5 - 0.5 * ${up});
  // 게임의 하늘빛은 아래쪽 절반이 어두운 땅이라 선 면이 덜 받는다 → 누운 땅은 그대로 두고 선 면만 더 준다.
  // 눈이 덮이면 흰 바닥이 되비춰 하늘이 안 보이는 구석과 덤불 밑도 어둡지 않다.
  reflectedLight.indirectDiffuse *= mix(mix(0.35, 0.7, uSnow), mix(1.25, 1.0, smoothstep(0.5, 0.9, ${up})), open);
  reflectedLight.indirectSpecular *= open;
  reflectedLight.indirectDiffuse += diffuseColor.rgb * canyonBounce * (ground * canyonFloor + (1.0 - open - ground) * mix(0.55, 1.0, canyonFloor));
}
`;
