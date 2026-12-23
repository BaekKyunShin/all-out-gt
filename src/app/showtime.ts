import { clamp, lerp, smoothstep } from '../core/math';
import { INTRO_DURATION } from '../render/camera/cinematic';
import type { RacePhase } from '../sim/race/session';
import type { HintLayout } from '../ui/hud/ControlsHint';

/**
 * 레이스 연출 단계: 출발 전 시네마틱(intro) → 신호등 카운트다운(grid) → 경주(race) → 결승 슬로모션(finish) → 결과표(results).
 * 시간은 모두 실제 초(슬로모션과 무관). 화면·카메라·소리는 Game이 이 값을 읽어 적용한다.
 */
export type ShowPhase = 'intro' | 'grid' | 'race' | 'finish' | 'results';
export type ShowEvent = 'introEnd' | 'go' | 'finish' | 'results';

export interface ShowOptions {
  /** 출발 전 시네마틱(시험·자동 주행에서는 끈다). */
  intro: boolean;
  /** 결승 슬로모션·회전 카메라(끄면 결승 프레임에 바로 결과표). live = 회전 카메라만, 시간은 그대로(친구 방). */
  finish: boolean | 'live';
}

/** 연출을 켤지: 주소의 cine 값이 우선, 없으면 자동 주행·배속 시험에서만 끈다. */
export function showOptionsFor(p: { autopilot: boolean; timeScale: number; cinematic?: boolean }): ShowOptions {
  const on = p.cinematic ?? (!p.autopilot && p.timeScale <= 1);
  return { intro: on, finish: on };
}

/** 조절값(초·배수). */
export const SHOW = {
  /** 건너뛸 때 검은 화면으로 닫히는 시간, 다시 열리는 시간. */
  dipIn: 0.14,
  dipOut: 0.34,
  /** 기록 도전 다시 시작: 검은 화면에서 열리는 시간(장면은 다시 짓지 않는다). */
  retryDip: 0.2,
  /** 시네마틱 끝에서 레터박스가 걷히는 시간. */
  barsOut: 0.9,
  /** 타이틀 카드(드론 샷 동안): 나타나기 시작·다 보임·사라지기 시작·다 사라짐. */
  title: [0.3, 0.8, 1.9, 2.3] as const,
  /** 결승 슬로모션: 들어가기·유지·풀기(초)와 가장 느린 배수. */
  slowIn: 0.2,
  slowHold: 1.4,
  slowOut: 0.9,
  slowScale: 0.25,
  /** 결승 뒤 결과표가 뜨는 시각. */
  results: 2.6,
  /** 결승 연출 레터박스 두께(시네마틱 = 1). */
  finishBars: 0.55,
  /** GO 뒤 조작 안내가 남는 시간. */
  hintAfterGo: 10,
} as const;

export interface Punch {
  /** 화면 번쩍임(더하는 밝기). */
  flash: number;
  /** 카메라가 뒤로 밀리는 거리(m). */
  push: number;
  /** 화각 킥(도). */
  fov: number;
  /** 흔들림 세기. */
  shake: number;
}

const NO_PUNCH: Punch = { flash: 0, push: 0, fov: 0, shake: 0 };

/** GO 순간부터 t초: 짧은 번쩍임, 카메라 밀림·화각 킥(잠깐 커졌다 돌아옴), 흔들림. 2초 뒤에는 0. */
export function goPunch(t: number): Punch {
  if (t < 0 || t >= 2) return { ...NO_PUNCH };
  const tail = 1 - smoothstep(1.2, 2, t);
  return {
    flash: 0.22 * Math.exp(-t / 0.09),
    push: 0.95 * (1 - Math.exp(-t / 0.045)) * Math.exp(-t / 0.45) * tail,
    fov: 7 * (1 - Math.exp(-t / 0.05)) * Math.exp(-t / 0.6) * tail,
    shake: 0.55 * Math.exp(-t / 0.22) * tail,
  };
}

/** 결승 통과 t초 뒤 물리·세션 시간 배수: 빠르게 slowScale까지 느려졌다가 서서히 1로. */
export function slowMotion(t: number): number {
  const { slowIn, slowHold, slowOut, slowScale } = SHOW;
  if (t < slowIn) return lerp(1, slowScale, smoothstep(0, slowIn, t));
  if (t < slowIn + slowHold) return slowScale;
  return lerp(slowScale, 1, smoothstep(slowIn + slowHold, slowIn + slowHold + slowOut, t));
}

