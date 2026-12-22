import { angleDelta } from '../../core/math';
import { POSE_RECOVERED, type PoseSample } from '../../online/room/poseCodec';
import { createGhostPose, motionLerp, type GhostPose } from '../../sim/race/motionLerp';
import { MARK_M, SIM_STEP } from '../../sim/step';

/**
 * 친구 차 한 대의 받은 자세: 표본(초당 15개)을 모아 어느 틱의 자세든 이어 낸다. 틱은 방 시계의 틱(출발 신호 = 0)이고 소수여도 된다.
 * 그릴 때는 지금보다 조금 지난 틱(PlayoutDelay)을 묻고, 순위와 간격은 distanceAt · tickAt으로 견준다.
 * 새 표본이 와서 그리던 자리가 달라져도 화면의 차는 튀지 않는다: 조금이면 서서히 옮기고, 크면 옅어졌다가 제자리에서 나타난다.
 */

/** 마지막 표본 뒤로 그대로 이어 가는 틱(0.5초)과, 그 뒤 옅어지는 틱(0.5초). 더 비면 다음 표본과 잇지 않는다. */
const HOLD = 60, FADE = 60;
/** 자리를 건너뛸 때: 떠나며 옅어지는 틱과 나타나는 틱. */
const LEAVE = 8, APPEAR = 30;
/** 이어 가는 동안 돌던 몫이 잦아드는 시간(틱). 굽이는 곧 끝나므로 돌던 대로 두면 제자리에서 돈다. */
const TURN = 36;
/** 이웃한 두 구간의 빠르기가 이만큼(틱마다 m · rad — 제동과 조향으로 낼 수 있는 것의 곱절) 넘게 다르면 부딪힌 것이라, 달라지던 기세를 잇지 않는다. */
const CRASH = 0.03;
/** 어긋난 자리를 메우는 시간(틱 — 0.5초면 열에 아홉을 메운다). 이보다 크게 어긋나면 미끄러져 보이므로 건너뛴다(m · rad). */
const SETTLE = 15, SLIDE_M = 3, SLIDE_RAD = 0.6;
/** 표본을 남기는 틱(20초). 그보다 앞은 10m마다 지난 틱만 남는다. */
const KEEP = 20 / SIM_STEP;
/** 방 시계보다 이만큼(2초) 넘게 앞선 틱은 깨졌거나 지어낸 값이다. 두 PC의 시각 어긋남은 봐준다. */
const AHEAD = 2 / SIM_STEP;

interface Knot extends PoseSample {
  /** 앞 표본과 잇지 않는다(복귀했거나 오래 비었다). */
  cut: boolean;
  /** 여기까지 가장 멀리 간 거리. 뒤로 가도 줄지 않는다. */
  top: number;
}

/** 곡선으로 잇는 값: 표본 사이가 67ms라 곧게 이으면 굽이에서 2cm씩 떨린다. */
const CURVED = ['x', 'y', 'z', 'yaw'] as const;
type Curved = (typeof CURVED)[number];
/** 어긋나면 서서히 메우는 값. */
const SOFT = [...CURVED, 'nx', 'nz', 'bodyPitch', 'bodyRoll', 'steer'] as const;
type Soft = (typeof SOFT)[number];

/** a에서 b로 바뀐 만큼. 방향은 가까운 쪽으로 돈다. */
const gap = (a: Pick<GhostPose, Soft>, b: Pick<GhostPose, Soft>, key: Soft): number => (key === 'yaw' ? angleDelta(a.yaw, b.yaw) : b[key] - a[key]);
const rate = (a: Knot, b: Knot, key: Curved): number => gap(a.frame, b.frame, key) / (b.tick - a.tick);
/** 두 표본 사이에서 그 거리를 지난 틱(b에서 처음 닿는 거리일 때만). */
const crossing = (a: Knot, b: Knot, distance: number): number => a.tick + ((b.tick - a.tick) * (distance - a.distance)) / (b.distance - a.distance);
const clamp01 = (v: number): number => (v > 0 ? Math.min(1, v) : 0);

