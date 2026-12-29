import { askAgain } from '../core/askAgain';
import { assetUrl } from '../core/assetUrl';
import type { AudioEngine } from './AudioEngine';

/** 신호음 둘: 등이 켜질 때 · 출발. */
export type StartClip = 'light' | 'go';

/** 음원 파일(`scripts/assets/start-sound.mjs`가 만든다). 앞에 빈 자리가 없는 형식이라야 등과 어긋나지 않는다(mp3 · m4a는 앞이 몇십 ms 빈다). */
export const START_CLIPS: Readonly<Record<StartClip, string>> = {
  light: assetUrl('assets/audio/start-light.flac'),
  go: assetUrl('assets/audio/start-go.flac'),
};
/** 음원의 크기 배수(효과음 버스 앞). 컴프레서를 지나 게임에서 들리는 크기로 맞췄다: 등은 공회전 위에서, 출발은 튀어 나가는 엔진과 겹쳐 눌리는 몫까지. */
const LEVEL: Readonly<Record<StartClip, number>> = { light: 2.48, go: 2.24 };
/** 울리던 소리를 거두는 시간(초). */
const HUSH = 0.03;
/** 다음 신호음이 울리면 앞 소리의 여운을 거두는 시간(초): 등이 0.4초마다 켜져도 뭉치지 않게. */
const YIELD = 0.12;

/** 등 하나(1~5)의 크기 배수: 마지막 등으로 갈수록 조금씩 커져 긴장이 쌓인다. 높이는 그대로 둔다 — 음이 바뀌는 것은 출발뿐이라야 한다. */
export function lampGain(lamp: number): number {
  return 0.9 + 0.025 * (lamp - 1);
}

/** 켜진 등의 수를 프레임마다 받아, 등이 막 켜진 프레임에만 그 등의 번호(1~5)를 준다(아니면 0). */
export class LampWatch {
  private last = 0;

  /** missed = 창을 떠나 있다 돌아온 프레임: 그사이 켜진 등은 울리지 않는다. */
  next(lightsOn: number, missed = false): number {
    const lit = lightsOn > this.last && !missed ? lightsOn : 0;
    this.last = lightsOn;
    return lit;
  }
}

/** 신호음을 받아 푼다. 받지 못한 것은 빠진다(소리 없이 달릴 뿐 레이스는 그대로다). */
export async function loadStartClips(ctx: BaseAudioContext, urls = START_CLIPS): Promise<Partial<Record<StartClip, AudioBuffer>>> {
  const clips: Partial<Record<StartClip, AudioBuffer>> = {};
  await Promise.all(
    (['light', 'go'] as const).map(async (kind) => {
      try {
        clips[kind] = await askAgain(async () => {
          const res = await fetch(urls[kind]);
          if (!res.ok) throw new Error(String(res.status));
          return ctx.decodeAudioData(await res.arrayBuffer());
        });
      } catch (e) {
        console.warn(`출발 신호음을 받지 못했다(${urls[kind]})`, e);
      }
    }),
  );
  return clips;
}

/** 출발 신호등 소리: 등이 하나 켜질 때마다 한 번, 모두 꺼지면 출발음. */
export class StartVoice {
  private readonly audio: AudioEngine;
  private readonly clips: Partial<Record<StartClip, AudioBuffer>>;
  private readonly live = new Set<{ src: AudioBufferSourceNode; gain: GainNode }>();

  constructor(audio: AudioEngine, clips: Partial<Record<StartClip, AudioBuffer>>) {
    this.audio = audio;
    this.clips = clips;
  }

  /** 등 하나가 켜졌다(lamp = 1~5). */
  light(lamp: number): void {
    this.play('light', LEVEL.light * lampGain(lamp));
  }

  /** 등이 모두 꺼졌다: 출발. */
  go(): void {
    this.play('go', LEVEL.go);
  }

  /** 새 판을 시작하거나 메뉴로 간다: 울리던 신호음을 거둔다. 멈춰 둔 동안이면 바로 — 다시 켤 때 옛 소리가 새지 않는다. */
  rest(): void {
    this.fade(this.audio.running ? HUSH : 0);
  }

  private fade(seconds: number): void {
    const now = this.audio.ctx.currentTime;
    for (const { src, gain } of this.live) {
      gain.gain.cancelScheduledValues(now);
      gain.gain.setValueAtTime(gain.gain.value, now);
      if (seconds > 0) gain.gain.linearRampToValueAtTime(0, now + seconds);
      src.stop(now + seconds);
    }
    this.live.clear();
  }

  private play(kind: StartClip, level: number): void {
    const { ctx, sfxBus } = this.audio;
    const buffer = this.clips[kind];
    if (!buffer) return;
    this.fade(YIELD);
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    const gain = ctx.createGain();
    gain.gain.value = level;
    src.connect(gain).connect(sfxBus);
    const voice = { src, gain };
    this.live.add(voice);
    src.onended = () => {
      this.live.delete(voice);
      gain.disconnect();
    };
    src.start();
  }
}
