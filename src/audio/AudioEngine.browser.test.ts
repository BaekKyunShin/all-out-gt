import { describe, expect, it, vi } from 'vitest';
import { createRng } from '../core/rng';
import { CARS } from '../data/cars';
import { AudioEngine, EngineVoice, RoadVoice } from './AudioEngine';
import { DriftVoice } from './driftVoice';
import { EngineLoopBank } from './engineLoops';
import { whooshShape } from './passBy';
import { ScrapeVoice } from './scrapeVoice';

const SR = 44100;
const SPEC = CARS.find((c) => c.id === 'porsche-911-gt3-rs')!;

/** volume = 설정의 소리 크기(안 주면 기준 = 보통). */
async function render(seconds: number, setup: (a: AudioEngine) => void, volume?: number): Promise<AudioBuffer> {
  const ctx = new OfflineAudioContext(2, Math.round(SR * seconds), SR);
  setup(new AudioEngine(ctx, volume));
  return ctx.startRendering();
}

/** 구간(초) RMS(두 채널 평균). */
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

function channelRms(buf: AudioBuffer, ch: number, t0: number, t1: number): number {
  const d = buf.getChannelData(ch);
  let sum = 0;
  const a = Math.floor(t0 * SR);
  const b = Math.floor(t1 * SR);
  for (let i = a; i < b; i++) sum += d[i]! * d[i]!;
  return Math.sqrt(sum / (b - a));
}

function peak(buf: AudioBuffer): number {
  let p = 0;
  for (let c = 0; c < buf.numberOfChannels; c++) for (const v of buf.getChannelData(c)) p = Math.max(p, Math.abs(v));
  return p;
}

const db = (x: number, ref: number): number => 20 * Math.log10(x / ref);

/** 시속 200km 풀가속 엔진(기준 크기). */
function engine(a: AudioEngine): void {
  new EngineVoice(a, SPEC).update(7200, 1, false, false, 1 / 60);
}

describe('속도감 소리 크기(오프라인 렌더)', () => {
  it('고속 바람·노면 소리는 엔진보다 작지만 들리고, 서 있으면 조용하다', async () => {
    const eng = rms(await render(1.6, engine), 1, 1.5);
    const fast = rms(await render(1.6, (a) => new RoadVoice(a).update(0, 0, 200 / 3.6)), 1, 1.5);
    const still = rms(await render(1.6, (a) => new RoadVoice(a).update(0, 0, 0)), 1, 1.5);
    console.log(`엔진 RMS ${eng.toFixed(3)}, 바람·노면(200km/h) ${db(fast, eng).toFixed(1)}dB, 정지 ${db(Math.max(still, 1e-9), eng).toFixed(1)}dB`);
    expect(db(fast, eng)).toBeGreaterThan(-20);
    expect(db(fast, eng)).toBeLessThan(-5);
    expect(db(Math.max(still, 1e-9), eng)).toBeLessThan(-45);
  });

  it('바람은 빨라질수록 커진다(시속 120 → 240km에서 6dB 넘게)', async () => {
    const at = async (kmh: number): Promise<number> => rms(await render(1.4, (a) => new RoadVoice(a).update(0, 0, kmh / 3.6)), 0.9, 1.3);
    expect(db(await at(240), await at(120))).toBeGreaterThan(6);
  });

  it('가로등 휙 소리는 엔진보다 조금 작게 또렷이 들리고, 왼쪽 물체는 왼쪽 채널이 크다', async () => {
    const eng = rms(await render(1.6, engine), 1, 1.5);
    const s = whooshShape({ kind: 'lamp', pan: -0.85, distance: 3, speed: 200 / 3.6, overtaken: false });
    const buf = await render(0.8, (a) => a.whoosh(s, 0.2));
    const w = rms(buf, 0.2, 0.2 + s.attack + s.release);
    console.log(`휙(가로등 3m, 200km/h) ${db(w, eng).toFixed(1)}dB, 길이 ${((s.attack + s.release) * 1000).toFixed(0)}ms`);
    expect(db(w, eng)).toBeGreaterThan(-16);
    expect(db(w, eng)).toBeLessThan(-2);
    expect(channelRms(buf, 0, 0.2, 0.5)).toBeGreaterThan(channelRms(buf, 1, 0.2, 0.5) * 2);
    // 끝나면 조용하다
    expect(rms(buf, 0.65, 0.8)).toBeLessThan(w * 0.05);
  });

  it('니트로 폭발음은 짧고 굵게, 클리핑 없이', async () => {
    const eng = rms(await render(1.6, engine), 1, 1.5);
    const buf = await render(1, (a) => a.boost(0.1));
    const b = rms(buf, 0.1, 0.5);
    console.log(`니트로 폭발음 ${db(b, eng).toFixed(1)}dB`);
    expect(db(b, eng)).toBeGreaterThan(-12);
    expect(db(b, eng)).toBeLessThan(2);
    expect(rms(buf, 0.85, 1)).toBeLessThan(b * 0.05);
  });

  it('엔진 + 바람·노면 + 휙 여러 개 + 니트로를 한꺼번에 내도 출력이 넘치지 않는다', async () => {
    const buf = await render(1.2, (a) => {
      engine(a);
      new RoadVoice(a).update(0.3, 1, 300 / 3.6);
      for (let k = 0; k < 6; k++) a.whoosh(whooshShape({ kind: 'car', pan: k % 2 ? 0.85 : -0.85, distance: 1, speed: 30, overtaken: false }), 0.3 + k * 0.01);
      a.boost(0.3);
    });
    const p = peak(buf);
    expect(Number.isFinite(p)).toBe(true);
    expect(p).toBeLessThan(1);
  });
});

