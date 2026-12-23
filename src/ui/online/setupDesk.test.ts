import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RoomConfig, RoomView } from '../../online/room/protocol';
import type { RoomLinkView } from './menuRoom';
import { FakeRoom } from './menuRoomTestKit';
import { canSetUp, sceneOf, setupDeskOf, type SetupDesk } from './setupDesk';

/** 방장이 고르는 방의 설정: 보이는 것은 바로, 방에는 멈춘 뒤에 한 번. */

const BASE: RoomConfig = { trackId: 'coast', laps: 2, timeOfDay: 'sunset', weather: 'clear', classes: null, bump: true };
const roomOf = (config: Partial<RoomConfig> = {}, more: Partial<RoomView> = {}): RoomView =>
  ({ code: '482913', hostId: 1, phase: 'lobby', raceNo: 0, config: { ...BASE, ...config }, seats: [], grid: [], ai: [], race: null, results: null, resultsUntil: null, ...more });
const AGAIN: RoomLinkView['link'] = { at: 'again', tries: 1, nextAt: null };

let room: FakeRoom;
let desk: SetupDesk;
/** 방의 설정이 이것이 됐다(방의 답은 언제나 새 객체다). */
const answer = (config: Partial<RoomConfig> = {}, more: Partial<RoomView> = {}): void => room.show({ room: structuredClone(roomOf(config, more)) });
const pass = (ms: number): void => void vi.advanceTimersByTime(ms);
const sent = (): RoomConfig[] => room.said.map((msg) => (msg as { t: 'config'; config: RoomConfig }).config);

beforeEach(() => {
  vi.useFakeTimers();
  room = new FakeRoom();
  desk = setupDeskOf(room);
  answer();
});
afterEach(() => void vi.useRealTimers());

describe('고르기와 보내기', () => {
  it('같은 방 연결이면 같은 것이다', () => {
    expect(setupDeskOf(room)).toBe(desk);
    expect(setupDeskOf(new FakeRoom())).not.toBe(desk);
  });

  it('보이는 것은 고르는 대로 바로 바뀌고, 방에는 0.6초 멈춘 뒤에 간다', () => {
    const seen: (number | undefined)[] = [];
    desk.watch(() => seen.push(desk.config?.laps));
    desk.pick({ laps: 3 });
    expect(desk.config).toEqual({ ...BASE, laps: 3 });
    expect(seen).toEqual([3]);
    pass(599);
    expect(sent()).toEqual([]);
    pass(1);
    expect(sent()).toEqual([{ ...BASE, laps: 3 }]);
  });

  it('잇달아 고르면 마지막 것만 한 번 간다: 「제한 없음 → B만」이 지나는 「A 이하」는 방이 모른다', () => {
    desk.pick({ classes: ['A', 'B'], bump: true });
    pass(400);
    desk.pick({ classes: ['B'], bump: true });
    pass(400);
    expect(sent()).toEqual([]);
    pass(5000);
    expect(sent()).toEqual([{ ...BASE, classes: ['B'], bump: true }]);
  });

  it('대기실로 나가면 기다리지 않고 바로 한 번. 고른 것이 없으면 아무것도 보내지 않는다', () => {
    desk.flush();
    expect(sent()).toEqual([]);
    desk.pick({ weather: 'rain' });
    desk.flush();
    desk.flush();
    pass(5000);
    expect(sent()).toEqual([{ ...BASE, weather: 'rain' }]);
  });

  it('골랐다가 제자리로 돌아오면 보내지 않는다(모두의 준비가 까닭 없이 풀리지 않게)', () => {
    desk.pick({ classes: ['A', 'B'], bump: true });
    desk.pick({ classes: null, bump: true });
    pass(5000);
    expect(sent()).toEqual([]);
  });

  it('보낸 것의 답이 오기 전에 제자리로 돌리면 돌린 것도 보낸다(방은 이미 바뀌는 중이다)', () => {
    desk.pick({ laps: 5 });
    pass(600);
    desk.pick({ laps: 2 });
    pass(600);
    expect(sent().map((c) => c.laps)).toEqual([5, 2]);
    answer({ laps: 5 }); // 앞의 것의 답
    expect(desk.config?.laps).toBe(2);
  });
});

