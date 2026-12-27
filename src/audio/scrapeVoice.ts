import { clamp, smoothstep } from '../core/math';
import type { AudioEngine } from './AudioEngine';

/** 쇠가 울리는 고유음 비율(조화음이 아니라 금속처럼 들리게). */
const PARTIALS = [1, 1.47, 2.09];
/** 긁힘 크기 기준(0~1 세기에 곱함). */
const SCRAPE_LEVEL = 0.32;

/** 긁힘 세기(0~1): 벽에 닿은 채 미끄러지는 속도 1.5m/s부터 커져 25m/s(시속 90km)에서 가득. */
export function scrapeLevel(slide: number): number {
  return smoothstep(1.5, 25, Math.abs(slide));
}

/** 긁힘 기본 음높이(Hz): 빠를수록 높게(80m/s에서 멈춤). */
export function scrapePitch(slide: number): number {
  return 1300 + clamp(Math.abs(slide), 0, 80) * 22;
}

function makeup(sampleRate: number, freq: number, q: number): number {
  return clamp(Math.sqrt(sampleRate / 2 / Math.max(1, freq / q)), 1, 8);
}

/**
 * 벽 긁힘·충돌 쇳소리: 닿은 채 미끄러지는 동안 잡음이 쇠 고유음 세 개에서 울리며 거칠게 떨리는 '끼이익',
 * 세게 부딪히면 '쾅' 위에 금속이 울리는 '챙'(짧은 간격으로 겹쳐 울리지 않게).
 */
export class ScrapeVoice {
  private readonly audio: AudioEngine;
  private readonly level: GainNode;
  private readonly chatter: GainNode;
  private readonly bands: BiquadFilterNode[] = [];
  private readonly src: AudioBufferSourceNode;
  private lastHit = -Infinity;
  private lastHitStrength = 0;
  /** 떨림·음높이 흔들림용 난수(시험에서는 고정값을 넣어 크기를 재현 가능하게 잰다). */
  private readonly random: () => number;

  constructor(audio: AudioEngine, random: () => number = Math.random) {
    this.audio = audio;
    this.random = random;
    const ctx = audio.ctx;
    this.src = ctx.createBufferSource();
    this.src.buffer = audio.noise;
    this.src.loop = true;
    this.src.playbackRate.value = 1.1;
    this.level = ctx.createGain();
    this.level.gain.value = 0;
    this.chatter = ctx.createGain();
    this.chatter.gain.value = 1;
    const sum = ctx.createGain();
    for (const [k, ratio] of PARTIALS.entries()) {
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = scrapePitch(10) * ratio;
      bp.Q.value = 9 + k;
      const g = ctx.createGain();
      g.gain.value = (1 - k * 0.25) * makeup(ctx.sampleRate, bp.frequency.value, bp.Q.value) * 0.5;
      this.src.connect(bp).connect(g).connect(sum);
      this.bands.push(bp);
    }
    // 갈리는 거친 고음
    const grind = ctx.createBiquadFilter();
    grind.type = 'highpass';
    grind.frequency.value = 2600;
    const gg = ctx.createGain();
    gg.gain.value = 0.35;
    this.src.connect(grind).connect(gg).connect(sum);
    sum.connect(this.chatter).connect(this.level).connect(audio.sfxBus);
    this.src.start(ctx.currentTime, this.random());
  }

  /** 매 프레임: 벽에 닿아 미끄러지는 속도(m/s). 닿지 않았으면 touching = false. */
  update(slide: number, touching: boolean): void {
    const now = this.audio.ctx.currentTime;
    const v = touching ? scrapeLevel(slide) : 0;
    this.level.gain.setTargetAtTime(v * SCRAPE_LEVEL, now, v > this.level.gain.value ? 0.012 : 0.06);
    if (v <= 0) return;
    const f = scrapePitch(slide);
    this.bands.forEach((bp, k) => bp.frequency.setTargetAtTime(f * PARTIALS[k]! * (0.97 + this.random() * 0.06), now, 0.03));
    // 프레임마다 거칠게 떨리는 크기(쇠가 튀며 갈리는 느낌)
    this.chatter.gain.setTargetAtTime(0.5 + 0.5 * this.random(), now, 0.006);
  }

  /** 다음 update까지 조용히 있는다. */
  rest(): void {
    this.audio.hush(this.level.gain);
  }

  /** 세게 부딪힘(strength 0~1): 쇠가 울리는 '챙'. 0.09초 안의 약한 거듭 충돌은 무시. */
  hit(strength: number, when = 0): void {
    const s = clamp(strength, 0, 1);
    if (s < 0.08) return;
    const ctx = this.audio.ctx;
    const t = Math.max(ctx.currentTime, when);
    if (t - this.lastHit < 0.09 && s <= this.lastHitStrength) return;
    this.lastHit = t;
    this.lastHitStrength = s;
    const base = 480 + this.random() * 160;
    [1, 2.32, 4.25].forEach((ratio, k) => {
      const osc = ctx.createOscillator();
      osc.frequency.value = base * ratio * (0.98 + this.random() * 0.04);
      const g = ctx.createGain();
      const decay = 0.45 - k * 0.12;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.13 * s * (1 - k * 0.25), t + 0.003);
      g.gain.exponentialRampToValueAtTime(0.0001, t + decay);
      osc.connect(g).connect(this.audio.sfxBus);
      osc.start(t);
      osc.stop(t + decay + 0.02);
    });
  }

  dispose(): void {
    const now = this.audio.ctx.currentTime;
    this.level.gain.setTargetAtTime(0, now, 0.05);
    this.src.stop(now + 0.3);
  }
}