describe('엔진 소리 준비', () => {
  it('미리 조각내어 만들어 둔 루프로 세운 엔진 소리는 그 자리에서 합성한 것과 같다', async () => {
    const direct = rms(await render(1.6, engine), 1, 1.5);
    const loops = await new EngineLoopBank(() => Promise.resolve()).prepare(SPEC.engine);
    const banked = rms(await render(1.6, (a) => new EngineVoice(a, SPEC, loops).update(7200, 1, false, false, 1 / 60)), 1, 1.5);
    expect(banked).toBeGreaterThan(0.006);
    expect(Math.abs(db(banked, direct))).toBeLessThan(0.05);
  });
});

describe('소리 크기 설정(오프라인 렌더)', () => {
  const mix = (a: AudioEngine): void => {
    engine(a);
    new RoadVoice(a).update(0.2, 0.5, 200 / 3.6);
  };
  /** 엔진 + 바람·노면을 그 소리 크기로 켠 것. volume을 안 주면 설정을 건드리지 않은 기본 상태. */
  const at = (volume?: number): Promise<AudioBuffer> => render(1.6, mix, volume);

  it('끔(0)으로 켜면 처음부터 아무 소리도 나지 않는다', async () => {
    expect(peak(await at(0))).toBe(0);
  });

  it('켜 둔 뒤 0으로 바꿔도 무음이다', async () => {
    const buf = await render(1.6, (a) => {
      a.setVolume(0);
      mix(a);
    });
    expect(rms(buf, 0.2, 1.6)).toBe(0);
  });

  it('설정을 건드리지 않은 기본 상태는 보통(0.8)과 같다', async () => {
    // 바람·노면의 잡음은 만들 때마다 달라 크기가 0.28dB까지 흔들린다: 같은 잡음으로 견준다.
    const same = async (volume?: number): Promise<number> => {
      const rng = createRng(1);
      const random = vi.spyOn(Math, 'random').mockImplementation(() => rng.next());
      try {
        return rms(await at(volume), 1, 1.5);
      } finally {
        random.mockRestore();
      }
    };
    expect(Math.abs(db(await same(0.8), await same()))).toBeLessThan(0.01);
  });

  it('보통에서 풀가속 엔진은 −35dBFS 아래로 작지만 또렷이 들린다(시스템 소리를 가장 작게 해도 크다는 의견)', async () => {
    const eng = rms(await render(1.6, engine), 1, 1.5);
    console.log(`보통 풀가속 엔진 ${db(eng, 1).toFixed(1)}dBFS`);
    expect(db(eng, 1)).toBeLessThan(-35);
    expect(db(eng, 1)).toBeGreaterThan(-43);
  });

  it('작게(0.4)는 보통보다 약 12dB 작고, 크게(1)는 보통보다 크다', async () => {
    const base = rms(await at(0.8), 1, 1.5);
    const quiet = db(rms(await at(0.4), 1, 1.5), base);
    const loud = db(rms(await at(1), 1, 1.5), base);
    console.log(`소리 크기: 작게 ${quiet.toFixed(1)}dB, 크게 +${loud.toFixed(1)}dB (보통 기준)`);
    expect(quiet).toBeGreaterThan(-13);
    expect(quiet).toBeLessThan(-11);
    expect(loud).toBeGreaterThan(1);
  });

  it('크게로 두고 한꺼번에 소리를 내도 출력이 넘치지 않는다', async () => {
    const buf = await render(
      1.2,
      (a) => {
        engine(a);
        new RoadVoice(a).update(0.3, 1, 300 / 3.6);
        for (let k = 0; k < 6; k++) a.whoosh(whooshShape({ kind: 'car', pan: k % 2 ? 0.85 : -0.85, distance: 1, speed: 30, overtaken: false }), 0.3 + k * 0.01);
        a.boost(0.3);
        a.impact(1);
      },
      1,
    );
    expect(peak(buf)).toBeLessThan(1);
  });

  it('달리는 중에 바꾸면 바로 반영된다(뚝 끊기는 소리 없이 짧게 이어 붙인다)', async () => {
    const buf = await render(1.6, (a) => {
      engine(a);
      // 0.8초에 끔으로: 렌더 시각으로 예약한다.
      void (a.ctx as OfflineAudioContext).suspend(0.8).then(() => {
        a.setVolume(0);
        void (a.ctx as OfflineAudioContext).resume();
      });
    });
    expect(rms(buf, 0.4, 0.75)).toBeGreaterThan(0.006);
    expect(rms(buf, 0.9, 1.6)).toBe(0);
  });
});

