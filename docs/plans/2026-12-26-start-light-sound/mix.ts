import { AudioEngine, EngineVoice, RoadVoice } from '../../../src/audio/AudioEngine';
import { launchCue } from '../../../src/audio/launchCue';
import { loadStartClips, StartVoice, type StartClip } from '../../../src/audio/startVoice';
import { CARS } from '../../../src/data/cars';
import { TRACKS } from '../../../src/data/tracks';
import { SoloRun } from '../../../src/sim/race/soloRun';
import { buildTrack } from '../../../src/sim/track/track';
import { calibrate } from '../../../src/sim/vehicle/calibrate';
import { emptyInput, FULL_ASSISTS } from '../../../src/sim/vehicle/types';
import { Vehicle } from '../../../src/sim/vehicle/vehicle';

export interface MixOptions {
  car: string;
  /** 없으면 신호음 없이(지금 공개된 게임). */
  tones?: Record<StartClip, string>;
  /** 등 하나의 간격(초): 레이스 0.8, 다시 시작 0.4. */
  step: number;
  hold: number;
  /** 출발 뒤 이어지는 시간(초). */
  after: number;
  /** 엔진 없이 신호음만 / 신호음 없이 엔진만. */
  only?: 'tones' | 'engine';
  volume?: number;
}

const SR = 44100;
const FRAME = 1 / 60;

/** 게임과 같은 소리 그래프로 출발 장면 하나를 파일처럼 뽑는다: 공회전 → 신호등 → 출발(실제 차 물리로 가속). */
export async function renderStart(o: MixOptions): Promise<Float32Array[]> {
  const lead = 0.6;
  const goAt = lead + o.step * 5 + o.hold;
  const ctx = new OfflineAudioContext(2, Math.round(SR * (goAt + o.after)), SR);
  const audio = new AudioEngine(ctx, o.volume);
  const spec = CARS.find((c) => c.id === o.car)!;
  const def = TRACKS[0]!;
  const track = buildTrack(def.layout);
  const v = new Vehicle(calibrate(spec));
  v.placeAt(track, track.length + def.startS - 6, 0);
  v.nitro = 1;
  const run = new SoloRun(v, { track, startS: def.startS, gripScale: 1, assists: FULL_ASSISTS });
  const engine = o.only === 'tones' ? undefined : new EngineVoice(audio, spec);
  const road = o.only === 'tones' ? undefined : new RoadVoice(audio);
  const voice = o.tones && o.only !== 'engine' ? new StartVoice(audio, await loadStartClips(ctx, o.tones)) : undefined;
  const input = emptyInput();
  let lit = 0;
  let gone = false;
  const frame = (t: number): void => {
    const n = Math.min(5, Math.floor((t - lead) / o.step + 1e-6));
    if (!gone && n > lit) voice?.light((lit = n));
    if (!gone && t >= goAt) {
      gone = true;
      if (o.only !== 'tones') launchCue(audio);
      voice?.go();
      input.throttle = 1;
    }
    if (gone) for (let i = 0; i < 2; i++) run.tick(input);
    engine?.update(v.rpm, v.throttle, v.limiter, v.gearbox.shifting, FRAME);
    road?.update(Math.max(...v.wheels.map((w) => w.skid)), 0, v.speed);
  };
  frame(0);
  for (let t = FRAME; t < goAt + o.after - FRAME; t += FRAME)
    void ctx.suspend(t).then(() => {
      frame(t);
      void ctx.resume();
    });
  const buf = await ctx.startRendering();
  return [buf.getChannelData(0), buf.getChannelData(1)];
}
