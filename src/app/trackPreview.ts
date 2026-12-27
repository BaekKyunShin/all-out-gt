/** 가림막이 덮이는 시간·걷히는 시간(초). 덮인 동안 트랙을 바꾼다(트랙 짓기로 장면이 멈칫해도 보이지 않게). */
export const CURTAIN = { cover: 0.1, reveal: 0.25 } as const;

/** 가림막 세기를 한 프레임에 이만큼(초)까지만 움직인다: 트랙을 짓느라 긴 프레임이 와도 한 번에 걷히지 않게. */
const MAX_STEP = 1 / 30;

/**
 * 바꾼 뒤에는 받는 중인 그림이 없고 매끄러운 프레임(dt < smoothDt)이 smoothFrames개 이어질 때까지 다 덮어 둔다:
 * 새 장면과 뒤따라온 나무·소품 그림을 GPU에 올리고 반사를 다시 그리느라 몇 프레임 멈칫하는 것도 가린다. 그래도 maxSeconds를 넘기면 걷는다.
 */
const HOLD = { smoothFrames: 2, smoothDt: 1 / 20, maxSeconds: 1 } as const;

export interface TrackPreviewFrame {
  /** 메뉴 배경 가림막 세기(0 = 없음, 1 = 다 덮음). */
  opacity: number;
  /** 이번 프레임에 바꿀 트랙(가림막이 다 덮였을 때 한 번). */
  swap?: string;
}

/**
 * 레이스 설정의 트랙 미리보기(메뉴 배경): 트랙을 빠르게 넘기면 멈춘 뒤(delay) 마지막 것만,
 * 가림막을 짧게 덮고(어둡게) 그 아래서 바꾼 다음 걷는다(밝게). 시간은 프레임 dt로만 흐른다(가짜 시간으로 시험).
 */
export class TrackPreview {
  private readonly delay: number;
  private target: string | undefined;
  private wait = 0;
  private opacity = 0;
  /** 바꾼 뒤 걷기 전에 더 기다릴 매끄러운 프레임 수와, 그렇게 덮어 둔 시간(초). */
  private hold = 0;
  private held = 0;
  /** 바꾼 트랙의 장면이 다 서기를 기다리며 덮어 두었다. */
  private open = false;
  /** 다 덮인 화면을 한 프레임 그렸다: 이제 바꿔도 멈춘 동안 덜 덮인 장면이 남지 않는다. */
  private shown = false;

  constructor(delay: number) {
    this.delay = delay;
  }

  /** 기다리는 트랙이 있거나 가림막이 아직 남아 있다. */
  get busy(): boolean {
    return this.target !== undefined || this.opacity > 0;
  }

  /** 아직 고른 트랙이 아니다: 기다리는 중이거나, 덮은 채로 새 트랙의 첫 화면이 매끄러워지기를 기다린다. */
  get waiting(): boolean {
    return this.target !== undefined || this.open || this.hold > 0;
  }

  /** 다른 트랙으로 바꾸기를 기다린다. */
  get changing(): boolean {
    return this.target !== undefined;
  }

  /** 고르기가 멈춰 덮기 시작한 트랙: 곧 이것으로 바꾼다. */
  get aim(): string | undefined {
    return this.wait <= 0 ? this.target : undefined;
  }

  /** 덮은 채로 새 트랙의 장면(늦게 받는 땅과 산)이 다 서기를 기다린다. */
  get loading(): boolean {
    return this.open && this.target === undefined;
  }

  /** 트랙을 골랐다. current = 지금 배경 트랙(같으면 기다리던 것을 버리고 가림막을 걷는다). */
  push(id: string, current: string): void {
    if (id === current) {
      this.target = undefined;
      return;
    }
    this.target = id;
    this.wait = this.delay;
    this.shown = false;
  }

  /** 가림막을 곧바로 다 덮고 다음 update에서 id로 바꾼다(고르자마자 출발: 이번 프레임에 덮인 화면이 그려진 뒤 짓는다). */
  coverNow(id: string): void {
    this.target = id;
    this.wait = 0;
    this.opacity = 1;
    this.shown = false;
  }

  /** 지금 트랙의 장면이 아직 다 서지 않았다: 가림막을 곧바로 덮고 기다린다. */
  coverLoading(): void {
    this.target = undefined;
    this.opacity = 1;
    this.open = true;
  }

  /** 장면을 더 기다리지 않는다(매끄러운 프레임이 오면 걷는다). */
  land(): void {
    if (!this.open) return;
    this.open = false;
    this.hold = HOLD.smoothFrames;
    this.held = 0;
  }

  /** 기다리던 트랙만 버린다. 덮인 가림막은 평소처럼(매끄러운 프레임이 오면) 걷는다(메뉴를 떠날 때). */
  drop(): void {
    this.target = undefined;
  }

  /** 기다리던 것을 버리고 가림막을 바로 걷는다. */
  cancel(): void {
    this.target = undefined;
    this.opacity = 0;
    this.open = false;
    this.hold = 0;
  }

  /** ready = 지금 트랙의 장면이 다 섰다(늦게 받는 것까지). quiet = 받는 중인 그림·모델이 없다. */
  update(dt: number, ready = true, quiet = true): TrackPreviewFrame {
    if (this.loading) {
      if (ready) this.land();
      return { opacity: 1 };
    }
    if (this.hold > 0 && this.target === undefined) {
      this.held += dt;
      this.hold = quiet && dt < HOLD.smoothDt ? this.hold - 1 : HOLD.smoothFrames;
      if (this.held >= HOLD.maxSeconds) this.hold = 0;
      if (this.hold > 0) return { opacity: 1 };
    }
    const step = Math.min(dt, MAX_STEP);
    if (this.target !== undefined && this.wait > 0) this.wait -= dt;
    if (this.target !== undefined && this.wait <= 0) {
      this.opacity = Math.min(1, this.opacity + step / CURTAIN.cover);
      // 다 덮인 첫 프레임은 그대로 그리게 하고(브라우저가 그 화면을 띄운다), 그다음 프레임에 바꾼다.
      if (this.opacity >= 1 && !this.shown) {
        this.shown = true;
        return { opacity: 1 };
      }
      if (this.opacity >= 1) {
        const swap = this.target;
        this.target = undefined;
        this.open = true;
        return { opacity: 1, swap };
      }
    } else if (!this.open) {
      this.opacity = Math.max(0, this.opacity - step / CURTAIN.reveal);
    }
    return { opacity: this.opacity };
  }
}
