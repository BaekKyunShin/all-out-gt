import { describe, expect, it } from 'vitest';
import { CARS } from '../data/cars';
import { AudioEngine, EngineVoice } from './AudioEngine';
import { whooshShape } from './passBy';
import { RewardVoice, nearMissWhoosh } from './rewardVoice';
import { ScrapeVoice } from './scrapeVoice';

const SR = 44100;
const SPEC = CARS.find((c) => c.id === 'porsche-911-gt3-rs')!;

async function render(seconds: number, setup: (a: AudioEngine) => void): Promise<AudioBuffer> {
  const ctx = new OfflineAudioContext(2, Math.round(SR * seconds), SR);
  setup(new AudioEngine(ctx));
  return ctx.startRendering();
}

function rms(buf: AudioBuffer, t0: number, t1: number, ch?: number): number {
  const a = Math.floor(t0 * SR);
  const b = Math.min(buf.length, Math.floor(t1 * SR));
  const chans = ch === undefined ? [...Array(buf.numberOfChannels).keys()] : [ch];
  let sum = 0;
  for (const c of chans) {
    const d = buf.getChannelData(c);
    for (let i = a; i < b; i++) sum += d[i]! * d[i]!;
  }
  return Math.sqrt(sum / ((b - a) * chans.length));
}

function peak(buf: AudioBuffer): number {
  let p = 0;
  for (let c = 0; c < buf.numberOfChannels; c++) for (const v of buf.getChannelData(c)) p = Math.max(p, Math.abs(v));
  return p;
}

const db = (x: number, ref: number): number => 20 * Math.log10(Math.max(x, 1e-9) / ref);

async function engineLevel(): Promise<number> {
  return rms(await render(1.6, (a) => new EngineVoice(a, SPEC).update(8000, 1, false, false, 1 / 60)), 1, 1.5);
}

describe('보상 소리 크기(오프라인 렌더)', () => {
  it('니어미스 휙은 같은 거리·속도의 보통 차 휙보다 4dB 넘게 크고, 엔진 가까이 또렷하며, 스친 쪽 채널이 크다', async () => {
    const eng = await engineLevel();
    const nm = nearMissWhoosh(0.67, 10, 'left');
    const plain = whooshShape({ kind: 'car', pan: -0.85, distance: 0.5, speed: 10, overtaken: false });
    const a = await render(1.4, (au) => new RewardVoice(au).nearMiss(0.67, 10, 'left', 0.2));
    const b = await render(1.4, (au) => au.whoosh(plain, 0.2));
    const loud = rms(a, 0.2, 0.2 + nm.attack + nm.release);
    const base = rms(b, 0.2, 0.2 + plain.attack + plain.release);
    console.log(`니어미스 휙 ${db(loud, eng).toFixed(1)}dB(보통 차 휙보다 ${db(loud, base).toFixed(1)}dB 큼)`);
    expect(db(loud, base)).toBeGreaterThan(4);
    expect(db(loud, eng)).toBeGreaterThan(-10);
    expect(db(loud, eng)).toBeLessThan(3.5);
    expect(rms(a, 0.2, 0.6, 0)).toBeGreaterThan(rms(a, 0.2, 0.6, 1) * 1.5);
    expect(db(rms(a, 1.2, 1.4), eng)).toBeLessThan(-45);
  });

  it('체인을 잇는 똑은 짧고 작게, 확정 화음은 또렷하되 엔진보다 작게, 끊김 퉁은 짧게', async () => {
    const eng = await engineLevel();
    const tick = await render(0.6, (a) => new RewardVoice(a).link(3, 0.1));
    const bank = await render(1.6, (a) => new RewardVoice(a).bank(5, 0.1));
    const dud = await render(0.8, (a) => new RewardVoice(a).broken(0.1));
    console.log(`똑 ${db(rms(tick, 0.1, 0.22), eng).toFixed(1)}dB, 확정 화음 ${db(rms(bank, 0.1, 0.7), eng).toFixed(1)}dB, 끊김 ${db(rms(dud, 0.1, 0.4), eng).toFixed(1)}dB`);
    expect(db(rms(tick, 0.1, 0.22), eng)).toBeGreaterThan(-28);
    expect(db(rms(tick, 0.1, 0.22), eng)).toBeLessThan(-10);
    expect(db(rms(tick, 0.35, 0.6), eng)).toBeLessThan(-50);
    expect(db(rms(bank, 0.1, 0.7), eng)).toBeGreaterThan(-20);
    expect(db(rms(bank, 0.1, 0.7), eng)).toBeLessThan(-4);
    expect(db(rms(bank, 1.2, 1.6), eng)).toBeLessThan(-50);
    expect(db(rms(dud, 0.1, 0.4), eng)).toBeLessThan(-6);
    expect(db(rms(dud, 0.55, 0.8), eng)).toBeLessThan(-50);
  });

  it('신기록 소리는 확정 화음만큼 또렷하되 엔진보다 작고, 마지막 음이 더 길게 남았다가 1.3초 안에 사라진다', async () => {
    const eng = await engineLevel();
    const rec = await render(1.6, (a) => new RewardVoice(a).record(0.1));
    const bank = await render(1.6, (a) => new RewardVoice(a).bank(5, 0.1));
    console.log(`신기록 ${db(rms(rec, 0.1, 0.9), eng).toFixed(1)}dB`);
    expect(db(rms(rec, 0.1, 0.9), eng)).toBeGreaterThan(-20);
    expect(db(rms(rec, 0.1, 0.9), eng)).toBeLessThan(-4);
    expect(rms(rec, 0.7, 0.95)).toBeGreaterThan(rms(bank, 0.7, 0.95) * 1.5);
    expect(db(rms(rec, 1.3, 1.6), eng)).toBeLessThan(-50);
  });
});

