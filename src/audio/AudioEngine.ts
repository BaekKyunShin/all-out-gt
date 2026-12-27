import { clamp, smoothstep } from '../core/math';
import type { CarSpec } from '../sim/vehicle/types';
import { ENGINE_LOOP_RATE, engineFloorRpm, synthEngineLoops, type EngineLoop } from './engineLoops';
import { airRush, roadRoar, windGain, type WhooshShape } from './passBy';
import { REFERENCE_VOLUME, volumeStages } from './volume';

/** 다듬어 둔 마스터 크기(소리 크기 설정이 보통일 때). */
const MASTER_LEVEL = 0.85;
/** 소리 크기를 바꿀 때 옛 값에서 새 값으로 이어 붙이는 시간(초): 뚝 끊기는 소리가 나지 않게. */
const VOLUME_RAMP = 0.03;
/** 휙 소리 전체 크기(엔진보다 작게, 그러나 확실히 들리게). */
const WHOOSH_LEVEL = 0.9;
/** 동시에 울리는 휙 소리 상한. */
const MAX_WHOOSHES = 8;
/** 공기 가르는 소리·노면 굴림 소리 섞는 크기. */
const AIR_LEVEL = 0.3;
const ROAR_LEVEL = 0.09;
/** 달릴 때의 엔진을 더 줄이는 배수(공회전은 그대로): 엔진이 혼자 커서 바람 · 타이어 · 신호음이 묻혔다. 컴프레서를 지나면 80%가 된다. */
const DRIVE_LEVEL = 0.75;

/** 0.8까지는 그대로, 그 위는 1을 넘지 않게 부드럽게 눕히는 곡선. */
function softClipCurve(n = 2049): Float32Array<ArrayBuffer> {
  const c = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1;
    const a = Math.abs(x);
    c[i] = Math.sign(x) * (a <= 0.8 ? a : 0.8 + 0.19 * Math.tanh((a - 0.8) / 0.19));
  }
  return c;
}

/** 다가왔다 멀어지는 종 모양 크기 곡선(0 → 1 → 0). 가장 큰 곳 = peakAt(0~1). */
function bellCurve(peakAt: number, scale: number, points = 48): Float32Array {
  const c = new Float32Array(points);
  for (let i = 0; i < points; i++) {
    const u = i / (points - 1);
    const s = u < peakAt ? Math.sin((Math.PI / 2) * (u / peakAt)) : Math.cos((Math.PI / 2) * ((u - peakAt) / (1 - peakAt)));
    c[i] = Math.max(0, s * s) * scale;
  }
  return c;
}

/** 대역 통과한 백색 잡음은 대역폭만큼 작아지므로, 대역폭에 맞춰 원래 크기로 되돌리는 배수. */
function bandMakeup(sampleRate: number, freq: number, q: number): number {
  return clamp(Math.sqrt(sampleRate / 2 / Math.max(1, freq / q)), 1, 8);
}

