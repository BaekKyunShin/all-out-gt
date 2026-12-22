import { POSE_TICKS } from '../../online/room/poseCodec';
import { TIE_MS } from '../../online/room/race';
import { OVERTAKE } from '../../sim/race/overtake';
import { SIM_STEP } from '../../sim/step';

/**
 * 사람끼리의 순위 · 간격 · 추월(설계 3-5). 화면에 그려진 친구는 마지막 소식에서 이어 간 어림이라(LivePoseBuffer), 그림으로 견주면 나란히 달리는 둘이 서로 자기가 앞이라고 볼 때가 있다.
 * 그래서 모두의 기록이 닿은 가장 늦은 틱에서 달린 거리를 견준다. 어느 화면이나 보낸 표본의 틱(POSE_TICKS의 배수)을 하나도 거르지 않고 견주므로,
 * 기록이 언제 어떻게 묶여 닿았든 모두의 화면에서 같은 순위가 같은 차례로 바뀐다.
 */

const ticks = (seconds: number): number => Math.round(seconds / SIM_STEP);
const TICK_MS = SIM_STEP * 1000;

/** 이만큼(m) 넘게 앞서야 순위가 바뀐다(나란히 달릴 때 깜빡이지 않게). 지금 레이스의 추월과 같다. */
const LEAD = OVERTAKE.hysteresis;
/**
 * 가장 새로운 친구보다 이만큼 넘게 뒤진 사람은 기다리지 않는다(한 사람의 인터넷이 모두의 순위를 세우지 않게).
 * 한계: 소식이 늘 이만큼(1.9초쯤부터) 늦는 친구와의 앞뒤는 결승까지 바뀌지 않는다. 드물고, 그쯤이면 차도 계속 옅어져 있어 그대로 둔다.
 */
const QUIET = ticks(2);
/**
 * 소식이 끊긴 친구도 제 PC에서는 계속 달린다 → 이만큼은 서 있는 차로 치지 않는다. 그 사람과의 앞뒤를 그대로 두고, 친구가 모두 함께 멎었으면
 * (끊긴 것은 내 쪽일 수 있다) 견주기를 멈춘다. 오래 가린 창에서 돌아왔을 때 거슬러 올라가 견주는 한계이기도 하다.
 */
const SILENT = ticks(10);
/** 이보다 오래된 추월은 알리지 않는다(밀린 기록이 한꺼번에 닿았다). */
const LATE = ticks(1);
/** 같은 사람을 다시 앞질러 알리기까지. */
const COOLDOWN = ticks(OVERTAKE.cooldown);

/** 한 사람이 달린 기록(출발 신호부터 센 틱 ↔ 출발선부터 달린 거리 m). */
export interface RunLog {
  /** 기록이 닿은 마지막 틱. */
  readonly lastTick: number;
  /** 마지막 틱 뒤로는 마지막 거리에 머문다. 기록이 하나도 없으면 없음. */
  distanceAt(tick: number): number | undefined;
  /** 그 거리를 처음 지난 틱(모르면 없음). */
  tickAt(distance: number): number | undefined;
}

/** 겨루는 사람. 판이 도는 동안 같은 객체를 두고 값만 바꾼다. */
export interface OrderRunner {
  readonly log: RunLog;
  /** 결승 기록(아직이면 null). */
  ms: number | null;
  /** 달리지 않는 사람(멈춤 `out` · 아직 불러오는 중). 마지막 거리에 서 있다. 방이 알리는 끊김(`lost`)은 넣지 않는다 — 그 사람은 계속 달린다. */
  away: boolean;
}

export class RoomOrder {
  /** 순위 차례(runners의 자리, 1등부터). 처음은 출발 자리 차례다. 같은 배열을 고쳐 쓰니 읽기만 한다. */
  readonly order: number[];
  /** 이번 update에서 내가 앞지른 사람(runners의 자리). 다음 update가 비운다. */
  readonly passed: number[] = [];
  /** 순위를 견준 틱. */
  tick = 0;
  private now = 0;
  private readonly runners: readonly OrderRunner[];
  private readonly me: number;
  private readonly ranks: number[];
  /** order의 앞쪽 몇 명이 결승했나. */
  private finished = 0;
  /** tick에서 달린 거리(소식이 끊겨 모르면 NaN). 친구의 거리는 f32로 오므로 내 것도 f32로 견준다(문턱에서 두 화면이 갈리지 않게). */
  private readonly distance: Float32Array;
  /** 소식이 끊겼다가 이번 틱에 다시 견줘지는 사람. */
  private readonly back: boolean[];
  /** 그 사람을 앞질렀다고 마지막으로 알린 틱. */
  private readonly toldAt: Float64Array;

