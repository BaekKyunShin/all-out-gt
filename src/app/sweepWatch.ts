/** 버린 지 이만큼(초) 지나도 남아 있으면 청소가 끊긴 것이다(제대로 도는 사파리는 30초마다 치운다). */
const LATE = 35;
/** 한꺼번에 만드는 빈 배열: 수와 하나의 크기(바이트). 지금 쓰는 메모리보다 많아야 엔진이 바로 청소한다. */
const COUNT = 4;
const EMPTY = 2 ** 31 - 8;

export interface SweepWatchOptions {
  /** 시험용: 치워졌는지 보는 것. */
  weak?: (o: object) => { deref(): object | undefined };
  /** 시험용: 큰 빈 배열들을 한꺼번에 만들었다 버리는 일. */
  litter?: () => void;
}

/**
 * 사파리의 청소(전체 GC)가 끊긴 것을 알아채 다시 돌린다.
 *
 * 사파리는 전체 청소를 「지난번에 치운 비율」로 예약한다. 만들 때는 작다가 나중에 커진 메모리(만든 뒤 크기를 정하는 캔버스 — 간판 그림 등)는 청소할 때에야
 * 세어져, 그때 치운 것보다 많으면 청소 뒤가 더 커 보인다 → 비율이 0이라 다음 청소를 예약하지 않고, 페이지를 닫을 때까지 돌지 않는다(2026-12-27, 진짜
 * 사파리 27: 서킷을 바꿀 때마다 버린 장면이 쌓여 30분 만에 2.5GB가 12GB가 됐다. 작은 캔버스 여섯을 나중에 키우면 그대로 재현된다).
 *
 * 새로 만든 양이 크면 엔진은 예약과 상관없이 그 자리에서 청소하고, 그러면 예약도 되살아난다. 만지지 않은 빈 배열은 실제 메모리를 쓰지 않는다(1ms 아래).
 * 한 작업 안에서 한꺼번에 만들어야 한다: 나눠 만들면 그사이 작은 청소(0.15초마다)가 센 것을 지운다. 미리 자주 하지 않는 까닭: 청소가 몇 초마다로 잦아진다.
 */
export class SweepWatch {
  private readonly weak: NonNullable<SweepWatchOptions['weak']>;
  private readonly litter: () => void;
  /** 버린 것들, 오래된 것부터. */
  private left: { ref: { deref(): object | undefined }; since: number }[] = [];

  constructor({ weak = (o) => new WeakRef(o), litter = makeLitter }: SweepWatchOptions = {}) {
    this.weak = weak;
    this.litter = litter;
  }

  /**
   * 장면 o를 버린다(이제 아무도 쥐고 있지 않아야 한다. now = 초). 앞서 버린 것이 아직 남아 있으면 치우게 한다.
   * 가림막 아래에서 부른다: 밀린 것을 치우느라 화면이 0.3초쯤 멈춘다.
   */
  drop(o: object, now: number): void {
    this.left = this.left.filter(({ ref }) => ref.deref());
    if (this.left[0] && now - this.left[0].since > LATE) this.litter();
    this.left.push({ ref: this.weak(o), since: now });
  }
}

function makeLitter(): void {
  const held: ArrayBuffer[] = [];
  try {
    while (held.length < COUNT) held.push(new ArrayBuffer(EMPTY));
  } catch {
    // 이만큼 만들 수 없으면 할 수 있는 것이 없다
  }
  held.length = 0;
}