function noiseBuffer(ctx: BaseAudioContext, seconds: number): AudioBuffer {
  const buf = ctx.createBuffer(1, Math.round(ctx.sampleRate * seconds), ctx.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  return buf;
}

/**
 * Web Audio 전체 그래프: 마스터 → 컴프레서 → 클리퍼 → 소리 크기 → 출력. 첫 사용자 입력 뒤에 만든다.
 * 시험에서는 OfflineAudioContext를 넣어 소리를 파일처럼 뽑아 크기를 잰다.
 */
export class AudioEngine {
  readonly ctx: BaseAudioContext;
  readonly master: GainNode;
  /** 맨 끝의 소리 크기(설정 × OUTPUT_TRIM). 0 = 무음. */
  readonly output: GainNode;
  readonly engineBus: GainNode;
  readonly sfxBus: GainNode;
  /** 스치는 휙 소리 전용(전체 크기 조절). */
  readonly whooshBus: GainNode;
  readonly noise: AudioBuffer;
  private whooshes = 0;

  /** volume = 설정의 소리 크기(0~1). 처음부터 그 크기로 켠다(끔이면 한 샘플도 새지 않는다). */
  constructor(ctx: BaseAudioContext = new AudioContext({ latencyHint: 'interactive' }), volume = REFERENCE_VOLUME) {
    this.ctx = ctx;
    const stages = volumeStages(volume);
    const comp = this.ctx.createDynamicsCompressor();
    comp.threshold.value = -10;
    comp.knee.value = 8;
    comp.ratio.value = 4;
    comp.attack.value = 0.004;
    comp.release.value = 0.2;
    // 마지막 안전장치: 충돌·휙·니트로가 한꺼번에 겹쳐도 출력이 넘치지 않게 부드럽게 눌러 준다.
    // 0.8 아래는 그대로 통과(평소 소리는 바뀌지 않는다).
    const clip = this.ctx.createWaveShaper();
    clip.curve = softClipCurve();
    this.master = this.ctx.createGain();
    this.master.gain.value = MASTER_LEVEL * stages.drive;
    this.output = this.ctx.createGain();
    this.output.gain.value = stages.output;
    this.master.connect(comp).connect(clip).connect(this.output).connect(this.ctx.destination);
    this.engineBus = this.ctx.createGain();
    this.engineBus.gain.value = 0.7;
    this.engineBus.connect(this.master);
    this.sfxBus = this.ctx.createGain();
    this.sfxBus.gain.value = 0.8;
    this.sfxBus.connect(this.master);
    this.whooshBus = this.ctx.createGain();
    this.whooshBus.gain.value = WHOOSH_LEVEL;
    this.whooshBus.connect(this.sfxBus);
    this.noise = noiseBuffer(this.ctx, 2);
  }

  /**
   * 설정의 소리 크기(0~1)를 바로 적용한다. 0이면 무음.
   * 줄일 때는 맨 끝에서, 키울 때는 컴프레서 앞에서(volume.ts) — 옛 값에서 짧게 이어 붙인다.
   */
  setVolume(volume: number): void {
    const stages = volumeStages(volume);
    const now = this.ctx.currentTime;
    for (const [param, value] of [[this.master.gain, MASTER_LEVEL * stages.drive], [this.output.gain, stages.output]] as const) {
      param.cancelScheduledValues(now);
      param.setValueAtTime(param.value, now);
      param.linearRampToValueAtTime(value, now + VOLUME_RAMP);
    }
  }

  /** 일시정지 동안 소리를 멈춘다(시험용 오프라인 렌더 컨텍스트는 건드리지 않는다). 막 만들어 아직 켜지는 중이어도 켜지지 않게 한다. */
  suspend(): void {
    if ('startRendering' in this.ctx) return;
    void (this.ctx as AudioContext).suspend();
  }

  /** 이어지던 소리 하나를 재운다: 들리는 중이면 짧게 줄이고, 멈춰 둔 동안이면(일시정지에서 메뉴로) 바로 0 — 다시 켤 때 옛 소리가 새지 않는다. */
  hush(gain: AudioParam): void {
    const now = this.ctx.currentTime;
    if (this.running) gain.setTargetAtTime(0, now, 0.05);
    else gain.cancelScheduledValues(now).setValueAtTime(0, now);
  }

  /** 지금 소리가 나고 있는가. 멈춰 달라고 했어도 브라우저가 아직 처리하지 않았으면 참일 수 있다(사파리 · 파이어폭스). */
  get running(): boolean {
    return this.ctx.state === 'running';
  }

  /** 잇는다. 지금 상태는 보지 않는다: 멈추자마자 이을 때 「아직 나고 있다」고 보고 지나가면, 뒤늦게 멈춘 채로 남는다. */
  resume(): void {
    if ('startRendering' in this.ctx) return;
    void (this.ctx as AudioContext).resume();
  }

  /**
   * 스치는 휙: 대역 통과 잡음이 커졌다 줄며 음높이가 내려가고(도플러), 앞쪽에서 옆으로 흘러간다.
   * 모양(크기·높이·길이·좌우)은 passBy.ts의 whooshShape가 정한다.
   */
  whoosh(s: WhooshShape, when = 0): void {
    if (s.gain < 0.01 || this.whooshes >= MAX_WHOOSHES) return;
    const ctx = this.ctx;
    const now = Math.max(ctx.currentTime, when);
    const end = now + s.attack + s.release;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    src.playbackRate.value = 0.9 + Math.random() * 0.2;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = s.q;
    bp.frequency.setValueAtTime(s.freq, now);
    bp.frequency.exponentialRampToValueAtTime(s.freqEnd, end);
    const g = ctx.createGain();
    const peak = s.gain * bandMakeup(ctx.sampleRate, s.freq, s.q);
    g.gain.value = 0;
    g.gain.setValueCurveAtTime(bellCurve(s.attack / (s.attack + s.release), peak), now, s.attack + s.release);
    const pan = ctx.createStereoPanner();
    pan.pan.setValueAtTime(s.pan * 0.5, now);
    pan.pan.linearRampToValueAtTime(s.pan, now + s.attack);
    src.connect(bp).connect(g).connect(pan).connect(this.whooshBus);
    src.start(now, Math.random() * 1.5);
    src.stop(end + 0.02);
    this.whooshes++;
    src.onended = () => {
      this.whooshes--;
      pan.disconnect();
    };
  }

  /** 니트로를 켜는 순간: 공기를 빨아들이듯 위로 솟는 휙 + 밀어붙이는 낮은 쿵. */
  boost(when = 0): void {
    const ctx = this.ctx;
    const now = Math.max(ctx.currentTime, when);
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = 0.9;
    bp.frequency.setValueAtTime(260, now);
    bp.frequency.exponentialRampToValueAtTime(2600, now + 0.32);
    bp.frequency.exponentialRampToValueAtTime(1400, now + 0.6);
    const g = ctx.createGain();
    const peak = 0.13 * bandMakeup(ctx.sampleRate, 900, 0.9);
    g.gain.setValueAtTime(0.0001, now);
    g.gain.exponentialRampToValueAtTime(peak, now + 0.07);
    g.gain.exponentialRampToValueAtTime(peak * 0.5, now + 0.3);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.62);
    src.connect(bp).connect(g).connect(this.sfxBus);
    src.start(now, Math.random() * 1.2);
    src.stop(now + 0.66);
    const thump = ctx.createOscillator();
    thump.frequency.setValueAtTime(88, now);
    thump.frequency.exponentialRampToValueAtTime(42, now + 0.32);
    const tg = ctx.createGain();
    tg.gain.setValueAtTime(0.0001, now);
    tg.gain.exponentialRampToValueAtTime(0.32, now + 0.025);
    tg.gain.exponentialRampToValueAtTime(0.0001, now + 0.36);
    thump.connect(tg).connect(this.sfxBus);
    thump.start(now);
    thump.stop(now + 0.4);
  }

  /** 충돌음: 짧은 잡음 + 낮은 쿵. strength 0~1. */
  impact(strength: number): void {
    const s = clamp(strength, 0, 1);
    if (s < 0.03) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    src.playbackRate.value = 0.7 + Math.random() * 0.3;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 900 + s * 2600;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.9 * s, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.12 + s * 0.25);
    src.connect(lp).connect(g).connect(this.sfxBus);
    src.start(now, Math.random() * 1.5);
    src.stop(now + 0.5);
    const thump = ctx.createOscillator();
    thump.frequency.setValueAtTime(95, now);
    thump.frequency.exponentialRampToValueAtTime(42, now + 0.25);
    const tg = ctx.createGain();
    tg.gain.setValueAtTime(1.1 * s, now);
    tg.gain.exponentialRampToValueAtTime(0.001, now + 0.3);
    thump.connect(tg).connect(this.sfxBus);
    thump.start(now);
    thump.stop(now + 0.35);
  }
}