  /** runners는 출발 자리 차례(`RaceView.runners`), me는 그 안의 내 자리. */
  constructor(runners: readonly OrderRunner[], me: number) {
    const n = runners.length;
    this.runners = runners;
    this.me = me;
    this.order = runners.map((_, i) => i);
    this.ranks = runners.map((_, i) => i + 1);
    this.distance = new Float32Array(n).fill(-Infinity);
    this.back = runners.map(() => false);
    this.toldAt = new Float64Array(n).fill(-Infinity);
  }

  /** 매 프레임. now = 방 시계로 지금까지 돈 틱. hold = 끊긴 것이 내 쪽이다: 친구들이 선 것으로 치지 않게 순위 · 간격을 그대로 둔다. */
  update(now: number, hold = false): void {
    this.passed.length = 0;
    if (hold) return;
    this.now = now;
    const until = this.known(now);
    const from = Math.max(this.tick, now - SILENT);
    for (let t = (Math.floor(from / POSE_TICKS) + 1) * POSE_TICKS; t <= until; t += POSE_TICKS) this.compare(t);
  }

  /** 순위. 같은 기록은 같은 순위다(1 · 2 · 2 · 4). */
  rankOf(i: number): number {
    return this.ranks[i]!;
  }

  /** 선두와의 시간 차(ms, 선두는 0). 출발선을 지나기 전이나 어느 한쪽의 소식이 끊긴 동안은 모를 수 있다. */
  gapMs(i: number): number | undefined {
    const top = this.order[this.ranks[i]! - 1]!;
    return this.ranks[i] === 1 ? 0 : this.gap(this.order[0]!, top);
  }

  /**
   * 나와의 시간 차(ms, 앞뒤를 가리지 않는다). 내 자리이거나 모르면 없음. 순위표와 이름표에 쓴다.
   * 사이에 낀 사람보다 작지 않게 한다: 앞의 둘이 막 자리를 바꿨으면, 뒤처진 사람이 내가 선 자리는 더 일찍 지났다.
   */
  apartMs(i: number): number | undefined {
    const { me, order } = this;
    if (i === me) return undefined;
    const at = order.indexOf(i), mine = order.indexOf(me), step = at < mine ? -1 : 1;
    let most = 0, last: number | undefined;
    for (let k = mine; k !== at; ) {
      const other = order[(k += step)]!;
      last = step < 0 ? this.gap(other, me) : this.gap(me, other);
      most = Math.max(most, last ?? 0);
    }
    return last === undefined ? undefined : most;
  }

  /** 바로 앞사람과의 시간 차(ms). 앞사람이 없으면(선두) 없음, 같은 기록이면 0. */
  aheadGapMs(i: number): number | undefined {
    const at = this.order.indexOf(i);
    if (at === 0) return undefined;
    return this.order[this.ranks[i]! - 1] === i ? this.gap(this.order[at - 1]!, i) : 0;
  }

  /** 모두의 기록이 있는 마지막 틱. */
  private known(now: number): number {
    const { runners, me } = this;
    let newest = -Infinity;
    for (let i = 0; i < runners.length; i++) {
      if (i !== me && this.awaited(i)) newest = Math.max(newest, runners[i]!.log.lastTick);
    }
    // 지금 시각이 아니라 가장 새로운 친구와 견준다: 내 화면이 멎었다 돌아온 순간에는 모두의 기록이 똑같이 밀려 있다
    const oldest = Math.max(newest - QUIET, now - SILENT);
    let until = now;
    for (let i = 0; i < runners.length; i++) {
      const { lastTick } = runners[i]!.log;
      if (this.awaited(i) && lastTick >= oldest) until = Math.min(until, lastTick);
    }
    return until;
  }