describe('벽 긁힘·충돌 쇳소리(오프라인 렌더)', () => {
  it('빠르게 긁을수록 커지고(시속 70km에서 엔진보다 작지만 또렷), 천천히 닿기만 하면 조용하다', async () => {
    const eng = await engineLevel();
    // 떨림 난수를 고정해 실행마다 크기가 ±6dB 흔들리지 않게 한다(가운데 값 0.5).
    const fixed = (): number => 0.5;
    const at = async (slide: number): Promise<number> => rms(await render(1, (a) => new ScrapeVoice(a, fixed).update(slide, true)), 0.5, 0.9);
    const fast = await at(20);
    const slow = await at(8);
    const touch = await at(1);
    console.log(`긁힘 20m/s ${db(fast, eng).toFixed(1)}dB, 8m/s ${db(slow, eng).toFixed(1)}dB, 1m/s ${db(touch, eng).toFixed(1)}dB`);
    expect(db(fast, eng)).toBeGreaterThan(-18);
    expect(db(fast, eng)).toBeLessThan(-0.5);
    expect(db(fast, slow)).toBeGreaterThan(4);
    expect(db(touch, eng)).toBeLessThan(-45);
    // 닿지 않으면 조용하다
    expect(db(rms(await render(1, (a) => new ScrapeVoice(a, fixed).update(20, false)), 0.5, 0.9), eng)).toBeLessThan(-45);
  });

  it('세게 부딪히면 짧은 쇠울림 챙이 나고 1초 안에 사라진다', async () => {
    const eng = await engineLevel();
    const buf = await render(1.4, (a) => new ScrapeVoice(a).hit(1, 0.1));
    console.log(`챙 ${db(rms(buf, 0.1, 0.3), eng).toFixed(1)}dB`);
    expect(db(rms(buf, 0.1, 0.3), eng)).toBeGreaterThan(-20);
    expect(db(rms(buf, 0.1, 0.3), eng)).toBeLessThan(0);
    expect(db(rms(buf, 0.9, 1.4), eng)).toBeLessThan(-50);
  });

  it('엔진 + 긁힘 + 챙 + 충돌음 + 니어미스 + 확정 화음 + 신기록을 한꺼번에 내도 넘치지 않는다', async () => {
    const buf = await render(1.5, (a) => {
      new EngineVoice(a, SPEC).update(8800, 1, false, false, 1 / 60);
      new ScrapeVoice(a).update(30, true);
      const s = new ScrapeVoice(a);
      s.hit(1, 0.5);
      a.impact(1);
      const r = new RewardVoice(a);
      r.nearMiss(1, 20, 'right', 0.5);
      r.bank(5, 0.5);
      r.link(5, 0.5);
      r.record(0.5);
    });
    expect(peak(buf)).toBeLessThan(1);
  });
});
