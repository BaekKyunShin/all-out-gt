import { describe, expect, it, vi } from 'vitest';
import { CARS } from '../data/cars';
import { AudioEngine, EngineVoice } from './AudioEngine';
import { launchCue } from './launchCue';
import { loadStartClips, START_CLIPS, StartVoice } from './startVoice';

const SR = 44100;
const car = (id: string) => CARS.find((c) => c.id === id)!;

async function render(seconds: number, setup: (a: AudioEngine) => void, volume?: number): Promise<AudioBuffer> {
  const ctx = new OfflineAudioContext(2, Math.round(SR * seconds), SR);
  setup(new AudioEngine(ctx, volume));
  return ctx.startRendering();
}

function rms(buf: AudioBuffer, t0: number, t1: number): number {
  const a = Math.floor(t0 * SR);
  const b = Math.min(buf.length, Math.floor(t1 * SR));
  let sum = 0;
  for (let c = 0; c < buf.numberOfChannels; c++) {
    const d = buf.getChannelData(c);
    for (let i = a; i < b; i++) sum += d[i]! * d[i]!;
  }
  return Math.sqrt(sum / ((b - a) * buf.numberOfChannels));
}

function peak(buf: AudioBuffer): number {
  let p = 0;
  for (let c = 0; c < buf.numberOfChannels; c++) for (const v of buf.getChannelData(c)) p = Math.max(p, Math.abs(v));
  return p;
}

const db = (x: number, ref: number): number => 20 * Math.log10(Math.max(x, 1e-9) / ref);

/** 그 rpm·페달로 1초쯤 돌린 엔진(페달은 프레임마다 조금씩 따라온다). */
function engine(a: AudioEngine, id: string, rpm: number, throttle: number): void {
  const voice = new EngineVoice(a, car(id));
  for (let k = 0; k < 60; k++) voice.update(rpm, throttle, false, false, 1 / 60);
}
const idle = (a: AudioEngine, id: string): void => engine(a, id, car(id).engine.idleRpm, 0);
const launch = (a: AudioEngine, id: string): void => engine(a, id, car(id).engine.redlineRpm * 0.8, 1);

/** 소리가 시작하는 때(초): 가장 큰 값의 3%를 처음 넘는 곳. */
function onset(buf: AudioBuffer): number {
  const d = buf.getChannelData(0);
  return d.findIndex((v) => Math.abs(v) > peak(buf) * 0.03) / buf.sampleRate;
}

const clips = await loadStartClips(new OfflineAudioContext(2, 1, SR));
/** 그 소리만 0초에 낸다. */
const tone = (play: (s: StartVoice) => void, seconds = 1, volume?: number) => render(seconds, (a) => play(new StartVoice(a, clips)), volume);
/** 렌더하다가 그 때에 끼어든다(초). */
const at = (a: AudioEngine, t: number, act: () => void): void =>
  void (a.ctx as OfflineAudioContext).suspend(t).then(() => {
    act();
    void (a.ctx as OfflineAudioContext).resume();
  });

describe('출발 신호음 음원', () => {
  it('앞에 빈 자리가 없다: 등이 켜지는 순간과 어긋나지 않는다', () => {
    for (const kind of ['light', 'go'] as const) expect(onset(clips[kind]!), kind).toBeLessThan(0.01);
  });

  it('끝이 뚝 끊기지 않는다', () => {
    for (const kind of ['light', 'go'] as const) {
      const d = clips[kind]!.getChannelData(0);
      expect(Math.max(...d.slice(-44).map(Math.abs)), kind).toBeLessThan(peak(clips[kind]!) * 0.01);
    }
  });

  it('받지 못하면 경고 한 번을 남기고 소리 없이 간다', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const none = await loadStartClips(new OfflineAudioContext(2, 1, SR), { ...START_CLIPS, go: '/assets/audio/없는-소리.flac' });
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
    expect(Object.keys(none)).toEqual(['light']);
    expect(peak(await render(0.5, (a) => new StartVoice(a, none).go()))).toBe(0);
  });
});

/** 키우기 전에 잰 크기(dBFS, 「보통」): 등 다섯 · 출발. 사용자가 여섯 모두 25% 키우기로 했다(2026-12-28). */
const BEFORE = [-27.02, -26.86, -26.71, -26.57, -26.44, -28.38];