describe('방의 답을 기다리는 동안', () => {
  it('대기실로 나온 뒤에도 답이 올 때까지는 고른 것이 보인다: 배경이 옛 설정으로 돌아갔다 오지 않게', () => {
    desk.pick({ timeOfDay: 'night' });
    desk.flush();
    answer({}, { ai: [0] }); // 답보다 먼저 온 남의 일
    expect(desk.config?.timeOfDay).toBe('night');
    answer({ timeOfDay: 'night' });
    answer({ timeOfDay: 'day' }); // 그 뒤로는 방의 것을 따른다
    expect(desk.config?.timeOfDay).toBe('day');
  });

  it('지난 것의 답이 늦게 와도 그사이 새로 고른 것이 보인다', () => {
    desk.pick({ laps: 3 });
    pass(600);
    desk.pick({ laps: 4 });
    answer({ laps: 3 });
    expect(desk.config?.laps).toBe(4);
    pass(600);
    expect(sent().map((c) => c.laps)).toEqual([3, 4]);
  });
});

describe('고르는 동안 방이 달라지면', () => {
  it.each<[string, () => void]>([
    ['방장이 다른 사람이 되면', () => answer({}, { hostId: 2 })],
    ['판이 시작되면', () => answer({}, { phase: 'race' })],
    ['방이 끝나면', () => room.show({ room: roomOf(), link: { at: 'off', why: 'idle' } })],
    ['다시 잇기를 그치면', () => room.show({ room: roomOf(), link: { at: 'off', why: 'offline' } })],
    ['방에서 나오면', () => room.show(null)],
  ])('%s 고른 것은 없던 일이다: 보내지 않고, 보이는 것도 방의 것', (_, happens) => {
    desk.pick({ laps: 5 });
    happens();
    desk.flush();
    pass(5000);
    expect(sent()).toEqual([]);
    expect(desk.config?.laps).toBe(room.view() ? 2 : undefined);
    // 방장으로 돌아와도 되살아나지 않는다
    answer();
    pass(5000);
    expect([sent(), desk.config?.laps]).toEqual([[], 2]);
  });

  it('끊긴 동안 고른 것은 이어지면 간다', () => {
    room.show({ room: roomOf(), link: AGAIN });
    desk.pick({ laps: 5 });
    desk.flush();
    expect(desk.config?.laps).toBe(5);
    answer();
    pass(600);
    expect(sent().map((c) => c.laps)).toEqual([5]);
  });

  it('맡긴 것이 끊기며 사라졌으면 이어졌을 때 다시 보낸다', () => {
    desk.pick({ laps: 5 });
    desk.flush();
    room.show({ room: roomOf(), link: AGAIN });
    answer();
    expect(desk.config?.laps).toBe(5);
    pass(600);
    expect(sent().map((c) => c.laps)).toEqual([5, 5]);
  });

  it('끊긴 사이 방장이 바뀌었으면 없던 일이다', () => {
    room.show({ room: roomOf(), link: AGAIN });
    desk.pick({ laps: 5 });
    answer({}, { hostId: 2 });
    pass(5000);
    expect([sent(), desk.config?.laps]).toEqual([[], 2]);
  });
});

describe('방에 서기 전', () => {
  it('보일 설정도 고를 것도 없다', () => {
    room.show({ link: { at: 'entering' }, you: null });
    expect(desk.config).toBeNull();
    desk.pick({ laps: 5 });
    pass(5000);
    expect([desk.config, sent()]).toEqual([null, []]);
  });
});

describe('canSetUp — 지금 설정을 고를 수 있는 사람', () => {
  const view = (more: Partial<RoomView> = {}, link: RoomLinkView['link'] = { at: 'on' }, you = 1): RoomLinkView => ({ code: '482913', you, room: roomOf({}, more), link });

  it('대기실의 방장만. 잠깐 끊긴 동안은 그대로 고르게 둔다', () => {
    expect(canSetUp(view())).toBe(true);
    expect(canSetUp(view({}, AGAIN))).toBe(true);
    expect(canSetUp(view({}, { at: 'on' }, 2))).toBe(false);
    for (const phase of ['race', 'results'] as const) expect(canSetUp(view({ phase })), phase).toBe(false);
    expect(canSetUp(view({}, { at: 'off', why: 'offline' }))).toBe(false);
    for (const none of [null, { ...view(), room: null }]) expect(canSetUp(none)).toBe(false);
  });
});

describe('sceneOf — 설정이 말하는 배경', () => {
  it('트랙과 조건 그대로', () => {
    expect(sceneOf({ ...BASE, trackId: 'city', weather: 'snow' })).toEqual({ trackId: 'city', timeOfDay: 'sunset', weather: 'snow' });
  });

  it('더 새 버전의 게임이 보낸 모르는 값은 레이스와 같은 것(첫 트랙 · 낮 · 맑음)으로 본다', () => {
    expect(sceneOf({ ...BASE, trackId: 'moon', timeOfDay: 'dawn', weather: 'hail' })).toEqual({ trackId: 'coast', timeOfDay: 'day', weather: 'clear' });
  });
});
