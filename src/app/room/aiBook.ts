import type { AiEntry } from '../../online/room/aiEntry';
import { LATE_MS, type AiLog, type LedgerLine as Line } from '../../online/room/ledger';
import { SIM_STEP } from '../../sim/step';
import type { AiRewind } from './aiRewind';

const HZ = 1 / SIM_STEP;
/** 방이 이만큼(틱)까지의 옛 줄을 받아 준다. 답이 오가는 틈까지 지나도 내 줄이 장부에 오르지 않았으면 받지 않은 것이다. */
const LATE = (LATE_MS / 1000) * HZ, REFUSED = LATE + 1.5 * HZ;
/** 다시 이은 뒤 장부가 닿을 틈(틱). */
const SETTLE = HZ;

/** 이 셋이 같은 줄은 판에 하나만 들어간다. */
const keyOf = ({ tick, runner, ai }: Line): string => `${tick}.${runner}.${ai ?? 's'}`;
const same = (a: Line, b: Line): boolean => Object.entries(a).every(([k, v]) => b[k as keyof Line] === v);

/**
 * 내 판의 장부를 방의 장부에 맞춘다. 내가 적은 줄은 바로 판에 넣고(기다리면 내 화면의 AI가 늦게 밀린다) 방의 장부에 오르면 그대로 둔다.
 * 오르지 않은 줄은 도로 뺀다 — 남의 판에는 없는 줄이다. 그래서 끊겼던 사람도 다시 이으면 모두와 같아진다.
 */
export class AiBook {
  private readonly play: AiRewind;
  private readonly me: number;
  private readonly known = new Map<string, Line>();
  private readonly mine = new Map<string, Line>();
  private turn = 0;
  private read = 0;
  private heard = 0;
  private onAt: number | undefined;

  constructor(play: AiRewind, me: number) {
    this.play = play;
    this.me = me;
  }

  /** 내가 적었다(판에는 이미 넣었다). */
  wrote(entry: AiEntry): void {
    const line: Line = { ...entry, runner: this.me };
    this.mine.set(keyOf(line), line);
  }

  /**
   * 프레임마다. on = 방과 이어져 있나, closed = 판이 닫혔나(그 뒤로는 방이 아무 줄도 받지 않는다).
   * 방금 다시 이었으면 방에 닿았는지 모르는 내 줄을 돌려준다(다시 보낸다).
   */
  follow(log: AiLog, tick: number, on: boolean, closed: boolean): AiEntry[] | undefined {
    if (log.turn !== this.turn) this.restart(log);
    for (; this.read < log.lines.length; this.read++) this.take(log.lines[this.read]!);
    for (; this.heard < log.refused.length; this.heard++) this.drop(keyOf(log.refused[this.heard]!));
    const back = on && this.onAt === undefined && tick > 0;
    this.onAt = on ? (this.onAt ?? tick) : undefined;
    for (const [key, line] of this.mine) if (closed || (this.onAt !== undefined && tick - this.onAt > SETTLE && tick - line.tick > REFUSED)) this.drop(key);
    return back ? [...this.mine.values()].filter((l) => tick - l.tick < LATE).map(({ runner: _, ...entry }) => entry) : undefined;
  }

  private take(line: Line): void {
    const key = keyOf(line);
    if (this.known.has(key)) return; // 다시 보낸 것이 두 번 올랐다. 모두가 첫 줄을 쓴다
    this.known.set(key, line);
    const mine = this.mine.get(key);
    if (mine && same(mine, line)) return void this.mine.delete(key);
    this.drop(key);
    this.play.add(line);
  }

  /** 장부에 오르지 못한 내 줄을 뺀다. 이미 오른 줄이면(다시 보냈던 것이다) 그대로 둔다. */
  private drop(key: string): void {
    const line = this.mine.get(key);
    if (!line) return;
    this.mine.delete(key);
    this.play.remove(line);
  }

  /** 장부를 처음부터 다시 받았다: 그 장부에 없거나 값이 다른 줄만 뺀다. */
  private restart(log: AiLog): void {
    this.turn = log.turn;
    this.read = this.heard = 0;
    const now = new Map<string, Line>();
    for (const line of log.lines) if (!now.has(keyOf(line))) now.set(keyOf(line), line);
    for (const [key, line] of this.known) {
      const again = now.get(key);
      if (again && same(line, again)) continue;
      this.known.delete(key);
      this.play.remove(line);
    }
  }
}
