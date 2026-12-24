import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { tell } from '../../online/room/listeners';
import type { RoomView, SeatView } from '../../online/room/protocol';
import type { MenuRoom } from './menuRoom';
import { FakeRoom } from './menuRoomTestKit';
import { deskOf as realDeskOf, type RoomDesk } from './roomDesk';

/** 대기실 화면보다 오래 사는 상태: 차고에 가 있는 동안 · 끊긴 동안에도 남을 것과, 새로 들어간 방에 남지 않을 것. */

const seat = (id: number, nick: string, more: Partial<SeatView> = {}): SeatView =>
  ({ id, nick, slot: id - 1, carId: 'nissan-gtr-nismo', paint: null, carClass: 'A', wins: 0, ready: true, away: null, pct: null, lost: false, build: '2.1', ...more });
const HOST = seat(1, 'Kyun', { ready: false }), TURTLE = seat(2, '달리는거북이'), MINSU = seat(3, '민수_02', { ready: false });
const roomOf = (seats: SeatView[], more: Partial<RoomView> = {}): RoomView => ({
  code: '482913', hostId: 1, phase: 'lobby', raceNo: 0, config: { trackId: 'coast', laps: 2, timeOfDay: 'sunset', weather: 'clear', classes: null, bump: true },
  seats, grid: [], ai: [], race: null, results: null, resultsUntil: null, ...more,
});

const deskOf = (link: MenuRoom): RoomDesk => realDeskOf(link, () => []);

let room: FakeRoom;
beforeEach(() => {
  vi.useFakeTimers({ now: Date.UTC(2026, 11, 22, 3) });
  room = new FakeRoom();
});
afterEach(() => void vi.useRealTimers());