// 이어지는 소리는 달리는 프레임만 갱신한다 → 메뉴로 가면 마지막 소리가 그대로 남았다(2026-12-27: 일시정지에서 메뉴로 나가면 달릴 때와 같은 크기로 메뉴 내내).
describe('이어지는 소리 쉬기', () => {
  const voices: [string, (a: AudioEngine) => { sound(): void; rest(): void }][] = [
    ['엔진(터보 휘파람까지)', (a) => {
      const v = new EngineVoice(a, CARS.find((c) => c.engine.turbo)!);
      return { sound: () => { for (let k = 0; k < 60; k++) v.update(6500, 1, false, false, 1 / 60); }, rest: () => v.rest() };
    }],
    ['바람 · 노면 · 타이어', (a) => {
      const v = new RoadVoice(a);
      return { sound: () => v.update(1, 1, 250 / 3.6), rest: () => v.rest() };
    }],
    ['드리프트', (a) => {
      const v = new DriftVoice(a);
      return { sound: () => v.update(0.6, 40, true), rest: () => v.rest() };
    }],
    ['벽 긁힘', (a) => {
      const v = new ScrapeVoice(a);
      return { sound: () => v.update(30, true), rest: () => v.rest() };
    }],
  ];

  it.each(voices)('%s: 쉬면 조용해지고, 다시 달리면 난다', async (_name, make) => {
    const buf = await render(2.4, (a) => {
      const ctx = a.ctx as OfflineAudioContext;
      const v = make(a);
      v.sound();
      const at = (t: number, act: () => void): void => void ctx.suspend(t).then(() => {
        act();
        void ctx.resume();
      });
      at(0.8, () => v.rest());
      at(1.6, () => v.sound());
    });
    expect(rms(buf, 0.5, 0.8)).toBeGreaterThan(0.001);
    // 소리를 멈춰 둔 동안(일시정지) 쉬게 하면 다시 켜질 때 옛 소리가 한순간도 새지 않는다. 누름기의 꼬리만 남는다.
    expect(rms(buf, 0.85, 1.6)).toBeLessThan(1e-5);
    expect(rms(buf, 2, 2.4)).toBeGreaterThan(0.001);
  });
});
