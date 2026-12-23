import { describe, expect, it, vi } from 'vitest';
import type { RaceView, RoomView, RunnerView } from '../../online/room/protocol';
import { RaceDoor, TURN_LEAD_MS, turnsIn, type Lobby } from './raceStart';
import type { RoomLinkView } from './roomLink';

const GO = 1_800_000_000_000, ME = 7;
const runner = (id: number, more: Partial<RunnerView> = {}): RunnerView => ({ id, nick: `p${id}`, carId: 'mazda-rx7', paint: null, laps: 0, ms: null, bestLapMs: null, out: false, ...more });
const race = (mine: Partial<RunnerView> = {}, goAt = GO): RaceView => ({ goAt, seed: 1, poseHz: 10, runners: [runner(8), runner(ME, mine)], ai: [], aiClass: 'S', deadlineMs: null });
const view = (r: RaceView | null, phase: RoomView['phase'] = 'race', you: number | null = ME): RoomLinkView =>
  ({ code: '482913', link: { at: 'on' }, you, room: { phase, race: r } as unknown as RoomView }) as RoomLinkView;

const at = (now: number) => ({ time: { now: () => now }, send: vi.fn(() => true) });

describe('RaceDoor — 지금 달리러 나가야 할 판', () => {
  /** 대기실에 있던 사람이 now에 view를 본다. */
  const seen = (v: RoomLinkView | null, now: number): RaceView | null => {
    const door = new RaceDoor(), client = at(now);
    door.next(view(null, 'lobby'), client);
    return door.next(v, client);
  };

  it('방이 출발했고 내가 달리는 사람이면 그 판이다. 출발 신호가 지났어도(늦게 들은 사람) 들어간다', () => {
    const r = race();
    expect(seen(view(r), GO - 7000)).toBe(r);
    expect(seen(view(r), GO + 12_000)).toBe(r);
    expect(seen(view(r), -Infinity), '아직 서버 시각을 모른다').toBe(r);
  });

  it('구경하는 사람 · 대기실 · 결과 · 방이 아님', () => {
    expect(seen(view({ ...race(), runners: [runner(8), runner(9)] }), GO)).toBeNull();
    expect(seen(view(null, 'lobby'), GO)).toBeNull();
    expect(seen(view(race(), 'results'), GO)).toBeNull();
    expect(seen(null, GO)).toBeNull();
    expect(seen(view(race(), 'race', null), GO)).toBeNull();
  });

  it('한 판에 한 번만 나간다: 포기하고 돌아온 대기실에서 다시 끌려가지 않는다. 다음 판에는 나간다', () => {
    const door = new RaceDoor(), client = at(GO - 5000), next = race({}, GO + 200_000);
    door.next(view(null, 'lobby'), client);
    expect(door.next(view(race()), client)).not.toBeNull();
    expect(door.next(view(race()), client)).toBeNull();
    expect(door.next(view(race(), 'results'), client)).toBeNull();
    expect(door.next(view(null, 'lobby'), client)).toBeNull();
    expect(door.next(view(next), client)).toBe(next);
  });

  it('이미 끝낸 판에는 들어가지 않는다', () => {
    expect(seen(view(race({ out: true })), GO + 5000)).toBeNull();
    expect(seen(view(race({ ms: 80_000 })), GO + 90_000)).toBeNull();
  });

  it('30초 넘게 지난 판에는 들어가지 않고 멈춘 것을 한 번 알린다: 알리지 않으면 방은 내가 달리는 줄 알고 모두가 끝까지 기다린다', () => {
    expect(seen(view(race()), GO + 30_000)).not.toBeNull();
    const door = new RaceDoor(), client = at(GO + 30_100);
    door.next(view(null, 'lobby'), client);
    expect(door.next(view(race()), client)).toBeNull();
    expect(client.send.mock.calls).toEqual([[{ t: 'stop', distance: 0 }]]);
    expect(door.next(view(race()), client)).toBeNull();
    expect(client.send, '방이 답하기 전에 다른 소식이 와도').toHaveBeenCalledOnce();
  });

  it('내가 달리는 사람이 아니거나 이미 멈춘 판이면 늦었어도 알리지 않는다. 제때 들어간 판도', () => {
    const quiet = (v: RoomLinkView, now: number): void => {
      const door = new RaceDoor(), client = at(now);
      door.next(view(null, 'lobby'), client);
      door.next(v, client);
      expect(client.send).not.toHaveBeenCalled();
    };
    quiet(view({ ...race(), runners: [runner(8)] }), GO + 60_000);
    quiet(view(race({ out: true })), GO + 60_000);
    quiet(view(race({ ms: 50_000 })), GO + 60_000);
    quiet(view(race()), GO + 5000);
  });

  it('새로 고쳤거나 다른 창에서 이어 연 사람: 처음 본 방에서 이미 돌던 판은 이어 달릴 수 없다(완주 못 함). 끊겼다 이은 사람은 들어간다', () => {
    const door = new RaceDoor(), client = at(GO - 4000), r = race();
    expect(door.next(view(null, 'lobby', null), null)).toBeNull();
    expect(door.next({ ...view(null), room: null } as RoomLinkView, client), '들어가는 중').toBeNull();
    expect(door.next(view(r), client), '방이 아직 내가 멈춘 것을 모른다').toBeNull();
    expect(door.next(view(r), client)).toBeNull();
    const again = new RaceDoor();
    again.next(view(null, 'lobby'), client);
    again.next({ ...view(null, 'lobby'), link: { at: 'again', tries: 1, nextAt: null } } as RoomLinkView, client);
    expect(again.next(view(r), client)).toBe(r);
  });
});

describe('turnsIn — 카메라가 내 차 뒤로 돌아 들어가나(아니면 짧게 어두워졌다 밝아진다)', () => {
  const ready: Lobby = { shown: true, settled: true, seated: true, hood: false, still: false, leadMs: 6900 };

  it('대기실에 다 서 있고 시간이 남았으면 돈다', () => {
    expect(turnsIn(ready)).toBe(true);
    expect(turnsIn({ ...ready, leadMs: TURN_LEAD_MS })).toBe(true);
  });

  it.each<[string, Partial<Lobby>]>([
    ['움직임 줄이기', { still: true }],
    ['대기실이 보이지 않는다(차고에서 · 다시 열려서)', { shown: false }],
    ['차가 바뀌거나 배경이 바뀌느라 어두워지는 중', { settled: false }],
    ['누군가를 빼고 출발해 자리가 당겨졌다', { seated: false }],
    ['운전석 시점: 내 차를 뚫고 들어가야 한다', { hood: true }],
    ['늦게 들었다', { leadMs: TURN_LEAD_MS - 1 }],
    ['서버 시각을 모른다', { leadMs: Infinity }],
  ])('%s', (_, change) => {
    expect(turnsIn({ ...ready, ...change })).toBe(false);
  });
});