interface BandSources {
  rpm: number;
  on: AudioBufferSourceNode;
  off: AudioBufferSourceNode;
  onGain: GainNode;
  offGain: GainNode;
}

/** 엔진 소리: rpm 구간 루프들을 동시에 돌리며 가까운 두 구간을 크로스페이드한다. */
export class EngineVoice {
  /** 출력 바로 앞 문: 레브 리미터 바운스·변속 딥(exhaustVoice.ts)이 여닫는다. 평소 1. */
  readonly gate: GainNode;
  private readonly audio: AudioEngine;
  private readonly bands: BandSources[] = [];
  private readonly out: GainNode;
  private readonly idle: number;
  private readonly redline: number;
  private readonly turbo: boolean;
  private whistle?: OscillatorNode;
  private whistleGain?: GainNode;
  private load = 0;
  private boost = 0;
  private lastThrottle = 0;

  /**
   * loops = 이 차의 엔진 루프 한 벌. 미리 조각내어 만들어 둔 것(EngineLoopBank)을 주면 여기서는 버퍼에 옮기기만 한다.
   * 안 주면 지금 한꺼번에 합성한다(수십 ms).
   */
  constructor(audio: AudioEngine, spec: CarSpec, loops: readonly EngineLoop[] = synthEngineLoops(spec.engine)) {
    this.audio = audio;
    const ctx = audio.ctx;
    const e = spec.engine;
    this.idle = engineFloorRpm(e);
    this.redline = e.redlineRpm;
    this.turbo = e.turbo;
    this.out = ctx.createGain();
    this.out.gain.value = 0;
    this.gate = ctx.createGain();
    this.out.connect(this.gate).connect(audio.engineBus);
    const start = ctx.currentTime + 0.05;
    for (const loop of loops) {
      const rpm = loop.rpm;
      const make = (load: 'on' | 'off'): [AudioBufferSourceNode, GainNode] => {
        const data = loop[load];
        const buf = ctx.createBuffer(1, data.length, ENGINE_LOOP_RATE);
        buf.copyToChannel(data, 0);
        const src = ctx.createBufferSource();
        src.buffer = buf;
        src.loop = true;
        const g = ctx.createGain();
        g.gain.value = 0;
        src.connect(g).connect(this.out);
        src.start(start);
        return [src, g];
      };
      const [on, onGain] = make('on');
      const [off, offGain] = make('off');
      this.bands.push({ rpm, on, off, onGain, offGain });
    }
    if (this.turbo) {
      this.whistle = ctx.createOscillator();
      this.whistle.type = 'sine';
      this.whistleGain = ctx.createGain();
      this.whistleGain.gain.value = 0;
      this.whistle.connect(this.whistleGain).connect(this.out);
      this.whistle.start(start);
    }
    this.out.gain.setTargetAtTime(1, start, 0.15);
  }

