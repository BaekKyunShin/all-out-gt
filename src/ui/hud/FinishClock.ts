import { keycap } from '../kit/promptBar';
import { AttrSlot, ClassSlot, h, HiddenSlot, TextSlot } from './dom';
import { clockText, isLate, placed } from './roomFinishModel';
import type { RoomFinishState } from './types';

/** 시계가 왜 떴는지(누가 들어왔는지) 알리는 시간(ms). */
const WHO_MS = 4000;

/** 친구 방 레이스의 위 가운데: 종료 시계(늘 한자리) → 그 아래로 누가 들어왔는지 · 알림. 신호등 자리라 달리는 동안 비어 있다. */
export class FinishClock {
  private readonly clock: HiddenSlot;
  private readonly time: TextSlot;
  private readonly late: ClassSlot;
  private readonly who: HiddenSlot;
  private readonly band: AttrSlot;
  private readonly name: TextSlot;
  private readonly offline: HiddenSlot;
  private readonly quit: HiddenSlot;
  private readonly left: AttrSlot;
  /** 시계가 뜬 때(출발 신호부터 ms). */
  private since: number | undefined;

  constructor(parent: Element) {
    const root = h('div', 'hud-top', parent);
    const part = (cls: string): HTMLElement => {
      const el = h('div', `${cls} hud-panel`, root);
      el.hidden = true;
      return el;
    };
    const clock = part('hud-clock');
    h('span', 'hud-clock__k', clock, '종료까지');
    this.clock = new HiddenSlot(clock);
    this.time = new TextSlot(h('span', 'hud-clock__n hud-num', clock));
    this.late = new ClassSlot(clock, 'is-late');

    const who = part('hud-clock-who');
    this.who = new HiddenSlot(who);
    this.band = new AttrSlot(h('i', '', who), 'style');
    this.name = new TextSlot(h('span', '', who));

    const offline = part('hud-note is-offline');
    h('b', '', offline, '계속 달리세요');
    h('span', '', offline, '다시 연결하는 중입니다.');
    this.offline = new HiddenSlot(offline);

    const quit = part('hud-note is-quit');
    keycap(quit, 'Esc');
    h('b', '', quit, '한 번 더 누르면 포기하고 대기실로 갑니다.');
    this.quit = new HiddenSlot(quit);
    this.left = new AttrSlot(h('i', 'hud-note__left', quit), 'style');
  }

  /** 매 프레임. 마감이 정해지기 전이거나 방의 판이 아니면(undefined) 걷는다. */
  update(s: RoomFinishState | undefined): void {
    const on = s !== undefined && s.deadlineMs !== null;
    this.clock.set(!on);
    if (!on) {
      this.since = undefined;
      this.who.set(true);
      return;
    }
    const left = s.deadlineMs! - s.nowMs;
    this.time.set(clockText(left));
    this.late.set(isLate(left));
    this.since ??= s.nowMs;
    const first = s.nowMs - this.since < WHO_MS ? placed(s.racers)[0]?.racer : undefined;
    this.who.set(!first);
    if (!first) return;
    this.name.set(`${first.name} 완주`);
    this.band.set(`background:${first.color}`);
  }

  /** 내 인터넷이 끊겼다. */
  setOffline(on: boolean): void {
    this.offline.set(!on);
  }

  /** 레이스 포기를 되묻는다. left = 남은 시간의 몫(1 → 0), 없으면 걷는다. */
  setQuit(left: number | undefined): void {
    this.quit.set(left === undefined);
    if (left !== undefined) this.left.set(`transform:scaleX(${Number(left.toFixed(3))})`);
  }
}
