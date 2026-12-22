import { describe, expect, it } from 'vitest';
import type { RoomEnd } from '../../online/room/client';
import type { RoomView } from '../../online/room/protocol';
import { raceGone } from './raceGone';
import type { RoomLinkView } from './roomLink';

const GO = 1_800_000_000_000;
const view = (link: RoomLinkView['link'], race: { goAt: number } | null = { goAt: GO }, phase = 'race'): RoomLinkView =>
  ({ code: '482913', link, you: 7, room: { phase, race } as unknown as RoomView });

describe('raceGone — 달리던 판을 접고 방 화면으로 가야 하나', () => {
  it('이어져 있고 방이 아직 그 판이면 달린다. 다시 잇는 중에도, 결과를 보이는 동안에도', () => {
    expect(raceGone(view({ at: 'on' }), GO)).toBe(false);
    expect(raceGone(view({ at: 'again', tries: 3, nextAt: null }), GO)).toBe(false);
    expect(raceGone(view({ at: 'on' }, { goAt: GO }, 'results'), GO)).toBe(false);
  });

  it('방이 끝났거나(까닭이 무엇이든) 다시 잇기를 그쳤거나 방에서 나왔으면 접는다', () => {
    for (const why of ['kicked', 'idle', 'expired', 'missing', 'replaced', 'login', 'account', 'limited', 'server', 'offline'] satisfies RoomEnd[])
      expect(raceGone(view({ at: 'off', why }), GO), why).toBe(true);
    expect(raceGone(null, GO)).toBe(true);
  });

  it('끊긴 사이에 방이 대기실로 돌아갔거나 다음 판을 시작했으면 접는다', () => {
    expect(raceGone(view({ at: 'on' }, null, 'lobby'), GO)).toBe(true);
    expect(raceGone(view({ at: 'on' }, { goAt: GO + 90_000 }), GO)).toBe(true);
  });
});