export class LivePoseBuffer {
  /** 틱 오름차순. */
  private readonly knots: Knot[] = [];
  /** marks[k] = (firstMark + k) × 10m를 처음 지난 틱. */
  private readonly marks: number[] = [];
  private firstMark = 0;
  /** 마지막으로 그린 틱. 그 순간의 모습이 새 표본 앞뒤로 이어지게 한다. */
  private drawn: number | null = null;
  /**
   * 표본을 넣은 순간(at)에 그리던 모습을 그 뒤의 모습에 잇는다. fade = 그때의 불투명도.
   * off · drift = 메울 차이와 그 차이가 벌어지던 빠르기(틱마다) — 자리만 이으면 되살아나는 순간 옆으로 툭 꺾인다.
   * leaving이면 메우지 않고, 가던 길(from에서 한 틱에 to까지)로 사라진 뒤 제자리에 나타난다.
   */
  private readonly seam = { at: 0, fade: 1, leaving: false, off: createGhostPose(), drift: createGhostPose(), from: createGhostPose(), to: createGhostPose() };
  /** push가 쓰는 자리: 새 표본으로 낸 그 순간과 한 틱 뒤의 자세. */
  private readonly fresh = createGhostPose();
  private readonly next = createGhostPose();

  /** 받은 것 가운데 가장 새 틱(없으면 -Infinity). */
  get lastTick(): number {
    return this.knots.at(-1)?.tick ?? -Infinity;
  }

  /**
   * 받은 표본을 넣는다. now = 지금 방 시계의 틱. 순서가 뒤바뀌거나 두 번 와도 된다.
   * 판을 지을 때 출발 자리의 표본을 0틱으로 하나 넣어 두면(now도 0), 친구의 첫 표본이 올 때까지 거기 서 있고 끝내 오지 않으면 옅어진다.
   */
  push(samples: readonly PoseSample[], now: number): void {
    const at = this.drawn;
    const fade = at === null ? 0 : this.fadeOf(at);
    if (at !== null && fade > 0) {
      const { from, to } = this.seam;
      this.show(at, this.fresh); // show가 옛 from을 읽으므로 to까지 낸 뒤에 옮긴다
      this.show(at + 1, to);
      Object.assign(from, this.fresh);
    }
    for (const s of samples) if (s.tick <= now + AHEAD) this.insert(s);
    this.trim();
    if (at !== null) this.join(at, fade);
  }

  /** 그 틱의 자세. 그린 것으로 치므로 그릴 틱만 묻는다. 받은 것이 없으면 out 그대로다. */
  poseAt(tick: number, out: GhostPose): GhostPose {
    this.drawn = tick;
    return this.show(tick, out);
  }

  /** 그 틱의 불투명도(0~1). poseAt과 같은 틱을 묻는다(보이지 않아 자세를 묻지 않는 동안에도). */
  fadeAt(tick: number): number {
    this.drawn = tick;
    return this.fadeOf(tick);
  }

  /** 그 틱에 달린 거리. 표본이 있는 틱에서는 받은 값 그대로이고, 첫 표본 앞과 마지막 표본 뒤에서는 그 거리에 머문다. 받은 것이 없으면 NaN. */
  distanceAt(tick: number): number {
    const j = this.below('tick', tick);
    const a = this.knots[j - 1], b = this.knots[j];
    if (!b) return a?.distance ?? NaN;
    if (!a || b.tick === tick) return b.distance;
    return a.distance + (b.distance - a.distance) * ((tick - a.tick) / (b.tick - a.tick));
  }