/** 결승 뒤 플레이어 차를 세우는 페달: 빠를 땐 꾹 제동, 거의 서면 손브레이크로 붙잡는다. */
export const COOLDOWN_PEDALS = {
  brake: 0.62,
  /** 이 속도(m/s) 아래면 손브레이크로 바꾼다. */
  holdBelow: 4,
  /** 붙잡을 때 브레이크(0.5 이상으로 서 있으면 차가 후진 기어로 바뀐다). */
  holdBrake: 0.4,
} as const;

export function cooldownPedals(speed: number): { throttle: number; brake: number; handbrake: boolean } {
  const hold = Math.abs(speed) < COOLDOWN_PEDALS.holdBelow;
  return { throttle: 0, brake: hold ? COOLDOWN_PEDALS.holdBrake : COOLDOWN_PEDALS.brake, handbrake: hold };
}

export interface HintState {
  phase: ShowPhase;
  /** GO 뒤 흐른 시간(초). */
  sinceGo: number;
  /** H로 직접 켜고 끈 값(없거나 null이면 정하지 않음). */
  manual?: boolean | null;
  /** 조용한 판(기록 도전에서 그 페이지 첫 판 뒤): 저절로는 띄우지 않는다. */
  quiet?: boolean;
  /** 친구 방: 카운트다운에도 아래 자리에 두고, 내 판이 끝나면 걷는다. */
  room?: boolean;
}

/**
 * 조작 안내: 매 레이스의 카운트다운 동안은 가운데에 크게, 출발하면 아래로 내려가 몇 초 더(SHOW.hintAfterGo).
 * 친구 방은 처음부터 아래다 — 가운데의 큰 판은 옆에 선 친구들의 이름표를 가린다.
 * 조용한 판은 저절로 띄우지 않는다. H로 직접 켜고 끈 값이 우선(켜 두면 카운트다운에는 크게, 달리는 중에는 아래).
 */
export function hintLayout(s: HintState): HintLayout {
  if (s.room && (s.phase === 'finish' || s.phase === 'results')) return 'off';
  const on = s.manual ?? (!s.quiet && (s.phase === 'grid' || (s.phase === 'race' && s.sinceGo < SHOW.hintAfterGo)));
  if (!on) return 'off';
  return s.phase === 'grid' && !s.room ? 'big' : 'normal';
}

export class Showtime {
  phase: ShowPhase = 'grid';
  /** 지금 단계에 들어온 뒤 흐른 시간(초). */
  t = 0;
  /** 결승 통과 뒤 흐른 시간(결과표 단계에서도 계속 센다). */
  finishT = 0;
  private opts: ShowOptions;
  /** 건너뛰기: 검은 화면으로 닫히는 중(초, 아니면 −1)과 다시 열리는 중. */
  private dipIn = -1;
  private dipOut = -1;
  /** 이번에 검은 화면에서 열리는 데 걸리는 시간(초). */
  private dipLength: number = SHOW.dipOut;
  private readonly events: ShowEvent[] = [];
  /** 이번 시네마틱 길이(초): 트랙에 항공 첫 컷이 있으면 더 길다(cinematic.introDuration). */
  private introLength = INTRO_DURATION;

  constructor(opts: ShowOptions) {
    this.opts = { ...opts };
  }

  /** 연출 옵션을 바꾼다(기록 도전은 시네마틱·결승 연출 없이, 레이스로 돌아가면 원래대로). 다음 begin부터 적용된다. */
  setOptions(opts: ShowOptions): void {
    this.opts = { ...opts };
  }

  /**
   * 새 레이스: 시네마틱부터(연출을 끄면 곧바로 그리드). withIntro = false(다시 하기)면 시네마틱 없이
   * 검은 화면에서 열리며 바로 카운트다운. 시작 단계를 돌려준다.
   * dip = 검은 화면에서 열리는 시간(초). 주지 않으면 연출을 켰을 때의 다시 하기만 SHOW.dipOut, 그 밖에는 암전 없음.
   */
  begin(withIntro = true, introLength = INTRO_DURATION, dip?: number): ShowPhase {
    this.introLength = introLength;
    this.phase = this.opts.intro && withIntro ? 'intro' : 'grid';
    this.t = 0;
    this.finishT = 0;
    this.dipIn = -1;
    const open = this.phase === 'intro' ? 0 : (dip ?? (this.opts.intro ? SHOW.dipOut : 0));
    this.dipLength = open;
    this.dipOut = open > 0 ? 0 : -1;
    return this.phase;
  }

