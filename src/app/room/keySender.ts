import type { Batch, Line, Mark, Sheet } from '../../online/room/sheet';

/** 보내는 박자(틱). 가까이에 남이 있으면 자주: 늦게 알수록 부딪힌 자리가 많이 고쳐진다. */
const NEAR = 12, FAR = 24;
/** 사람이 많으면(CROWD명부터) 조금 늦춘다: 방의 하루 몫은 메시지 수로 센다. */
const CROWD = 5, NEAR_CROWD = 18;
/** 키가 바뀌면 바로 보내되 앞의 것과 이만큼은 띄운다. */
const GAP = 6;

/** 내 조작을 방에 보낸다. 방이 받았다고 되돌려 준 데(cov)부터 모두 다시 실으므로, 잃거나 버려져도 다음 것이 메운다. */
export class KeySender {
  private readonly send: (batch: Batch) => boolean;
  private readonly near: number;
  private sentAt = -Infinity;
  /** 보낸 줄의 수. */
  private sent = 0;
  private mark: Mark | null = null;

  /** send = 끊겼거나 밀렸으면 false. */
  constructor(send: (batch: Batch) => boolean, runners: number) {
    this.send = send;
    this.near = runners < CROWD ? NEAR : NEAR_CROWD;
  }

  /** 프레임마다 한 번. tick = 지금까지 돈 틱, close = 가까이에 남이 있다, now = 기다리지 않는다(그만둘 때). */
  flush(tick: number, mine: readonly Line[], sheet: Sheet, mark: Mark | null, close: boolean, now = false): void {
    const { cov, assists } = sheet, since = tick - this.sentAt;
    this.mark = mark ?? this.mark;
    if (cov === Infinity || tick <= cov) return;
    if (!now && since < (mine.length > this.sent ? GAP : close ? this.near : FAR)) return;
    let end = mine.length;
    while (end > 0 && mine[end - 1]!.tick >= tick) end--; // 틱을 다 돌고 적은 「끝」은 다음 틱의 것이다
    let k = end;
    while (k > 0 && mine[k - 1]!.tick >= cov) k--;
    if (!this.send({ from: cov, cov: tick, assists, mark: this.mark, lines: mine.slice(k, end) })) return;
    this.sentAt = tick;
    this.sent = end;
    this.mark = null;
  }
}