  /** 그 거리를 처음 지난 틱. 아직 닿지 않았거나 첫 표본보다 뒤쪽이면 undefined. */
  tickAt(distance: number): number | undefined {
    const j = this.below('top', distance);
    const a = this.knots[j - 1], b = this.knots[j];
    if (!b) return undefined;
    if (a) return crossing(a, b, distance);
    if (distance === b.top) return b.tick;
    // 표본을 버린 구간: 10m 표지 사이를 곧게 잇는다
    const m = Math.floor(distance / MARK_M);
    const from = this.marks[m - this.firstMark];
    if (from === undefined) return undefined;
    const end = Math.min(b.top, (m + 1) * MARK_M);
    const to = end === b.top ? b.tick : this.marks[m + 1 - this.firstMark]!;
    return from + ((to - from) * (distance - m * MARK_M)) / (end - m * MARK_M);
  }

  // ── 표본 담기 ──

  private insert({ tick, frame, distance, flags }: PoseSample): void {
    const { knots } = this;
    const j = this.below('tick', tick);
    if (knots[j]?.tick === tick || (j === 0 && knots.length > 0)) return;
    knots.splice(j, 0, { tick, frame, distance, flags, cut: false, top: distance });
    for (let i = j; i < knots.length; i++) this.link(i);
  }

  /** 앞 표본과의 사이를 다시 본다. */
  private link(i: number): void {
    const a = this.knots[i - 1], b = this.knots[i]!;
    if (!a) {
      this.firstMark = Math.ceil(b.top / MARK_M);
      if (this.firstMark * MARK_M === b.top) this.marks[0] = b.tick;
      return;
    }
    b.cut = (b.flags & POSE_RECOVERED) !== 0 || b.tick - a.tick > HOLD + FADE;
    b.top = Math.max(a.top, b.distance);
    for (let m = Math.floor(a.top / MARK_M) + 1; m * MARK_M <= b.top; m++) this.marks[m - this.firstMark] = crossing(a, b, m * MARK_M);
  }

  /** 20초보다 오래된 것을 버린다. 바로 앞 하나는 남긴다: 오래 끊겼다 돌아온 표본이 첫 표본처럼 보이지 않게. */
  private trim(): void {
    const { knots } = this;
    let old = 0;
    while (knots.length > old + 1 && knots[old + 1]!.tick < this.lastTick - KEEP) old++;
    if (old > 0) knots.splice(0, old);
  }