  /** 시네마틱 건너뛰기(아무 키). 건너뛰기를 시작했으면 true. */
  skip(): boolean {
    if (this.phase !== 'intro' || this.dipIn >= 0) return false;
    this.dipIn = 0;
    return true;
  }

  /**
   * 매 프레임(dt = 실제 초, race = 세션 단계). 이번 프레임에 일어난 일을 돌려준다(돌려준 배열은 다음 호출 때 다시 쓴다).
   * 친구 방은 창을 떠나 있어도 레이스가 가므로 방 시계를 준다 — 돌아온 사람에게 지나간 연출을 하지 않는다:
   * sinceGo = 출발 신호부터 흐른 초, sinceEnd = 내 판이 끝난 때부터 흐른 초.
   */
  update(dt: number, race: RacePhase, sinceGo?: number, sinceEnd?: number): readonly ShowEvent[] {
    const ev = this.events;
    ev.length = 0;
    this.t += dt;
    if (this.dipOut >= 0) {
      this.dipOut += dt;
      if (this.dipOut >= this.dipLength) this.dipOut = -1;
    }
    switch (this.phase) {
      case 'intro':
        if (this.dipIn >= 0) {
          this.dipIn += dt;
          if (this.dipIn >= SHOW.dipIn) {
            this.enter('grid', 'introEnd');
            this.dipIn = -1;
            this.dipOut = 0;
            this.dipLength = SHOW.dipOut;
          }
        } else if (this.t >= this.introLength) this.enter('grid', 'introEnd');
        break;
      case 'grid':
        if (race === 'racing') this.enter('race', 'go');
        else if (race === 'finished') this.finish();
        break;
      case 'race':
        if (race === 'finished') this.finish();
        break;
      case 'finish':
        this.finishT += dt;
        if (this.finishT >= SHOW.results) this.enter('results', 'results');
        break;
      case 'results':
        this.finishT += dt;
        break;
    }
    if (sinceGo !== undefined && this.phase === 'race') this.t = sinceGo;
    if (sinceEnd !== undefined && (this.phase === 'finish' || this.phase === 'results')) this.finishT = sinceEnd;
    return ev;
  }

  private enter(phase: ShowPhase, event: ShowEvent): void {
    this.phase = phase;
    this.t = 0;
    this.events.push(event);
  }

  private finish(): void {
    this.finishT = 0;
    this.enter('finish', 'finish');
    if (!this.opts.finish) this.enter('results', 'results');
  }

  /** 세션 시계(신호등 카운트다운)를 돌려도 되는지. 시네마틱 동안은 멈춘다. */
  get clockRunning(): boolean {
    return this.phase !== 'intro';
  }

  /** 연출 카메라: 시네마틱·결승 회전 카메라(아니면 null = 평소 카메라). */
  get camera(): 'intro' | 'finish' | null {
    if (this.phase === 'intro') return 'intro';
    if ((this.phase === 'finish' || this.phase === 'results') && this.opts.finish) return 'finish';
    return null;
  }

  /** 물리·세션 시간 배수(결승 슬로모션). */
  get simScale(): number {
    if (this.opts.finish !== true || (this.phase !== 'finish' && this.phase !== 'results')) return 1;
    return slowMotion(this.finishT);
  }

  /** 위아래 레터박스(0 = 없음, 1 = 시네마틱 두께). */
  get letterbox(): number {
    if (this.phase === 'intro') return 1 - smoothstep(this.introLength - SHOW.barsOut, this.introLength, this.t);
    if ((this.phase === 'finish' || this.phase === 'results') && this.opts.finish) return SHOW.finishBars * smoothstep(0, 0.6, this.finishT);
    return 0;
  }

  /** 타이틀 카드(트랙·시간대·날씨) 보임 정도. */
  get title(): number {
    if (this.phase !== 'intro' || this.dipIn >= 0) return 0;
    const [a, b, c, d] = SHOW.title;
    return smoothstep(a, b, this.t) * (1 - smoothstep(c, d, this.t));
  }

  /** 검은 화면(건너뛰기 전환, 0~1). */
  get fade(): number {
    if (this.dipIn >= 0) return clamp(this.dipIn / SHOW.dipIn, 0, 1);
    if (this.dipOut >= 0) return 1 - smoothstep(0, this.dipLength, this.dipOut);
    return 0;
  }

  /** GO 펀치(경주 단계에서만). */
  punch(): Punch {
    return this.phase === 'race' ? goPunch(this.t) : { ...NO_PUNCH };
  }
}
