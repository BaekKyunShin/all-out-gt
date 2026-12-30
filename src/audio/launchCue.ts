import type { AudioEngine } from './AudioEngine';

/** 엔진 버스 원래 크기(처음 부를 때 기억한다). */
const baseGain = new WeakMap<AudioEngine, number>();

/** GO 순간 엔진 굉음 강조의 세기(배수)와 길이(초). */
export const LAUNCH_CUE = { swell: 1.35, attack: 0.06, hold: 0.4, release: 0.45 } as const;

/**
 * 출발 신호가 꺼지는 순간 소리 접점: 엔진 버스를 잠깐 키웠다 되돌리고, 니트로의 낮은 쿵·휙을 겹친다.
 * AudioEngine은 고치지 않고 공개된 engineBus·boost()만 쓴다(소리 다듬기는 소리 담당이 이어서).
 */
export function launchCue(audio: AudioEngine): void {
  const ctx = audio.ctx;
  const now = ctx.currentTime;
  const g = audio.engineBus.gain;
  if (!baseGain.has(audio)) baseGain.set(audio, g.value);
  const base = baseGain.get(audio)!;
  g.cancelScheduledValues(now);
  g.setValueAtTime(base, now);
  g.linearRampToValueAtTime(base * LAUNCH_CUE.swell, now + LAUNCH_CUE.attack);
  g.setTargetAtTime(base, now + LAUNCH_CUE.attack + LAUNCH_CUE.hold, LAUNCH_CUE.release / 3);
  audio.boost(now);
}
