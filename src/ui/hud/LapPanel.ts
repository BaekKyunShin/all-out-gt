import { ClassSlot, HiddenSlot, TextSlot, h } from './dom';
import { deltaSign, formatDelta, formatLapTime } from './format';
import type { HudState, RoomRacer } from './types';

/** 머리 줄·기록 칸 이름표: 레이스 / 기록 도전(목표 = 겨루는 최고 기록). */
const LABELS = {
  race: { head: '랩', best: '최고' },
  challenge: { head: '기록 도전', best: '목표' },
} as const;

/**
 * 타이밍 타워 윗부분: 랩 수(오른쪽에 최고 랩 대비 차이), 현재 랩 시간, 최고·직전 랩.
 * 레이스에서 차이 딱지는 머리 줄 오른쪽에 떠 있어 나타나고 사라져도 타워 폭·줄 자리가 바뀌지 않는다.
 * 기록 도전(setChallenge)에서는 머리 줄이 「기록 도전」(랩 수 없음), 아래 줄은 「목표」 하나(「직전」 칸은 뺀다 — 겨루는 것은 목표뿐),
 * 차이가 이 모드의 주인공이라 랩 시간 오른쪽에 크게 선다(타워가 그 자리만큼 늘 넓다). 첫 판처럼 견줄 기록이 없으면
 * 머리 줄 오른쪽에 메모(setNote)를 쓰고 목표 줄은 숨긴다(빈 「목표 --:--.---」는 메모와 같은 말을 한 번 더 한다).
 * 상대(남의 기록)와 겨루는 판이면 「목표」 자리에 그 닉네임(setTargetName).
 * 레이스 타워는 첫 랩 전에도 빈 최고·직전 줄을 그대로 둔다.
 */
export class LapPanel {
  private readonly count: TextSlot;
  private readonly total: TextSlot;
  private readonly time: TextSlot;
  private readonly best: TextSlot;
  private readonly last: TextSlot;
  private readonly bestEmpty: ClassSlot;
  private readonly lastEmpty: ClassSlot;
  private readonly delta: TextSlot;
  private readonly deltaHidden: HiddenSlot;
  private readonly ahead: ClassSlot;
  private readonly behind: ClassSlot;
  private readonly challenge: ClassSlot;
  private readonly headLabel: TextSlot;
  private readonly bestLabel: TextSlot;
  private readonly lastHidden: HiddenSlot;
  private readonly countHidden: HiddenSlot;
  private readonly totalHidden: HiddenSlot;
  private readonly note: TextSlot;
  private readonly noteHidden: HiddenSlot;
  private readonly splitsHidden: HiddenSlot;
  private noted = false;
  private challengeOn = false;
  /** 기록 도전 아래 줄 이름표: 「목표」, 상대 판이면 닉네임. */
  private targetLabel: string = LABELS.challenge.best;
  /** 친구 방에서 내 판이 끝나 세워 둔 시계(ms). */
  private stoppedMs: number | undefined;

  constructor(parent: HTMLElement) {
    const root = h('div', 'hud-lap', parent);
    this.challenge = new ClassSlot(root, 'is-challenge');
    const head = h('div', 'hud-lap__head', root);
    this.headLabel = new TextSlot(h('span', 'hud-k', head));
    this.headLabel.set(LABELS.race.head);
    const count = h('span', 'hud-lap__count hud-num', head);
    const total = h('span', 'hud-lap__total hud-num', head);
    this.count = new TextSlot(count);
    this.total = new TextSlot(total);
    this.countHidden = new HiddenSlot(count);
    this.totalHidden = new HiddenSlot(total);
    // 메모는 머리 줄 안에 자리를 차지한다(긴 한글이라 떠 있는 딱지처럼 두면 머리 글자와 겹친다).
    const note = h('span', 'hud-lap__note', head);
    note.hidden = true;
    this.note = new TextSlot(note);
    this.noteHidden = new HiddenSlot(note);

    const main = h('div', 'hud-lap__main', root);
    this.time = new TextSlot(h('span', 'hud-lap__time hud-num', main));
    // 차이 딱지는 랩 시간 줄에 둔다: 레이스에서는 머리 줄 오른쪽 끝에 떠 있고(hud.css), 기록 도전에서는 랩 시간 오른쪽에 크게(challenge.css).
    const delta = h('span', 'hud-delta hud-num', main);
    delta.hidden = true;
    this.delta = new TextSlot(delta);
    this.deltaHidden = new HiddenSlot(delta);
    this.ahead = new ClassSlot(delta, 'is-ahead');
    this.behind = new ClassSlot(delta, 'is-behind');

    const splits = h('div', 'hud-lap__splits', root);
    this.splitsHidden = new HiddenSlot(splits);
    const best = h('div', 'hud-lap__split is-best', splits);
    this.bestLabel = new TextSlot(h('span', 'hud-k', best));
    this.bestLabel.set(LABELS.race.best);
    const bestValue = h('span', 'hud-lap__best hud-num is-empty', best);
    this.best = new TextSlot(bestValue);
    this.bestEmpty = new ClassSlot(bestValue, 'is-empty');
    const last = h('div', 'hud-lap__split', splits);
    this.lastHidden = new HiddenSlot(last);
    h('span', 'hud-k', last, '직전');
    const lastValue = h('span', 'hud-lap__last hud-num is-empty', last);
    this.last = new TextSlot(lastValue);
    this.lastEmpty = new ClassSlot(lastValue, 'is-empty');
  }

