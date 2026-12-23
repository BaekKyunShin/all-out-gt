import type { RoomNews, RoomSay } from '../../online/room/client';
import { listen, tell } from '../../online/room/listeners';
import type { MenuRoom, RoomLinkView } from './menuRoom';
import type { ChatLine } from './roomChat';

/** 손으로 바꾸는 방 연결(시험 파일만 가져다 쓴다). */
export class FakeRoom implements MenuRoom {
  now: RoomLinkView | null = null;
  lines: readonly ChatLine[] = [];
  /** 맡긴 말. */
  readonly said: RoomSay[] = [];
  readonly watchers = new Set<(view: RoomLinkView | null) => void>();
  readonly hearers = new Set<(news: RoomNews) => void>();
  readonly view = (): RoomLinkView | null => this.now;
  readonly chat = (): readonly ChatLine[] => this.lines;
  readonly subscribe = (fn: (view: RoomLinkView | null) => void): (() => void) => listen(this.watchers, fn);
  readonly on = (fn: (news: RoomNews) => void): (() => void) => listen(this.hearers, fn);
  create(): void {}
  enter(): void {}
  retry(): void {}
  leave(): void {}
  /** 진짜처럼 이어져 있을 때만 맡는다. */
  send(msg: RoomSay): boolean {
    if (this.now?.link.at !== 'on') return false;
    this.said.push(msg);
    return true;
  }
  setGarage(): void {}
  show(view: Partial<RoomLinkView> | null): void {
    this.now = view && { code: '482913', you: 1, room: null, link: { at: 'on' }, ...view };
    tell(this.watchers, this.now);
  }
}