describe('출발 신호음 크기(오프라인 렌더)', () => {
  it('첫 등부터 공회전 엔진 위로 또렷하고, 출발음과 크기가 비슷하다(소리를 낮춰 들어도 다섯 번을 다 센다)', async () => {
    const quiet = rms(await render(1.6, (a) => idle(a, 'porsche-911-gt3-rs')), 1, 1.5);
    const first = rms(await tone((s) => s.light(1)), 0, 0.2);
    const go = rms(await tone((s) => s.go()), 0, 0.2);
    console.log(`첫 등: 공회전의 ${db(first, quiet).toFixed(1)}dB, 출발음의 ${db(first, go).toFixed(1)}dB`);
    expect(db(first, quiet)).toBeGreaterThan(4);
    expect(db(first, go)).toBeGreaterThan(-3);
    expect(db(first, go)).toBeLessThan(4);
  });

  it('여섯 소리 모두 게임에서 들리는 크기가 처음 만든 것의 1.25배다(출발은 엔진과 겹쳐 눌리는 몫만큼 혼자서는 1.36배)', async () => {
    const now = [];
    for (const lamp of [1, 2, 3, 4, 5]) now.push(db(rms(await tone((s) => s.light(lamp)), 0, 0.17), 1));
    now.push(db(rms(await tone((s) => s.go()), 0, 0.4), 1));
    console.log(`신호음 ${now.map((x) => x.toFixed(2)).join(' ')}dBFS`);
    now.forEach((x, i) => {
      const grown = 10 ** ((x - BEFORE[i]!) / 20);
      const [name, goal] = i < 5 ? [`등 ${i + 1}`, 1.25] : ['출발', 1.36];
      expect(grown, name).toBeGreaterThan(goal - 0.03);
      expect(grown, name).toBeLessThan(goal + 0.03);
    });
  });

  it('출발음은 튀어 나가는 엔진에 묻히지도, 엔진을 덮지도 않는다', async () => {
    const go = rms(await tone((s) => s.go()), 0, 0.4);
    const full = rms(await render(1.6, (a) => launch(a, 'porsche-911-gt3-rs')), 1, 1.5);
    console.log(`출발음: 풀가속의 ${db(go, full).toFixed(1)}dB`);
    expect(db(go, full)).toBeGreaterThan(-6);
    expect(db(go, full)).toBeLessThan(4);
  });

  it('마지막 등 · 출발음 · 엔진 강조가 겹치고 소리 크기가 「크게」여도 넘치지 않는다', async () => {
    const buf = await render(1.6, (a) => {
      launch(a, 'lamborghini-aventador-svj');
      const s = new StartVoice(a, clips);
      s.light(5);
      at(a, 0.3, () => {
        s.go();
        launchCue(a);
      });
    }, 1);
    expect(peak(buf)).toBeLessThan(1);
  });

  it('소리 크기가 「끔」이면 아무 소리도 나지 않는다', async () => {
    expect(peak(await tone((s) => s.go(), 1, 0))).toBe(0);
  });

  it('다음 신호음이 나면 앞 소리의 여운은 물러난다(등이 0.4초마다 켜지는 다시 시작에서도 뭉치지 않게)', async () => {
    const alone = await tone((s) => s.go(), 1);
    const after = await render(1, (a) => {
      const s = new StartVoice(a, { go: clips.go!, light: a.ctx.createBuffer(2, 100, SR) });
      s.go();
      at(a, 0.3, () => s.light(1)); // 소리 없는 등: 앞 소리만 남는다
    });
    expect(rms(alone, 0.45, 0.6)).toBeGreaterThan(0);
    expect(rms(after, 0.45, 0.6)).toBe(0);
  });

  /** 출발음을 내다가 0.2초에 거둔다. running = 그때 소리가 나고 있었나(렌더 도중의 끼어들기는 멈춘 것으로 보인다). */
  const cut = (running: boolean) =>
    render(1, (a) => {
      const s = new StartVoice(a, clips);
      s.go();
      vi.spyOn(a, 'running', 'get').mockReturnValue(running);
      at(a, 0.2, () => s.rest());
    });

  it('새 판을 시작하면 울리던 소리가 뚝 끊기지 않고 곧 사라진다', async () => {
    const buf = await cut(true);
    expect(db(rms(buf, 0.2, 0.208), rms(buf, 0.1, 0.2))).toBeGreaterThan(-8);
    expect(rms(buf, 0.24, 1)).toBe(0);
  });

  it('멈춰 둔 동안(일시정지에서 메뉴로) 거두면, 다시 켜질 때 옛 소리가 새지 않는다', async () => {
    const buf = await cut(false);
    expect(rms(buf, 0.1, 0.19)).toBeGreaterThan(0.001);
    expect(rms(buf, 0.21, 1)).toBeLessThan(1e-5);
  });
});
