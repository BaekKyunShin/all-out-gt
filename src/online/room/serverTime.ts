/**
 * 방의 시각 맞추기(설계 3-4). 출발 신호와 경기 시각이 모두 서버 시각 한 점에서 나오므로, 내 시계와의 차이를 재서 now()로 읽는다.
 * 묻고 답한 표본마다 「방은 왕복의 한가운데에 답했다」고 본다. 틀려도 왕복의 절반을 넘지 못하므로 왕복이 짧을수록 믿을 만하다.
 * 다시 이어도 알던 값은 버리지 않는다: 두 시계의 차이는 길과 상관없고, 이은 직후의 표본은 여는 데 걸린 시간까지 들어 있어 몇 초씩 틀릴 수 있다.
 */

/** 두 PC의 시계가 벌어지는 빠르기(1초에 0.1ms까지). 표본은 묵을수록 이만큼씩 덜 믿는다. */
const DRIFT = 1e-4;
/** 달리는 동안 따라가는 빠르기(1ms에 0.005ms = 초당 5ms). 시속 300km의 차가 초당 0.4m 어긋나는 정도라 눈에 띄지 않는다. */
const SLEW = 0.005;
/**
 * 이보다 크게 다르면 재는 오차가 아니라 시계가 옮겨간 것이다(잠들었다 깬 노트북은 performance.now가 서 있던 만큼 뒤처진다).
 * 천천히 따라가면 판이 끝날 때까지 틀린 시각으로 달리므로 달리는 중에도 바로 맞춘다.
 */
const MOVED_MS = 1000;
/** 벽시계가 내 시계보다 한 번에 이만큼 더 갔으면 잠들었다 깬 것으로 본다. 달리는 동안에는 프레임마다 읽으므로 두 시계의 빠르기가 달라 벌어진 몫은 여기에 닿지 않는다. */
const SLEPT_MS = 500;
/**
 * 깬 뒤 첫 답으로 맞춘 때부터 이만큼은 더 나은 답이 오는 대로 바로 맞춘다: 믿던 표본을 버렸으므로, 첫 답의 한쪽만 느렸으면 0.5초도 넘게 틀린다.
 * 천천히 따라가면 2분 넘게 남들과 어긋나고, 0.5초 넘게 이르면 AI에 닿은 줄도 방이 받지 않는다(ledger.ts의 EARLY_MS). 자는 동안 조작 없이 달린 직후라 잠깐 서거나 건너뛰는 편이 낫다.
 * 클라이언트가 깬 뒤 1초 간격으로 다섯 번 묻는 동안이다(client.ts의 ASKS).
 */
const SETTLE_MS = 5000;

export class ServerTime {
  /** 달리는 판의 출발 신호(서버 시각, 판이 없으면 null). 이때부터는 바뀐 값을 천천히만 따라간다 — 화면 속 차가 튀지 않게. */
  goAt: number | null = null;
  private readonly clock: () => number;
  private readonly wall: () => number;
  private readonly woke: () => void;
  /** 가장 믿는 표본: 방의 시각 − 내 시계, 그 값이 틀릴 수 있는 폭, 잰 때(내 시계). */
  private best = { shift: -Infinity, reach: Infinity, at: 0 };
  /** 지금 쓰는 차이(best.shift를 따라간다)와 마지막으로 옮긴 때(내 시계). */
  private shift = -Infinity;
  private movedAt = 0;
  private last = -Infinity;
  /** 벽시계 − 내 시계(마지막으로 읽은 때). */
  private apart = Infinity;
  /** 잠들었다 깬 때(내 시계). 다시 재면 null. */
  private wokeAt: number | null = null;
  /** 이때(내 시계)까지 물은 답은 바로 따른다. */
  private settleBy = -Infinity;

  /**
   * clock에는 Date.now가 아니라 performance.now를 넣는다: Date.now는 OS가 시각을 맞추거나 사람이 고치면 앞뒤로 튀고,
   * 그 순간 차도 튄다(앞으로 튄 시각을 한 번 읽으면 되돌릴 수도 없다). performance.now는 튀지 않고 1ms보다 잘게 잰다.
   * 잠든 동안 서 있는 브라우저가 있는 것이 흠이라, 벽시계(wall = Date.now)와 견줘 잔 것을 알아낸다: 잔 만큼 이른 시각으로 달리면 그만큼 빨리
   * 들어온 것으로 적힌다. 벽시계로 셈하지는 않고(사람이 고친 것일 수도 있다) 다시 잴 때까지 시각을 세워 둔다. woke = 그때 부른다: 곧바로 재어 달라.
   */
  constructor(clock: () => number, wall: () => number = clock, woke: () => void = () => {}) {
    this.clock = clock;
    this.wall = wall;
    this.woke = woke;
  }

  /** 지금 서버 시각(ms). 거꾸로 가지 않는다. 아직 모르면 -Infinity(어떤 출발 신호도 지나지 않은 때). */
  now(): number {
    const at = this.read();
    if (this.wokeAt !== null) return this.last;
    this.follow(at);
    this.last = Math.max(this.last, at + this.shift);
    return this.last;
  }

  /** 잠들었다 깨어 아직 다시 재지 못했다(now()가 서 있다). */
  get held(): boolean {
    this.read();
    return this.wokeAt !== null;
  }

  /** 답을 받은 바로 그때 부른다. sent = 물은 때(내 시계), server = 방이 답한 시각. */
  take(sent: number, server: number): void {
    const at = this.read();
    const reach = (at - sent) / 2;
    if (!(reach >= 0) || !Number.isFinite(server)) return;
    if (this.wokeAt !== null) {
      if (sent < this.wokeAt) return; // 자기 전에 물었다: 잔 동안이 왕복에서 빠져, 틀렸는데도 정확해 보인다
      this.wokeAt = null;
      this.shift = server - (sent + at) / 2; // 천천히 따라가지 않는다
      this.best = { shift: this.shift, reach, at };
      this.movedAt = at;
      this.settleBy = at + SETTLE_MS;
      return;
    }
    this.follow(at); // 여태 지난 시간의 몫을 새 값에 쓰지 않게
    const { best } = this;
    const shift = server - (sent + at) / 2;
    const worn = best.reach + (at - best.at) * DRIFT;
    // 둘이 함께 맞을 수 없으면 그사이 어느 시계가 옮겨간 것이라 새것이 맞다(1은 방의 시계가 정수 ms인 몫)
    const moved = Math.abs(shift - best.shift) > reach + worn + 1;
    if (!moved && reach > worn) return;
    this.best = { shift, reach, at };
    if (sent < this.settleBy) this.shift = shift;
  }

  /** 내 시계를 읽으며, 그사이 잤는지 본다. */
  private read(): number {
    const at = this.clock(), apart = this.wall() - at, slept = apart - this.apart > SLEPT_MS;
    this.apart = apart;
    if (slept) {
      this.wokeAt = at;
      this.woke();
    }
    return at;
  }

  private follow(at: number): void {
    const gap = this.best.shift - this.shift;
    const step = Math.max(0, at - this.movedAt) * SLEW;
    const running = this.goAt !== null && at + this.shift >= this.goAt;
    const slow = running && Math.abs(gap) > step && Math.abs(gap) <= MOVED_MS;
    this.shift = slow ? this.shift + Math.sign(gap) * step : this.best.shift;
    this.movedAt = at;
  }
}