  update(rpm: number, throttle: number, limiter: boolean, shifting: boolean, dt: number): void {
    const ctx = this.audio.ctx;
    const now = ctx.currentTime;
    const r = clamp(rpm, this.idle, this.redline * 1.05);
    const idleness = 1 - smoothstep(this.idle, this.idle * 1.7, r);
    const target = Math.max(throttle, idleness * 0.6);
    this.load += (target - this.load) * (1 - Math.exp(-dt * (target > this.load ? 14 : 7)));
    // 리미터: 살짝만 줄이고, 끊었다 붙이는 바운스는 exhaustVoice가 gate로 낸다.
    const drive = DRIVE_LEVEL + (1 - DRIVE_LEVEL) * idleness;
    const level = (0.55 + 0.45 * smoothstep(this.idle, this.redline, r)) * drive * (limiter ? 0.75 : 1) * (shifting ? 0.55 : 1);

    let i = 0;
    while (i < this.bands.length - 2 && r >= this.bands[i + 1]!.rpm) i++;
    const a = this.bands[i]!;
    const b = this.bands[i + 1] ?? a;
    const t = b === a ? 0 : clamp((r - a.rpm) / (b.rpm - a.rpm), 0, 1);
    for (const band of this.bands) {
      let w = 0;
      if (band === a) w = Math.cos((t * Math.PI) / 2);
      else if (band === b) w = Math.sin((t * Math.PI) / 2);
      const rate = r / band.rpm;
      band.on.playbackRate.setTargetAtTime(rate, now, 0.015);
      band.off.playbackRate.setTargetAtTime(rate, now, 0.015);
      band.onGain.gain.setTargetAtTime(w * this.load * level, now, 0.02);
      band.offGain.gain.setTargetAtTime(w * (1 - this.load) * level, now, 0.02);
    }

    if (this.whistle && this.whistleGain) {
      const want = throttle * smoothstep(this.redline * 0.25, this.redline * 0.8, r);
      this.boost += (want - this.boost) * (1 - Math.exp(-dt * (want > this.boost ? 2.5 : 6)));
      this.whistle.frequency.setTargetAtTime(1800 + this.boost * 3800, now, 0.05);
      this.whistleGain.gain.setTargetAtTime(this.boost * 0.035 * drive, now, 0.05);
      if (this.lastThrottle > 0.7 && throttle < 0.2 && this.boost > 0.4) this.blowOff(this.boost);
    }
    this.lastThrottle = throttle;
  }

