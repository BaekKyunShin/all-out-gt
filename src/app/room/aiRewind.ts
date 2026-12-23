import type { AiHit, Sight } from '../../online/room/aiEntry';
import type { LedgerLine as Line } from '../../online/room/ledger';
import { DMath } from '../../sim/math/detMath';
import { SIM_HZ, SIM_STEP } from '../../sim/step';
import { createTrackQuery, type Track } from '../../sim/track/track';
import type { VehicleParams } from '../../sim/vehicle/types';
import { Vehicle } from '../../sim/vehicle/vehicle';
import type { AiRun } from './aiRun';

/** 사람의 자리는 이만큼(틱, 0.25초) 묵혀서 AI에게 보인다: 대개는 그 안에 모두에게 닿아 되감을 일이 없다. AI는 그동안 그 빠르기로 달렸다고 친다. */
export const SIGHT_LAG = 0.25 * SIM_HZ;
/** 다음 자리가 오지 않으면 이만큼(틱, 1초) 더 본 뒤에 없는 것으로 친다. */
const SIGHT_LIFE = SIM_HZ;
/** 스냅숏: 요즘(RECENT틱)은 촘촘히, 그 앞은 드문드문 끝까지 둔다(끊겼다 돌아온 사람은 옛 틱부터 다시 돈다). */
const SAVE = 12, RECENT = 4 * SIM_HZ, SPARSE = 5 * SIM_HZ;

/** 이때(틱, 10분)까지 못 들어온 AI는 완주하지 못한 것이다. */
const NEVER = 600 * SIM_HZ;

/** 넣는 차례: 틱 · 사람 · AI. 이 셋이 같은 줄은 하나뿐이다 → 어느 PC에 어떤 차례로 닿든 같은 순서로 들어간다. */
export const lineOrder = (a: Line, b: Line): number => a.tick - b.tick || a.runner - b.runner || (a.ai ?? -1) - (b.ai ?? -1);

/** 사람의 자리를 길 위의 자리로 옮긴 것. */
interface Seen {
  tick: number;
  s: number;
  lateral: number;
  /** 길에서 본 차의 방향과 길을 따라가는 빠르기. */
  turn: number;
  along: number;
  speed: number;
}

/**
 * 모두에게 같은 AI: 시드와 장부만으로 정해지는 판. 장부의 옛 틱에 줄이 끼어들면 그 틱까지 되감아 지금까지 다시 돈다.
 * 장부가 같으면 run도 모든 PC에서 비트까지 같다.
 */
export class AiRewind {
  /** 지금(tick)의 판. 되감는 동안에는 되감기 전의 것이다. */
  run: AiRun;
  tick = 0;
  /** 다시 돌린 틱의 수(재기 · 시험). */
  redone = 0;
  private readonly track: Track;
  private readonly hits: Line<AiHit>[] = [];
  /** 사람마다 본 자리(틱 차례)와 그 자리에 세울 차. */
  private readonly seen: Seen[][];
  private readonly people: readonly Vehicle[];
  private readonly shown: Vehicle[] = [];
  /** 그 틱의 줄을 넣기 전의 모습(틱 차례). */
  private readonly saves: { tick: number; run: AiRun }[] = [];
  private readonly spare: AiRun[] = [];
  /** 이 틱부터 틀렸다. */
  private wrong = Infinity;
  /** 끝까지 미리 달려 보는 판. */
  private ahead: { run: AiRun; tick: number } | undefined;
  /** 다시 도는 판. */
  private redo: { run: AiRun; tick: number } | undefined;

  /** run = 출발 자리의 판, people = 달리는 사람의 차(출발 차례). */
  constructor(run: AiRun, track: Track, people: readonly VehicleParams[]) {
    this.run = run;
    this.track = track;
    this.people = people.map((p) => new Vehicle(p));
    this.seen = people.map(() => []);
    this.save(run, 0);
  }

  /** 다음 틱으로. */
  advance(): void {
    this.go(this.run, this.tick++, this.wrong === Infinity && !this.redo);
  }

  add(line: Line): void {
    if (line.ai === null) return this.see(line, true);
    const at = place(this.hits, line), now = line.tick === this.tick;
    this.hits.splice(at, 0, line);
    // 방금 부딪힌 것은 바로 보인다. 그 틱의 마지막 줄이면 되감을 것도 없다
    if (now) this.run.push(line);
    this.ahead = undefined;
    if (!now || at < this.hits.length - 1 || this.wrong < Infinity || this.redo) this.spoil(line.tick);
  }

  remove(line: Line): void {
    if (line.ai === null) return this.see(line, false);
    const at = place(this.hits, line) - 1;
    if (at < 0 || lineOrder(this.hits[at]!, line) !== 0) return;
    this.hits.splice(at, 1);
    this.spoil(line.tick);
  }

  /** 틀린 곳부터 다시 돈다. 한 번에 budget틱까지 돌고, 지금까지 다 돌았으면 run을 바꾸고 true. */
  settle(budget: number): boolean {
    if (this.wrong < Infinity) this.rewind(this.wrong);
    const { redo } = this;
    if (!redo) return false;
    for (; redo.tick < this.tick && budget > 0; budget--, this.redone++) this.go(redo.run, redo.tick++, true);
    if (redo.tick < this.tick) return false;
    this.spare.push(this.run);
    this.run = redo.run;
    this.redo = undefined;
    return true;
  }

