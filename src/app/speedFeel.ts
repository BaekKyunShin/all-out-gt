import { damp, smoothstep } from '../core/math';

/** 속도(m/s) 구간에서 0 → max로 부드럽게 오르는 세기. */
export interface Ramp {
  from: number;
  to: number;
  max: number;
}

/**
 * 속도감 효과의 세기 표(조절 손잡이를 한곳에 모음). 멀미가 나면 여기 값이나 comfort 배수를 낮춘다.
 * 속도 단위는 m/s(시속 70km ≈ 19.4).
 */
export interface SpeedFeelTuning {
  /** 방사형 블러 + 니트로 가산. */
  radial: Ramp & { nitro: number };
  /** 가장자리 색수차 + 니트로 가산. */
  aberration: Ramp & { nitro: number };
  /** 속도선 + 니트로 가산. */
  lines: Ramp & { nitro: number };
  /** 카메라 모션 블러 셔터(1이면 60fps 한 프레임 이동만큼). 시속 70km 아래는 0. */
  motionBlur: Ramp;
  /** 비네트를 조이는 정도(0~1). */
  vignette: Ramp;
  /** 화면 가장자리 채도 빼기(0~1). */
  desaturate: Ramp;
  /** 카메라 앞을 스치는 공기·먼지 줄무늬(0~1). */
  air: Ramp;
  /** 니트로를 켜는 순간 한 번 몰아치는 효과: 감쇠(1/s), 다시 터지기까지 최소 간격(초), 각 효과에 더하는 최대치. */
  burst: { decay: number; cooldown: number; radial: number; aberration: number; motionBlur: number; fov: number; shake: number };
}

export const SPEED_FEEL: SpeedFeelTuning = {
  radial: { from: 20, to: 75, max: 0.65, nitro: 0.35 },
  aberration: { from: 30, to: 80, max: 0.5, nitro: 0.45 },
  lines: { from: 38, to: 80, max: 0.6, nitro: 0.6 },
  motionBlur: { from: 70 / 3.6, to: 230 / 3.6, max: 0.85 },
  vignette: { from: 25, to: 80, max: 1 },
  desaturate: { from: 30, to: 85, max: 1 },
  air: { from: 100 / 3.6, to: 220 / 3.6, max: 1 },
  burst: { decay: 4.5, cooldown: 1.2, radial: 0.5, aberration: 0.7, motionBlur: 0.35, fov: 6, shake: 0.45 },
};

export interface SpeedFeelState {
  radial: number;
  aberration: number;
  lines: number;
  motionBlur: number;
  vignette: number;
  desaturate: number;
  air: number;
  /** 0~1: 니트로 켠 순간 1에서 빠르게 줄어드는 값. */
  burst: number;
  /** 폭발로 더하는 시야각(도). 튀지 않게 빠르게(약 0.08초) 따라 오른 뒤 줄어든다. */
  fov: number;
  /** 폭발로 더하는 카메라 흔들림. */
  shake: number;
  /** 이번 프레임에 니트로가 막 켜졌다(소리 한 번). */
  boostStarted: boolean;
}

/** 컴퓨터에서 「움직임 줄이기」를 켠 사람의 배수. 0으로 끄지 않는다: 윈도우는 애니메이션 효과만 꺼 둔 사람도 여기에 든다. */
export const STILL_COMFORT = 0.3;

/** 번짐·흔들림·번쩍임 배수(멀미가 나면 낮춘다): URL ?comfort=0~1이 먼저다. 없거나 잘못되면 1, still(「움직임 줄이기」)이면 STILL_COMFORT. */
export function comfortFromQuery(search: string, still = false): number {
  const raw = new URLSearchParams(search).get('comfort')?.trim();
  const v = raw ? Number(raw) : NaN;
  return Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : still ? STILL_COMFORT : 1;
}

function ramp(r: Ramp, speed: number): number {
  return smoothstep(r.from, r.to, speed) * r.max;
}

/** 속도·니트로 → 속도감 효과 세기(순수 계산). */
export class SpeedFeel {
  readonly state: SpeedFeelState = {
    radial: 0,
    aberration: 0,
    lines: 0,
    motionBlur: 0,
    vignette: 0,
    desaturate: 0,
    air: 0,
    burst: 0,
    fov: 0,
    shake: 0,
    boostStarted: false,
  };
  private readonly t: SpeedFeelTuning;
  /** 0~1: 번짐·흔들림 계열(모션 블러, 방사형 블러, 폭발 시야각·흔들림)만 함께 줄이는 배수. */
  comfort: number;
  private wasNitro = false;
  private burstLevel = 0;
  /** 마지막 폭발 뒤 지난 시간(초). */
  private sinceBurst = Infinity;
  private kick = 0;

  constructor(tuning: SpeedFeelTuning = SPEED_FEEL, comfort = 1) {
    this.t = tuning;
    this.comfort = Math.max(0, Math.min(1, comfort));
  }

  update(dt: number, speed: number, nitro: boolean): SpeedFeelState {
    const t = this.t;
    const s = this.state;
    const sp = Math.abs(speed);
    const n = nitro ? 1 : 0;
    this.sinceBurst += dt;
    // 짧게 여러 번 눌러도(AI·연타) 쿨다운 안에서는 한 번만 터진다.
    s.boostStarted = nitro && !this.wasNitro && this.sinceBurst >= t.burst.cooldown;
    this.wasNitro = nitro;
    if (s.boostStarted) this.sinceBurst = 0;
    this.burstLevel = s.boostStarted ? 1 : this.burstLevel * Math.exp(-t.burst.decay * dt);
    if (this.burstLevel < 1e-4) this.burstLevel = 0;
    const b = this.burstLevel;
    const c = this.comfort;
    s.burst = b;
    s.radial = (ramp(t.radial, sp) + n * t.radial.nitro + b * t.burst.radial) * c;
    s.aberration = ramp(t.aberration, sp) + n * t.aberration.nitro + b * t.burst.aberration;
    s.lines = ramp(t.lines, sp) + n * t.lines.nitro;
    s.motionBlur = (ramp(t.motionBlur, sp) + (sp > t.motionBlur.from ? b * t.burst.motionBlur : 0)) * c;
    s.vignette = ramp(t.vignette, sp);
    s.desaturate = ramp(t.desaturate, sp);
    s.air = ramp(t.air, sp);
    this.kick = damp(this.kick, b * t.burst.fov * c, 25, dt);
    s.fov = this.kick < 1e-4 ? 0 : this.kick;
    s.shake = b * t.burst.shake * c;
    return s;
  }
}