  /** 다음 update까지 조용히 있는다. */
  rest(): void {
    for (const { onGain, offGain } of this.bands) for (const { gain } of [onGain, offGain]) this.audio.hush(gain);
    if (this.whistleGain) this.audio.hush(this.whistleGain.gain);
    // 다음 판의 첫 프레임을 '가속을 뗀 순간'으로 읽지 않게
    this.load = this.boost = this.lastThrottle = 0;
  }

  private blowOff(boost: number): void {
    const ctx = this.audio.ctx;
    const now = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.audio.noise;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = 1.5;
    bp.frequency.setValueAtTime(3200, now);
    bp.frequency.exponentialRampToValueAtTime(700, now + 0.4);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.18 * boost, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.45);
    src.connect(bp).connect(g).connect(this.out);
    src.start(now, Math.random());
    src.stop(now + 0.5);
  }

  dispose(): void {
    const now = this.audio.ctx.currentTime;
    this.out.gain.setTargetAtTime(0, now, 0.05);
    const stopAt = now + 0.3;
    for (const b of this.bands) {
      b.on.stop(stopAt);
      b.off.stop(stopAt);
    }
    this.whistle?.stop(stopAt);
    setTimeout(() => {
      this.out.disconnect();
      this.gate.disconnect();
    }, 400);
  }
}

/** 타이어 스퀼 + 노면 럼블(연석) + 노면 굴림 + 바람(낮은 대역 + 공기 가르는 높은 대역). */
export class RoadVoice {
  private readonly audio: AudioEngine;
  private readonly squealGain: GainNode;
  private readonly squealFilter: BiquadFilterNode;
  private readonly rumbleGain: GainNode;
  private readonly windGain: GainNode;
  /** 바람이 일렁이는 깊이(느린 LFO가 windGain을 흔든다). */
  private readonly gustDepth: GainNode;
  private readonly airGain: GainNode;
  private readonly airFilter: BiquadFilterNode;
  private readonly roarGain: GainNode;
  private readonly roarFilter: BiquadFilterNode;

