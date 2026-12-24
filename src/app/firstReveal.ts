import { smoothstep } from '../core/math';

/**
 * 첫 화면 열기(순수 로직): 메뉴로 처음 들어올 때 장면을 가려 두었다가(veil 1), 기다리는 것(플레이어 차의 실사 모델·하늘 사진)이
 * 다 준비되면 몇 프레임 자리 잡을 시간을 두고 서서히 밝힌다(veil 1 → 0). 그 사이 로고가 어두운 화면에 먼저 선다.
 * 직접 만든 임시 차가 보였다가 실사 모델로 바뀌는 장면, 계산 하늘이 사진 하늘로 바뀌는 장면이 보이지 않게 한다.
 */
export const REVEAL = {
  /** 준비가 이보다 빨라도 이때까지(초)는 가린다: 로고가 먼저 자리 잡는다(로고 등장 연출 0.6초). */
  minHold: 1.0,
  /** 준비된 뒤 이만큼(초)… */
  settle: 0.3,
  /** …그리고 이만큼 프레임을 그린 뒤 밝힌다(바꿔 낀 모델·반사맵이 화면에 자리 잡는다). */
  settleFrames: 4,
  /** 밝히는 시간(초). */
  fade: 1.8,
  /** 이만큼(초) 기다려도 준비가 안 되면(느린 망) 그냥 연다. */
  timeout: 20,
  /** 밝히는 동안 한 프레임에 이보다 많이(초) 세지 않는다: 멈칫한 프레임 때문에 연출을 건너뛰지 않게. */
  maxStep: 1 / 30,
} as const;

export interface RevealFrame {
  /** 장면 가림 정도(1 = 완전히 가림, 0 = 다 보임). */
  veil: number;
  /** 이번 프레임에 밝히기 시작했다(한 번만 참). */
  began: boolean;
}

type Phase = 'wait' | 'settle' | 'fade' | 'done';

export class FirstReveal {
  private readonly needs: ReadonlySet<string>;
  private readonly waiting: Set<string>;
  private phase: Phase = 'wait';
  private elapsed = 0;
  private settleTime = 0;
  private settleCount = 0;
  private fadeTime = 0;
  private readonly frameOut: RevealFrame = { veil: 1, began: false };

  constructor(needs: readonly string[]) {
    this.needs = new Set(needs);
    this.waiting = new Set(needs);
  }

  /** 기다리던 것 하나가 준비됐다(여러 번 알려도, 기다리지 않던 것을 알려도 된다). ready = 거짓이면 다시 준비 전이다(밝히기 전까지만 뜻이 있다). */
  mark(need: string, ready = true): void {
    if (ready) this.waiting.delete(need);
    else if (this.needs.has(need)) this.waiting.add(need);
  }

  /** 기다리지 않고 다음 프레임에 밝히기 시작한다(메뉴를 떠나 레이스를 시작할 때). 이미 밝히는 중이거나 끝났으면 그대로. */
  hurry(): void {
    if (this.phase !== 'wait' && this.phase !== 'settle') return;
    this.phase = 'settle';
    this.settleTime = REVEAL.settle;
    this.settleCount = REVEAL.settleFrames;
  }

  get done(): boolean {
    return this.phase === 'done';
  }

  /** 준비를 기다리는 중(장면은 완전히 가려져 있고, 자리 잡기·밝히기는 아직). */
  get pending(): boolean {
    return this.phase === 'wait';
  }

  /** 장면이 아직 완전히 가려져 있다(밝히기 전). */
  get covered(): boolean {
    return this.phase === 'wait' || this.phase === 'settle';
  }

  /** dt초 진행한 이번 프레임의 가림 정도. */
  update(dt: number): RevealFrame {
    const out = this.frameOut;
    out.began = false;
    switch (this.phase) {
      case 'wait':
        this.elapsed += dt;
        if ((this.waiting.size === 0 && this.elapsed >= REVEAL.minHold) || this.elapsed >= REVEAL.timeout) this.phase = 'settle';
        out.veil = 1;
        break;
      case 'settle':
        this.settleTime += dt;
        this.settleCount++;
        if (this.settleTime >= REVEAL.settle && this.settleCount >= REVEAL.settleFrames) {
          this.phase = 'fade';
          out.began = true;
        }
        out.veil = 1;
        break;
      case 'fade':
        this.fadeTime = Math.min(REVEAL.fade, this.fadeTime + Math.min(dt, REVEAL.maxStep));
        if (this.fadeTime >= REVEAL.fade) {
          this.phase = 'done';
          out.veil = 0;
        } else out.veil = 1 - smoothstep(0, REVEAL.fade, this.fadeTime);
        break;
      case 'done':
        out.veil = 0;
    }
    return out;
  }
}
