import { ORDER_TICKS, type RunLog } from './roomOrder';

/** 한 사람이 달린 거리(ORDER_TICKS마다). 되감아 다시 돌면 덮어쓰고, 확정된 데(lastTick)까지만 읽는다 → 모든 화면에서 같은 값이다. */
export class DistanceBook implements RunLog {
  /** 확정된 마지막 틱. */
  lastTick = 0;
  private at = new Float32Array(1024);
  /** 거기까지 가장 멀리 간 거리. 뒤로 가도 줄지 않는다. 확정된 데까지만 채운다. */
  private top = new Float32Array(1024);

  /** start = 출발 자리의 거리. */
  constructor(start: number) {
    this.at[0] = this.top[0] = start;
  }

  write(tick: number, distance: number): void {
    if (tick % ORDER_TICKS !== 0) return;
    const k = tick / ORDER_TICKS;
    if (k >= this.at.length) {
      this.at = grown(this.at);
      this.top = grown(this.top);
    }
    this.at[k] = distance;
  }

  /** 이 틱까지 확정됐다. */
  settle(tick: number): void {
    const { at, top } = this, last = Math.floor(tick / ORDER_TICKS);
    for (let k = this.lastTick / ORDER_TICKS + 1; k <= last; k++) {
      top[k] = Math.max(top[k - 1]!, at[k]!);
      this.lastTick = k * ORDER_TICKS;
    }
  }

  distanceAt(tick: number): number {
    const t = Math.min(Math.max(0, tick), this.lastTick) / ORDER_TICKS, k = Math.floor(t), a = this.at[k]!;
    return t === k ? a : a + (this.at[k + 1]! - a) * (t - k);
  }

  /** 그 거리를 처음 지난 틱(아직이면 없음). */
  tickAt(distance: number): number | undefined {
    const k = this.reached(distance), a = this.top[k - 1]!, b = this.top[k]!;
    if (k * ORDER_TICKS > this.lastTick) return undefined;
    return k === 0 ? (distance === b ? 0 : undefined) : (k - 1 + (distance - a) / (b - a)) * ORDER_TICKS;
  }

  /** 그 거리에 아직 못 미쳤던 마지막 틱. */
  lastBefore(distance: number): number {
    return Math.max(0, this.reached(distance) - 1) * ORDER_TICKS;
  }

  /** 그 거리에 처음 닿은 칸(아직이면 마지막 칸 다음). */
  private reached(distance: number): number {
    let lo = 0, hi = this.lastTick / ORDER_TICKS + 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (this.top[mid]! >= distance) hi = mid;
      else lo = mid + 1;
    }
    return lo;
  }
}

function grown(old: Float32Array<ArrayBuffer>): Float32Array<ArrayBuffer> {
  const more = new Float32Array(old.length * 2);
  more.set(old);
  return more;
}
