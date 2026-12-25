/**
 * 레이스 설정에서 고른 시간대·날씨를 배경에 옮기는 차례(순수 로직). 고르는 즉시 그 값에 쓸 것(하늘 사진·산의 빛)을 받기 시작하고,
 * 고르기가 delay초 멈추고 받기도 끝난 뒤에 한 번 내보낸다 → 장면은 한 프레임에 다 바뀐다.
 * 받기 전에 내보내면 먼저 바뀐 것(눈·안개)과 뒤늦게 온 것(산의 빛)이 섞인 엉뚱한 장면이 끼어, 한 번 고른 것이 두 번 바뀐다.
 */
export class ReadyPreview<T> {
  private readonly delay: number;
  private readonly maxWait: number;
  private readonly prepare: (value: T) => Promise<unknown>;
  private next?: { value: T; ready: boolean };
  private waited = 0;

  /** maxWait = 이만큼(초) 기다려도 다 오지 않으면 온 것으로 바꾼다. */
  constructor(o: { delay: number; maxWait: number }, prepare: (value: T) => Promise<unknown>) {
    this.delay = o.delay;
    this.maxWait = o.maxWait;
    this.prepare = prepare;
  }

  /** 고른 값을 아직 내보내지 않았다. */
  get pending(): boolean {
    return this.next !== undefined;
  }

  push(value: T): void {
    const mine: { value: T; ready: boolean } = { value, ready: false };
    this.next = mine;
    this.waited = 0;
    const done = (): void => void (mine.ready = true);
    this.prepare(value).then(done, done);
  }

  cancel(): void {
    this.next = undefined;
  }

  /** 기다리던 값을 꺼낸다(서킷을 바꾸는 김에 함께 적용할 때). */
  take(): T | undefined {
    const v = this.next?.value;
    this.next = undefined;
    return v;
  }

  /** dt초 진행. 이번에 바꿀 값이 있으면 돌려준다. */
  update(dt: number): T | undefined {
    if (!this.next) return undefined;
    this.waited += dt;
    // 프레임 시간을 더한 값이라 끝자리가 조금 모자랄 수 있다.
    if (this.waited < this.delay - 1e-6 || (!this.next.ready && this.waited < this.maxWait)) return undefined;
    return this.take();
  }
}