  /**
   * 지금의 장부대로 끝까지 달렸을 때의 결승 기록. 한 번에 budget틱까지 더 보고, 다 보지 못했으면 undefined.
   * 장부가 바뀌면 처음부터 다시 본다 → 판이 닫혀 장부가 굳은 뒤에 부르면 모든 PC에서 같다. 끝내 못 들어오면 null.
   */
  finish(budget: number): readonly (number | null)[] | undefined {
    if (budget === Infinity) this.settle(Infinity);
    if (this.redo || this.wrong < Infinity) return undefined; // 아직 되감는 중인 옛 판에서 출발하면 틀린 기록이 남는다
    if (!this.ahead) {
      const run = this.blank();
      run.take(this.run);
      this.ahead = { run, tick: this.tick };
    }
    const { ahead } = this;
    for (; budget > 0 && ahead.run.ms.includes(null) && ahead.tick < NEVER; budget--) this.go(ahead.run, ahead.tick++, false);
    return ahead.run.ms.includes(null) && ahead.tick < NEVER ? undefined : ahead.run.ms;
  }

  private spoil(tick: number): void {
    if (this.ahead && tick <= this.ahead.tick) {
      this.spare.push(this.ahead.run);
      this.ahead = undefined;
    }
    if (tick <= this.tick) this.wrong = Math.min(this.wrong, tick);
  }

  private rewind(tick: number): void {
    this.wrong = Infinity;
    const { saves } = this;
    if (this.redo && this.redo.tick < tick) return; // 멈춘 틱의 줄은 이미 넣었다 → 바로 그 틱이 달라졌어도 다시 돌아야 한다
    while (saves.at(-1)!.tick > tick) this.spare.push(saves.pop()!.run);
    const from = saves.at(-1)!, run = this.redo?.run ?? this.blank();
    run.take(from.run);
    this.redo = { run, tick: from.tick };
    this.pushAll(run, from.tick);
  }

  /** run을 tick에서 다음 틱으로. */
  private go(run: AiRun, tick: number, keep: boolean): void {
    run.tick(this.look(tick));
    if (keep && (tick + 1) % SAVE === 0) this.save(run, tick + 1);
    this.pushAll(run, tick + 1);
  }

  private pushAll(run: AiRun, tick: number): void {
    const { hits } = this;
    for (let k = countTo(hits, tick - 1); k < hits.length && hits[k]!.tick === tick; k++) run.push(hits[k]!);
  }

  private save(run: AiRun, tick: number): void {
    const { saves } = this, copy = this.blank();
    copy.take(run);
    saves.push({ tick, run: copy });
    const old = saves.findIndex((s) => s.tick >= tick - RECENT) - 1;
    if (old > 0 && saves[old]!.tick % SPARSE !== 0) this.spare.push(saves.splice(old, 1)[0]!.run);
  }

  private blank(): AiRun {
    return this.spare.pop() ?? this.run.copy();
  }

  // ── 사람의 자리 ──

  private see({ tick, runner, x, y, z, yaw, speed }: Line<Sight>, on: boolean): void {
    const list = this.seen[runner];
    if (!list) return;
    const q = this.track.query(x, y, z, createTrackQuery()), turn = yaw - DMath.atan2(q.tx, q.tz);
    const one: Seen = { tick, s: q.s, lateral: q.lateral, turn, along: speed * DMath.cos(turn), speed };
    const at = countTo(list, tick), same = list[at - 1]?.tick === tick;
    if (on) list.splice(at, 0, one);
    else if (same) list.splice(at - 1, 1);
    else return;
    this.spoil(tick + SIGHT_LAG);
  }

  /** 그 틱의 AI가 보는 사람들. */
  private look(tick: number): readonly Vehicle[] {
    const { shown, track } = this;
    shown.length = 0;
    this.seen.forEach((list, i) => {
      const one = list[countTo(list, tick - SIGHT_LAG) - 1];
      if (!one || tick - one.tick > SIGHT_LAG + SIGHT_LIFE) return;
      const v = this.people[i]!, s = one.s + one.along * (tick - one.tick) * SIM_STEP, L = track.length;
      stand(v, track, ((s % L) + L) % L, one);
      shown.push(v);
    });
    return shown;
  }
}

/** 틱 차례인 줄 가운데 그 틱까지의 수. */
function countTo(list: readonly { tick: number }[], tick: number): number {
  let lo = 0, hi = list.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (list[mid]!.tick <= tick) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** 차례를 지키며 끼울 자리(같은 줄이 있으면 그 뒤). */
function place(list: readonly Line[], one: Line): number {
  let at = countTo(list, one.tick);
  while (at > 0 && lineOrder(list[at - 1]!, one) > 0) at--;
  return at;
}

const SC = { sin: 0, cos: 0 };

/** 차를 길 위의 그 자리에 세운다. AI 운전자와 슬립스트림이 읽는 칸만 채운다. */
function stand(v: Vehicle, track: Track, s: number, { lateral, turn, speed }: Seen): void {
  const p = s / track.spacing, a = Math.floor(p) % track.count, b = (a + 1) % track.count, w = p - Math.floor(p);
  const mix = (list: Float32Array | Float64Array): number => list[a]! + (list[b]! - list[a]!) * w;
  const tx = mix(track.tx), tz = mix(track.tz), h = DMath.hypot2(tx, tz) || 1;
  v.x = mix(track.px) + (tz / h) * lateral;
  v.z = mix(track.pz) - (tx / h) * lateral;
  v.yaw = DMath.atan2(tx, tz) + turn;
  DMath.sincos(v.yaw, SC);
  v.vx = SC.sin * speed;
  v.vz = SC.cos * speed;
  v.speed = speed;
  v.q.s = s;
  v.q.lateral = lateral;
}