describe('대기실의 상태를 쥔 것', () => {
  it('같은 방 연결이면 같은 것이다(화면을 다시 열어도 이어진다)', () => {
    expect(deskOf(room)).toBe(deskOf(room));
    expect(deskOf(new FakeRoom())).not.toBe(deskOf(room));
  });

  it('방을 받기 전에는 그릴 대기실이 없다', () => {
    const desk = deskOf(room);
    expect(desk.view()).toBeNull();
    room.show({ link: { at: 'entering' }, you: null });
    expect(desk.view()).toBeNull();
    room.show({ room: roomOf([HOST]) });
    expect(desk.view()!.rows.map((r) => r.nick)).toEqual(['Kyun']);
  });

  it('화면이 없는 동안(차고)에도 방을 보고 있다: 준비가 풀린 까닭과 사라진 줄의 포커스를 놓치지 않는다', () => {
    const desk = deskOf(room);
    room.show({ you: 2, room: roomOf([HOST, TURTLE]) });
    room.show({ you: 2, room: roomOf([HOST, { ...TURTLE, ready: false }], { config: { ...roomOf([]).config, laps: 3 } }) });
    expect(desk.view()!.note?.text).toBe('방장이 설정을 바꿨습니다. 다시 준비해 주세요.');
    room.show({ link: { at: 'entering' }, you: null });
    room.show({ room: roomOf([HOST, TURTLE, MINSU]) });
    desk.focus('seat:3');
    room.show({ room: roomOf([HOST, TURTLE]) });
    expect(desk.ui.focus).toBe('seat:2');
  });

  it('치던 글과 묻던 것은 끊겼다 이어도 남고, 새로 들어간 방(나갔다 온 같은 방도)에는 남지 않는다', () => {
    const desk = deskOf(room);
    const two = roomOf([HOST, TURTLE]);
    room.show({ room: two });
    desk.focus('chat');
    desk.draft = '설정 바꿨어';
    room.show({ room: two, link: { at: 'again', tries: 1, nextAt: null } });
    expect(desk.ui.focus).toBe('go');
    room.show({ room: two });
    expect([desk.ui.focus, desk.draft]).toEqual(['chat', '설정 바꿨어']);
    room.show(null);
    room.show({ link: { at: 'entering' }, you: null });
    room.show({ room: two });
    expect([desk.ui.focus, desk.draft]).toEqual(['go', '']);
  });

  it('대기실에 마지막으로 보인 뒤로 우승이 늘어난 사람을 한 번만 알려 준다. 처음 보는 사람과 새로 들어간 방은 늘어난 것이 아니다', () => {
    const desk = deskOf(room);
    const won = (id: SeatView, wins: number): SeatView => ({ ...id, wins });
    const shown = (): [string, number][] => [...desk.winsShown(desk.view()!.rows)];
    room.show({ room: roomOf([HOST, won(TURTLE, 2)]) });
    expect(shown()).toEqual([]);
    room.show({ room: roomOf([won(HOST, 1), won(TURTLE, 2)]) }); // 달리는 동안: 대기실이 보이지 않는다
    room.show({ room: roomOf([won(HOST, 1), won(TURTLE, 3), won(MINSU, 4)]) });
    expect(shown()).toEqual([['seat:1', 0], ['seat:2', 2]]);
    expect(shown()).toEqual([]);
    room.show(null);
    room.show({ room: roomOf([HOST, TURTLE]) });
    expect(shown()).toEqual([]);
    room.show({ room: roomOf([won(HOST, 1), TURTLE]) });
    expect(shown()).toEqual([['seat:1', 0]]);
  });

  it('바뀌면 알린다: 방 · 소식 · 누른 것. 알릴 때는 이미 바뀐 뒤다', () => {
    const desk = deskOf(room);
    const seen: (string | undefined)[] = [];
    const stop = desk.watch(() => seen.push(desk.view()?.go.label));
    room.show({ room: roomOf([HOST, TURTLE]) });
    room.lines = [{ nick: '달리는거북이', color: null, text: 'ㄱㄱ' }];
    tell(room.hearers, { t: 'chat', id: 2, nick: '달리는거북이', text: 'ㄱㄱ' });
    expect(desk.view()!.chat!.lines).toBe(room.lines);
    desk.copied(true);
    expect(seen).toEqual(['출발', '출발', '출발']);
    // 달라진 것이 없으면 다시 그리지 않는다
    desk.focus('go');
    expect(seen).toHaveLength(3);
    stop();
    desk.focus('car');
    expect(seen).toHaveLength(3);
  });

  it('누른 것은 할 일을 돌려준다. 이용이 많아 거절된 출발은 까닭으로 남고, 다른 거절은 이 화면의 일이 아니다', () => {
    const desk = deskOf(room);
    expect([desk.enter(), desk.esc()]).toEqual([null, null]);
    room.show({ room: roomOf([HOST, TURTLE]) });
    vi.advanceTimersByTime(500);
    expect(desk.enter()).toEqual({ t: 'send', msg: { t: 'start', without: [] } });
    tell(room.hearers, { t: 'no', why: 'unready' });
    expect(desk.view()!.note).toBeNull();
    tell(room.hearers, { t: 'no', why: 'budget' });
    expect(desk.view()!.note?.text).toBe('이용이 많아 내일 오전 9시부터 출발할 수 있습니다.');
    expect(desk.esc()).toBeNull();
    vi.advanceTimersByTime(600);
    expect(desk.esc()).toEqual({ t: 'leave' });
  });

  it('방에 막 서면 0.5초 동안 듣지 않는다: 앞 화면에서 「다시 시도」를 누르던 Enter가 「준비」를 누르지 않게. 끊겼다 이어진 방은 새 방이 아니다', () => {
    const desk = deskOf(room);
    const mine = roomOf([HOST, { ...TURTLE, ready: false }]);
    room.show({ you: 2, room: mine });
    expect(desk.enter()).toBeNull();
    vi.advanceTimersByTime(500);
    expect(desk.enter()).toEqual({ t: 'send', msg: { t: 'ready', on: true } });
    // 처음 보았을 때 이미 서 있던 방도 같다(대기실 화면이 열릴 때 만든다)
    const late = new FakeRoom();
    late.show({ you: 2, room: mine });
    expect(deskOf(late).enter()).toBeNull();
    vi.advanceTimersByTime(500);
    expect(deskOf(late).enter()).not.toBeNull();
  });

  it('판을 다녀온 대기실은 0.5초 동안 Enter를 듣지 않고, 차고에서 돌아온 대기실은 바로 듣는다', () => {
    const desk = deskOf(room), garage = { t: 'garage' };
    room.show({ room: roomOf([HOST, TURTLE]) });
    desk.arrived();
    desk.focus('car');
    vi.advanceTimersByTime(500);
    expect(desk.enter()).toEqual(garage);
    desk.arrived();
    expect(desk.enter()).toEqual(garage);
    for (const raceNo of [1, 2]) {
      room.show({ room: roomOf([HOST, TURTLE], { phase: 'race', raceNo }) });
      vi.advanceTimersByTime(60_000);
      room.show({ room: roomOf([HOST, TURTLE], { phase: 'results', raceNo }) });
      desk.arrived();
      expect(desk.enter()).toBeNull();
      vi.advanceTimersByTime(500);
      expect(desk.enter()).toEqual(garage);
      desk.arrived();
      expect(desk.enter()).toEqual(garage);
    }
  });

  it('다음에 저절로 바뀔 때를 안다', () => {
    const desk = deskOf(room);
    room.show({ room: roomOf([HOST, TURTLE]) });
    expect(desk.nextChange()).toBeNull();
    desk.copied(true);
    expect(desk.nextChange()).toBe(2000);
    vi.advanceTimersByTime(500);
    expect(desk.nextChange()).toBe(1500);
  });
});
