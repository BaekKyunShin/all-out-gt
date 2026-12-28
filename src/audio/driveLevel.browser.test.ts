import { describe, expect, it } from 'vitest';
import { CARS } from '../data/cars';
import { AudioEngine, EngineVoice } from './AudioEngine';

const SR = 44100;

/** 그 rpm·페달로 1초쯤 돌린 엔진의 크기(dBFS, 소리 크기 「보통」). */
async function level(id: string, rpm: number, throttle: number): Promise<number> {
  const ctx = new OfflineAudioContext(2, SR * 2, SR);
  const voice = new EngineVoice(new AudioEngine(ctx), CARS.find((c) => c.id === id)!);
  for (let k = 0; k < 60; k++) voice.update(rpm, throttle, false, false, 1 / 60);
  const d = (await ctx.startRendering()).getChannelData(0);
  let sum = 0;
  for (let i = SR; i < d.length; i++) sum += d[i]! * d[i]!;
  return 10 * Math.log10(sum / (d.length - SR));
}

describe('달릴 때의 엔진 크기 — 다른 소리가 묻히지 않게 80%로(2026-12-27)', () => {
  /** 줄이기 전에 잰 크기(dBFS): 공회전 · 레드라인의 60% · 레드라인(가속 페달을 끝까지). */
  const BEFORE: Readonly<Record<string, readonly [number, number, number]>> = {
    'porsche-911-gt3-rs': [-36.78, -23.88, -23.93],
    'ford-mustang-gt500': [-31.51, -23.79, -21.52],
    'lamborghini-aventador-svj': [-34.76, -24.73, -25.09],
    'mazda-rx7': [-38.60, -26.59, -23.66],
    'porsche-taycan-turbo-gt': [-30.95, -28.10, -24.66],
  };

  it.each(Object.keys(BEFORE))('%s: 달릴 때만 줄고 공회전은 그대로다', async (id) => {
    const [idle, mid, top] = BEFORE[id]!;
    const e = CARS.find((c) => c.id === id)!.engine;
    const ratio = async (before: number, rpm: number, throttle: number): Promise<number> => 10 ** (((await level(id, rpm, throttle)) - before) / 20);
    expect(await ratio(idle, e.electric ? 600 : e.idleRpm, 0), '공회전').toBeCloseTo(1, 1);
    const driving = [await ratio(mid, 0.6 * e.redlineRpm, 1), await ratio(top, e.redlineRpm, 1)];
    console.log(id, driving.map((r) => r.toFixed(3)).join(' '));
    // 컴프레서가 큰 엔진을 덜 줄여 차 · 회전수마다 조금 다르다
    for (const r of driving) {
      expect(r).toBeGreaterThan(0.74);
      expect(r).toBeLessThan(0.87);
    }
  });
});
