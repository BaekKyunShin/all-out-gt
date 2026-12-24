import { describe, expect, it } from 'vitest';
import type { RoomConfig } from './protocol';
import { newRoom } from './state';
import type { Conn, Seat } from './state';
import { setConn, setRunner, setSeat, unreadyAll } from './turn';
import type { Turn } from './turn';

/** 방 규칙의 작업대 도구. 규칙은 step.test.ts. */

const CONFIG: RoomConfig = { trackId: 'coast', laps: 2, timeOfDay: 'sunset', weather: 'clear', classes: null, bump: true };
const seat = (id: number): Seat =>
  ({ id, nick: `p${id}`, slot: id - 1, carId: 'car-a', paint: null, carClass: 'S', wins: 0, joined: id, lostAt: null, lastIat: 1, resumeHash: null, win: 'w', floods: 0 });
const conn = (id: number): Conn => ({ cid: `c${id}`, id, build: '3.1', ready: false, away: null, pct: null, visible: true });
function turnOf(ids: number[]): Turn {
  const { core } = newRoom('482913', CONFIG, 0);
  return { core: { ...core, seats: ids.map(seat) }, conns: ids.map(conn), now: 0, closes: [], says: [], greet: null };
}

describe('작업대', () => {
  it('한 사건에 같은 사람을 여러 번 고쳐도 모두 남는다', () => {
    const t = turnOf([1, 2]);
    setSeat(t, 2, { wins: 1 });
    setSeat(t, 2, { lostAt: 5 });
    setConn(t, 'c2', { ready: true });
    setConn(t, 'c2', { visible: false });
    expect(t.core.seats[1]).toStrictEqual({ ...seat(2), wins: 1, lostAt: 5 });
    expect(t.conns[1]).toStrictEqual({ ...conn(2), ready: true, visible: false });
  });

  it('같은 값으로 고치거나 없는 사람이면 core · conns가 그대로다(저장하지 않게)', () => {
    const t = turnOf([1, 2]), { core, conns } = t;
    setSeat(t, 2, { wins: 0, nick: 'p2' });
    setSeat(t, 9, { wins: 3 });
    setRunner(t, 2, { out: true }); // 달리는 판이 없다
    setConn(t, 'c2', { ready: false });
    setConn(t, 'c9', { ready: true });
    unreadyAll(t);
    expect(t.core).toBe(core);
    expect(t.conns).toBe(conns);
  });

  it('모두의 준비를 푼다', () => {
    const t = turnOf([1, 2, 3]);
    setConn(t, 'c1', { ready: true });
    setConn(t, 'c3', { ready: true });
    unreadyAll(t);
    expect(t.conns).toStrictEqual([conn(1), conn(2), conn(3)]);
  });
});