  /** 기록 도전 표시로(true) / 레이스 표시로(false). 같은 값이면 DOM을 건드리지 않는다. */
  setChallenge(on: boolean): void {
    const l = on ? LABELS.challenge : LABELS.race;
    this.challengeOn = on;
    this.challenge.set(on);
    if (!on) this.splitsHidden.set(false);
    this.headLabel.set(l.head);
    this.bestLabel.set(on ? this.targetLabel : l.best);
    this.countHidden.set(on);
    this.totalHidden.set(on);
    this.lastHidden.set(on);
  }

  /** 기록 도전 아래 줄 이름표: 상대 닉네임, undefined면 「목표」(레이스 타워는 「최고」 그대로 — 기록 도전으로 돌아오면 이 이름). */
  setTargetName(name: string | undefined): void {
    this.targetLabel = name ?? LABELS.challenge.best;
    if (this.challengeOn) this.bestLabel.set(this.targetLabel);
  }

  /**
   * 차이 딱지 자리 메모(예: 첫 판 「첫 기록」). 있는 동안 차이 숫자는 숨긴다. undefined면 지운다.
   * 같은 값이면 DOM을 건드리지 않는다.
   */
  setNote(text: string | undefined): void {
    this.noted = text !== undefined;
    this.note.set(text ?? '');
    this.noteHidden.set(!this.noted);
    if (this.noted) this.deltaHidden.set(true);
  }

  /** mine = 친구 방에서 나의 상태. 방에서는 내가 끝난 뒤에도 타워가 남으므로 시계를 세운다(혼자 하는 레이스는 결승 순간 타워를 걷는다). */
  update(s: HudState, mine?: RoomRacer['state']): void {
    this.count.set(String(s.lap));
    this.total.set(`/${s.totalLaps}`);
    this.time.set(formatLapTime(this.clockOf(s, mine)));
    this.best.set(formatLapTime(s.bestLapMs));
    this.bestEmpty.set(s.bestLapMs === undefined);
    // 기록 도전에서 견줄 목표가 없으면(첫 판) 목표 줄째 숨긴다.
    this.splitsHidden.set(this.challengeOn && s.bestLapMs === undefined);
    this.last.set(formatLapTime(s.lastLapMs));
    this.lastEmpty.set(s.lastLapMs === undefined);
    const d = s.deltaMs;
    const shown = !this.noted && d !== undefined && Number.isFinite(d);
    this.deltaHidden.set(!shown);
    if (!shown) return;
    const sign = deltaSign(d);
    this.delta.set(formatDelta(d));
    this.ahead.set(sign < 0);
    this.behind.set(sign > 0);
  }
  /** 결승하면 마지막 랩(그 순간 랩 시계는 0으로 돌아간다), 완주하지 못하면 그 자리. */
  private clockOf({ lapTimeMs, lastLapMs }: HudState, mine: RoomRacer['state']): number {
    if (mine === 'done') this.stoppedMs = lastLapMs;
    else if (mine === 'left') this.stoppedMs ??= lapTimeMs;
    else this.stoppedMs = undefined;
    return this.stoppedMs ?? lapTimeMs;
  }
}