  private awaited(i: number): boolean {
    const r = this.runners[i]!;
    return r.ms === null && !r.away;
  }

  private compare(t: number): void {
    const { runners, distance, now } = this;
    this.tick = t;
    for (let i = 0; i < runners.length; i++) {
      const { log } = runners[i]!;
      const unknown = this.awaited(i) && log.lastTick < t && log.lastTick >= now - SILENT;
      this.back[i] = !unknown && Number.isNaN(distance[i]);
      distance[i] = unknown ? NaN : (log.distanceAt(t) ?? -Infinity);
    }
    this.placeFinished(t);
    this.settle();
    this.rank();
  }

  /**
   * 결승한 사람을 기록 순의 제자리로. 기록이 닿은 때가 아니라 견주는 틱이 그 기록을 지난 때에 한다 —
   * 그래야 조금 먼저 들어온 친구의 기록이 늦게 닿을 때 「1등」이라고 했다가 물리지 않는다.
   */
  private placeFinished(t: number): void {
    const { order, runners } = this;
    this.finished = 0; // 방이 기록을 고쳐 줄 수도 있어 매번 처음부터 본다
    for (let k = 0; k < order.length; k++) {
      const i = order[k]!, { ms } = runners[i]!;
      if (ms === null || ms > t * TICK_MS) continue;
      let at = this.finished++;
      for (let j = k; j > at; j--) order[j] = order[j - 1]!;
      for (; at > 0 && runners[order[at - 1]!]!.ms! > ms; at--) order[at] = order[at - 1]!;
      order[at] = i;
    }
  }

  /**
   * 넉넉히 앞선 사람을 위로. 둘씩 따로 기억하면 셋이 물고 물릴 때 「A > B > C > A」가 되므로, 한 줄을 두고 자리만 바꾼다.
   * 위에서부터 한 사람씩, 처음으로 1m 넘게 앞선 사람의 위로 올린다. 사이에 낀 사람은 그 아래 사람을 1m 넘게 앞서지 못했으니 함께 지나친다.
   */
  private settle(): void {
    const { order, distance, finished } = this;
    for (let k = finished + 1; k < order.length; k++) {
      const i = order[k]!;
      let at = finished;
      // 모르는 거리(NaN)와는 어느 쪽도 앞서지 않는다
      while (at < k && !(distance[i]! - distance[order[at]!]! > LEAD)) at++;
      for (let j = k; j > at; j--) {
        order[j] = order[j - 1]!;
        if (i === this.me) this.tell(order[j]!);
      }
      order[at] = i;
    }
  }

  /** 앞질렀다고 알린다. 서 있거나 소식이 끊긴 사람을 지나간 것(화면에 없는 차다)과, 돌아와 보니 그사이 앞질러 있던 것은 알리지 않는다. */
  private tell(i: number): void {
    const { tick, toldAt } = this;
    if (this.back[i] || this.runners[i]!.log.lastTick < tick || this.now - tick > LATE || tick - toldAt[i]! < COOLDOWN) return;
    toldAt[i] = tick;
    this.passed.push(i);
  }

  /** 방의 결과표(`race.ts`)와 같은 법: 바로 앞사람이 아니라 그 순위의 첫 사람과 견준다. */
  private rank(): void {
    const { order, runners, ranks } = this;
    let top = 0;
    for (let k = 0; k < order.length; k++) {
      if (k >= this.finished || runners[order[k]!]!.ms! - runners[order[top]!]!.ms! > TIE_MS) top = k;
      ranks[order[k]!] = top + 1;
    }
  }

  private gap(front: number, rear: number): number | undefined {
    if (this.order.indexOf(rear) < this.finished) return this.runners[rear]!.ms! - this.runners[front]!.ms!;
    const d = this.distance[rear]!;
    if (!(d >= 0)) return undefined;
    // 앞섰어도 1m 안이라 순위는 그대로다
    if (this.distance[front]! <= d) return 0;
    const passed = this.runners[front]!.log.tickAt(d);
    return passed === undefined ? undefined : (this.tick - passed) * TICK_MS;
  }
}
