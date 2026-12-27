import { clamp, smoothstep } from '../core/math';
import type { AudioEngine } from './AudioEngine';

const DEG = Math.PI / 180;
/** 확정 차임 음(C6 E6 G6 C7): 점수가 클수록 위 음을 더한다. */
const CHIME = [1046.5, 1318.5, 1568, 2093];

/** 드리프트 비명 세기(0~1): 미끄럼각 8°부터 커져 35°에서 가득, 거의 멈췄으면 0. */
export function driftSquealLevel(slipAngle: number, speed: number): number {
  return smoothstep(8 * DEG, 35 * DEG, Math.abs(slipAngle)) * smoothstep(3, 12, Math.abs(speed));
}

/** 비명 중심 주파수(Hz): 각이 클수록 높아지고 45°에서 멈춘다. */
export function driftSquealPitch(slipAngle: number): number {
  return 1250 + clamp(Math.abs(slipAngle) / (45 * DEG), 0, 1) * 900;
}

/** 드리프트가 확정될 때 울리는 오름 화음(Hz). */
export function chimeNotes(points: number): number[] {
  return CHIME.slice(0, points >= 2000 ? 4 : points >= 300 ? 3 : 2);
}

/**
 * 드리프트 소리: 미끄럼각이 클수록 커지고 높아지는 타이어 비명(노면 스퀼 위에 얹는 층) + 점수 확정 차임.
 * 첫 사용자 입력 뒤 AudioEngine이 생긴 다음에 만든다.
 */
export class DriftVoice {
  private readonly audio: AudioEngine;
  private readonly gain: GainNode;
  private readonly band: BiquadFilterNode;
  private readonly src: AudioBufferSourceNode;
  private readonly wobble: OscillatorNode;

  constructor(audio: AudioEngine) {
    this.audio = audio;
    const ctx = audio.ctx;
    this.src = ctx.createBufferSource();
    this.src.buffer = audio.noise;
    this.src.loop = true;
    this.src.playbackRate.value = 1.3;
    this.band = ctx.createBiquadFilter();
    this.band.type = 'bandpass';
    this.band.frequency.value = 1300;
    this.band.Q.value = 11;
    // 고무가 떨리는 듯한 7Hz 흔들림
    this.wobble = ctx.createOscillator();
    this.wobble.frequency.value = 7;
    const depth = ctx.createGain();
    depth.gain.value = 70;
    this.wobble.connect(depth).connect(this.band.frequency);
    this.gain = ctx.createGain();
    this.gain.gain.value = 0;
    this.src.connect(this.band).connect(this.gain).connect(audio.sfxBus);
    const now = ctx.currentTime;
    this.src.start(now, Math.random());
    this.wobble.start(now);
  }

  update(slipAngle: number, speed: number, onGround: boolean): void {
    const now = this.audio.ctx.currentTime;
    const level = onGround ? driftSquealLevel(slipAngle, speed) : 0;
    this.gain.gain.setTargetAtTime(level * level * 0.3, now, 0.05);
    this.band.frequency.setTargetAtTime(driftSquealPitch(slipAngle), now, 0.08);
  }

  /** 다음 update까지 조용히 있는다. */
  rest(): void {
    this.audio.hush(this.gain.gain);
  }

  /** 확정 차임: 짧게 울리는 오름 화음. */
  chime(points: number): void {
    const ctx = this.audio.ctx;
    const now = ctx.currentTime;
    chimeNotes(points).forEach((hz, i) => {
      const at = now + i * 0.07;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, at);
      g.gain.exponentialRampToValueAtTime(0.16, at + 0.008);
      g.gain.exponentialRampToValueAtTime(0.0001, at + 0.55);
      g.connect(this.audio.sfxBus);
      for (const [type, mul, level] of [['triangle', 1, 1], ['sine', 2, 0.35]] as const) {
        const osc = ctx.createOscillator();
        osc.type = type;
        osc.frequency.value = hz * mul;
        const v = ctx.createGain();
        v.gain.value = level;
        osc.connect(v).connect(g);
        osc.start(at);
        osc.stop(at + 0.6);
      }
    });
  }

  dispose(): void {
    const now = this.audio.ctx.currentTime;
    this.gain.gain.setTargetAtTime(0, now, 0.05);
    this.src.stop(now + 0.3);
    this.wobble.stop(now + 0.3);
  }
}