  constructor(audio: AudioEngine) {
    this.audio = audio;
    const ctx = audio.ctx;
    const loop = (rate: number): AudioBufferSourceNode => {
      const s = ctx.createBufferSource();
      s.buffer = audio.noise;
      s.loop = true;
      s.playbackRate.value = rate;
      s.start(ctx.currentTime, Math.random());
      return s;
    };
    this.squealFilter = ctx.createBiquadFilter();
    this.squealFilter.type = 'bandpass';
    this.squealFilter.frequency.value = 1100;
    this.squealFilter.Q.value = 7;
    const squealTone = ctx.createBiquadFilter();
    squealTone.type = 'peaking';
    squealTone.frequency.value = 2200;
    squealTone.Q.value = 6;
    squealTone.gain.value = 10;
    this.squealGain = ctx.createGain();
    this.squealGain.gain.value = 0;
    loop(1).connect(this.squealFilter).connect(squealTone).connect(this.squealGain).connect(audio.sfxBus);

    const rumbleLp = ctx.createBiquadFilter();
    rumbleLp.type = 'lowpass';
    rumbleLp.frequency.value = 160;
    this.rumbleGain = ctx.createGain();
    this.rumbleGain.gain.value = 0;
    loop(0.6).connect(rumbleLp).connect(this.rumbleGain).connect(audio.sfxBus);

    const windLp = ctx.createBiquadFilter();
    windLp.type = 'lowpass';
    windLp.frequency.value = 700;
    this.windGain = ctx.createGain();
    this.windGain.gain.value = 0;
    loop(0.8).connect(windLp).connect(this.windGain).connect(audio.sfxBus);
    // 돌풍: 0.23Hz·0.37Hz 두 사인을 섞어 바람 크기를 천천히 일렁이게 한다.
    this.gustDepth = ctx.createGain();
    this.gustDepth.gain.value = 0;
    for (const f of [0.23, 0.37]) {
      const lfo = ctx.createOscillator();
      lfo.frequency.value = f;
      lfo.connect(this.gustDepth);
      lfo.start();
    }
    this.gustDepth.connect(this.windGain.gain);

    this.airFilter = ctx.createBiquadFilter();
    this.airFilter.type = 'bandpass';
    this.airFilter.Q.value = 0.8;
    this.airFilter.frequency.value = 1500;
    this.airGain = ctx.createGain();
    this.airGain.gain.value = 0;
    loop(1.1).connect(this.airFilter).connect(this.airGain).connect(audio.sfxBus);

    this.roarFilter = ctx.createBiquadFilter();
    this.roarFilter.type = 'lowpass';
    this.roarFilter.Q.value = 0.9;
    this.roarFilter.frequency.value = 300;
    this.roarGain = ctx.createGain();
    this.roarGain.gain.value = 0;
    loop(0.7).connect(this.roarFilter).connect(this.roarGain).connect(audio.sfxBus);
  }

  update(skid: number, rumble: number, speed: number): void {
    const ctx = this.audio.ctx;
    const now = ctx.currentTime;
    const sp = Math.abs(speed);
    const squeal = Math.pow(clamp(skid, 0, 1), 1.4) * smoothstep(2, 12, sp);
    this.squealGain.gain.setTargetAtTime(squeal * 0.5, now, 0.03);
    this.squealFilter.frequency.setTargetAtTime(900 + skid * 500 + sp * 2, now, 0.05);
    this.rumbleGain.gain.setTargetAtTime(clamp(rumble, 0, 1) * smoothstep(3, 30, sp) * 0.9, now, 0.05);
    const wind = windGain(sp);
    this.windGain.gain.setTargetAtTime(wind, now, 0.1);
    this.gustDepth.gain.setTargetAtTime(wind * 0.18, now, 0.2);
    const air = airRush(sp);
    this.airFilter.frequency.setTargetAtTime(air.freq, now, 0.1);
    this.airGain.gain.setTargetAtTime(air.gain * AIR_LEVEL * bandMakeup(ctx.sampleRate, air.freq, 0.8), now, 0.1);
    const roar = roadRoar(sp);
    this.roarFilter.frequency.setTargetAtTime(roar.freq, now, 0.1);
    this.roarGain.gain.setTargetAtTime(roar.gain * ROAR_LEVEL * bandMakeup(ctx.sampleRate, roar.freq, 0.7), now, 0.08);
  }

  /** 다음 update까지 조용히 있는다. */
  rest(): void {
    for (const { gain } of [this.squealGain, this.rumbleGain, this.windGain, this.gustDepth, this.airGain, this.roarGain]) this.audio.hush(gain);
  }
}