  /** key가 v보다 작은 표본의 수. */
  private below(key: 'tick' | 'top', v: number): number {
    let lo = 0, hi = this.knots.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (this.knots[mid]![key] < v) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  // ── 그리는 모습: 표본이 말하는 자리에, 그리던 모습에서 이어지게 ──

  /** 그리던 모습(seam의 from · to)과 새 표본이 말하는 모습의 차이를 적어 둔다. */
  private join(at: number, fade: number): void {
    const { seam, fresh, next } = this;
    const { off, drift, from, to } = seam;
    seam.at = at;
    seam.fade = fade;
    seam.leaving = false;
    this.place(at, fresh);
    this.place(at + 1, next);
    for (const key of SOFT) {
      off[key] = fade > 0 ? gap(fresh, from, key) : 0; // 보이지 않던 차는 처음부터 제자리에
      drift[key] = fade > 0 ? gap(next, to, key) - off[key] : 0;
    }
    if (fade === 0) return;
    const far = (key: Curved): number => off[key] + (drift[key] * SETTLE) / 2; // 메우다가 가장 벌어질 때의 크기쯤
    seam.leaving = Math.hypot(far('x'), far('y'), far('z')) > SLIDE_M || Math.abs(far('yaw')) > SLIDE_RAD || this.shade(at) < fade;
  }

  private show(tick: number, out: GhostPose): GhostPose {
    const { at, leaving, off, drift, from, to } = this.seam;
    const since = Math.max(0, tick - at);
    if (leaving && since < LEAVE) return motionLerp(from, to, since, out);
    this.place(tick, out);
    if (leaving || since > 10 * SETTLE) return out;
    const left = Math.exp(-since / SETTLE);
    for (const key of SOFT) out[key] += (off[key] + (drift[key] + off[key] / SETTLE) * since) * left;
    out.ny = Math.sqrt(Math.max(0, 1 - out.nx * out.nx - out.nz * out.nz));
    return out;
  }

  private fadeOf(tick: number): number {
    const { at, fade, leaving } = this.seam;
    const since = Math.max(0, tick - at);
    if (leaving && since < LEAVE) return fade * (1 - since / LEAVE);
    return Math.min(this.shade(tick), leaving ? (since - LEAVE) / APPEAR : fade + since / APPEAR);
  }

  // ── 표본만으로 낸 모습 ──

  private place(tick: number, out: GhostPose): GhostPose {
    const j = this.below('tick', tick);
    const a = this.knots[j - 1], b = this.knots[j];
    if (!a) return b ? motionLerp(b.frame, b.frame, 0, out) : out;
    if (!b || b.cut) return this.coast(j - 1, tick, out);
    const span = b.tick - a.tick, u = (tick - a.tick) / span, v = 1 - u;
    motionLerp(a.frame, b.frame, u, out);
    for (const key of CURVED) {
      out[key] = a.frame[key] + gap(a.frame, b.frame, key) * u * u * (3 - 2 * u) + span * u * v * (this.slope(j - 1, key) * v - this.slope(j, key) * u);
    }
    return out;
  }

  /** i번째 표본에서 끊긴 뒤: 가던 빠르기로, 돌던 몫만 잦아들며 이어 간다. */
  private coast(i: number, tick: number, out: GhostPose): GhostPose {
    const a = this.knots[i]!;
    const t = Math.min(tick - a.tick, HOLD + FADE);
    const vx = this.slope(i, 'x'), vz = this.slope(i, 'z'), all = this.slope(i, 'yaw') * TURN;
    const turned = all * (1 - Math.exp(-t / TURN));
    // 지나온 길의 평균 방향. 0.5초 뒤의 자리가 곧게 이으면 5m, 이렇게 이으면 3m 안이다(실제 주행의 95%)
    const mean = all - (turned * TURN) / t;
    const cos = Math.cos(mean), sin = Math.sin(mean);
    motionLerp(a.frame, a.frame, 0, out);
    out.x += (vx * cos + vz * sin) * t;
    out.z += (vz * cos - vx * sin) * t;
    out.y += this.slope(i, 'y') * t;
    out.yaw += turned;
    return out;
  }

  /** i번째 표본을 지나는 순간의 변화(틱마다). */
  private slope(i: number, key: Curved): number {
    const { knots } = this;
    const a = knots[i]!, p = a.cut ? undefined : knots[i - 1], n = knots[i + 1]?.cut ? undefined : knots[i + 1];
    if (p && n) {
      const l = a.tick - p.tick, r = n.tick - a.tick; // 가까운 쪽을 더 믿는다
      return (rate(p, a, key) * r + rate(a, n, key) * l) / (l + r);
    }
    if (n) return rate(a, n, key);
    if (p) {
      const last = rate(p, a, key), q = p.cut ? undefined : knots[i - 2];
      const bend = q ? last - rate(q, p, key) : 0;
      return q && Math.abs(bend) < CRASH ? last + (bend * (a.tick - p.tick)) / (a.tick - q.tick) : last;
    }
    const step = a.frame.speed * SIM_STEP;
    return key === 'x' ? Math.sin(a.frame.yaw) * step : key === 'z' ? Math.cos(a.frame.yaw) * step : 0;
  }

  private shade(tick: number): number {
    const { knots } = this;
    const j = this.below('tick', tick);
    const a = knots[j - 1], b = knots[j];
    if (!a) return b ? 1 : 0;
    let shade = b && !b.cut ? 1 : clamp01((a.tick + HOLD + FADE - tick) / FADE);
    if (b?.cut) shade = Math.min(shade, (b.tick - tick) / LEAVE);
    for (let i = j - 1; i > 0 && tick - knots[i]!.tick < APPEAR; i--) if (knots[i]!.cut) shade = Math.min(shade, (tick - knots[i]!.tick) / APPEAR);
    return shade;
  }
}
