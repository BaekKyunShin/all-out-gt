import { describe, expect, it } from 'vitest';
import type { RoomView } from '../../online/room/protocol';
import { roomPlace } from './roomPlace';
import type { RoomLinkView } from '../online/menuRoom';

const CODE = '482913';
const ROOM = { code: CODE } as RoomView;
type Link = RoomLinkView['link'];
const view = (link: Link, room: RoomView | null = null, over: Partial<RoomLinkView> = {}): RoomLinkView => ({ code: CODE, link, you: room && 1, room, ...over });
const off = (why: Extract<Link, { at: 'off' }>['why'], room: RoomView | null = null, over: Partial<RoomLinkView> = {}): RoomLinkView => view({ at: 'off', why }, room, over);
const WANTS = ['friends', 'room'] as const;

describe('roomPlace — 들어가기 화면이나 대기실을 열려 할 때 실제로 열 것', () => {
  it('방이 없으면 들어가기 화면. 손님은 계정 카드부터', () => {
    for (const want of WANTS) {
      expect(roomPlace(want, null, false), want).toEqual({ open: 'friends' });
      expect(roomPlace(want, null, true), want).toEqual({ gate: 'friends' });
    }
  });

  it('방에 있으면(들어가는 중 · 끊김 포함) 대기실, 들어가기 화면으로 물러나면 방에서 나온다', () => {
    const again: Link = { at: 'again', tries: 1, nextAt: null };
    for (const v of [view({ at: 'entering' }), view({ at: 'on' }, ROOM), view(again, ROOM), off('offline', ROOM)]) {
      expect(roomPlace('room', v, false), v.link.at).toEqual({ open: 'room' });
      expect(roomPlace('friends', v, false), v.link.at).toEqual({ open: 'friends', act: 'leave' });
    }
  });

  it('손님도 초대받은 방을 확인하는 동안은 대기실 자리에서 기다린다. 물러나면 들어가기 화면이 아니라 계정 카드 자리다', () => {
    expect(roomPlace('room', view({ at: 'entering' }), true)).toEqual({ open: 'room' });
    expect(roomPlace('friends', view({ at: 'entering' }), true)).toEqual({ gate: 'friends' });
  });

  it('끝난 까닭은 들어가기 화면에서 보인다. 손님이어도 그렇다(없는 방을 알리려고 로그인시키지 않는다)', () => {
    for (const v of [off('missing'), off('kicked', ROOM), off('kicked'), off('replaced', ROOM), off('version', ROOM), off('ended', ROOM), off('full'), off('budget'), off('offline'), off('account', ROOM)])
      for (const want of WANTS) for (const guest of [false, true]) expect(roomPlace(want, v, guest), `${JSON.stringify(v.link)} ${want}`).toEqual({ open: 'friends' });
  });

  it('방에 있다가 로그아웃했으면 까닭부터 보인다', () => {
    for (const want of WANTS) expect(roomPlace(want, off('login', ROOM), true), want).toEqual({ open: 'friends' });
  });

  it('로그인을 기다리는 초대는 계정 카드(방 주인을 알면 함께). 만들려던 새 방이면 누구의 방이라 할 것이 없다', () => {
    for (const want of WANTS) {
      expect(roomPlace(want, off('login', null, { host: '민수_02' }), true), want).toEqual({ gate: 'room', host: '민수_02' });
      expect(roomPlace(want, off('login'), true), want).toEqual({ gate: 'room' });
      expect(roomPlace(want, off('login', null, { code: null }), true), want).toEqual({ gate: 'friends' });
    }
  });

  it('로그인했으면 기다리던 방으로 이어 간다', () => {
    for (const want of WANTS) for (const v of [off('login'), off('login', ROOM), off('login', null, { code: null })]) expect(roomPlace(want, v, false), want).toEqual({ open: 'room', act: 'retry' });
  });
});
