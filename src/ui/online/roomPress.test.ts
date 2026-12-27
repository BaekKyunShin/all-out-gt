import { describe, expect, it } from 'vitest';
import { roomAi } from '../../app/room/roomAi';
import type { RoomConfig, RoomView, SeatView } from '../../online/room/protocol';
import { classCapOf, classesUpTo } from './classLimit';
import type { ChatLine } from './roomChat';
import { armedKey, LOBBY_START, lobbyView, type Lobby, type LobbyFocus, type LobbyUi } from './roomModel';
import { arrived, canAskNow, carChosen, chatScrolled, copied, focusOn, limited, nextChange, pressEnter, pressEsc, seeRoom, type LobbyAct } from './roomPress';

/** 대기실에서 누르는 일: 두 번 누르기 · 잘못 누르기 막기 · 사람을 따라가는 포커스. */

const T0 = Date.UTC(2026, 11, 22, 3); // 한국 시각 정오
const seat = (id: number, nick: string, more: Partial<SeatView> = {}): SeatView =>
  ({ id, nick, slot: id - 11, carId: 'nissan-gtr-nismo', paint: null, carClass: 'A', wins: 0, ready: true, away: null, pct: null, lost: false, build: '2.1', ...more });
const HOST = seat(11, 'Kyun', { ready: false });
const TURTLE = seat(12, '달리는거북이');
const MINSU = seat(13, '민수_02', { ready: false });
const CONFIG: RoomConfig = { trackId: 'coast', laps: 2, timeOfDay: 'sunset', weather: 'clear', classes: null, bump: true };
const roomOf = (seats: readonly SeatView[], more: Partial<RoomView> = {}): RoomView =>
  ({ code: '482913', hostId: 11, phase: 'lobby', raceNo: 0, config: CONFIG, seats: [...seats], grid: seats.map((s) => s.id), ai: [], race: null, results: null, resultsUntil: null, ...more });
const lobby = (room: RoomView, me = 11, more: Partial<Lobby> = {}): Lobby =>
  ({ room, me, link: { at: 'on' }, ai: room.ai.map((n) => roomAi(room.code, n, 'A')), cap: classCapOf(room.config.classes), chat: [], origin: '', mac: false, ...more });
const RACING: Pick<RoomView, 'phase' | 'race'> = { phase: 'race', race: { goAt: 0, seed: 1, runners: [], ai: [], aiClass: 'S', deadlineMs: null } };

/** 화면 하나를 손으로 몰아 본다: 시각을 밀고, 누르고, 방을 바꾼다. */
class Desk {
  l: Lobby;
  ui: LobbyUi = LOBBY_START;
  now = T0;
  constructor(room: RoomView, me = 11) {
    this.l = lobby(room, me);
  }
  wait(ms: number): this {
    this.now += ms;
    return this;
  }
  focus(key: LobbyFocus): this {
    this.ui = focusOn(this.ui, key);
    return this;
  }
  enter(): LobbyAct | null {
    const { ui, act } = pressEnter(this.l, this.ui, this.now);
    this.ui = ui;
    return act;
  }
  esc(): LobbyAct | null {
    const { ui, act } = pressEsc(this.ui, this.now);
    this.ui = ui;
    return act;
  }
  room(room: RoomView, more: Partial<Lobby> = {}): this {
    const next = lobby(room, this.l.me, more);
    this.ui = seeRoom(this.ui, this.l, next, this.now);
    this.l = next;
    return this;
  }
  get view() { return lobbyView(this.l, this.ui, this.now); }
  get go(): string { return [this.view.go.nick, this.view.go.label].filter(Boolean).join(' '); }
}
const send = (msg: object): object => ({ t: 'send', msg });

describe('출발', () => {
  it('모두 준비했으면 한 번에 출발한다', () => {
    expect(new Desk(roomOf([HOST, TURTLE])).enter()).toEqual(send({ t: 'start', without: [] }));
  });

  it('덜 됐으면 「민수_02 빼고 출발」로 바뀌고, 한 번 더 누르면 그 사람을 빼고 출발한다', () => {
    const d = new Desk(roomOf([HOST, TURTLE, MINSU]));
    expect(d.enter()).toBeNull();
    expect(d.go).toBe('민수_02 빼고 출발');
    expect(d.wait(500).enter()).toEqual(send({ t: 'start', without: [13] }));
    expect(d.go).toBe('출발');
  });

  it('3초가 지나면 풀려, 다시 누르면 처음부터다', () => {
    const d = new Desk(roomOf([HOST, TURTLE, MINSU]));
    d.enter();
    expect(d.wait(3000).go).toBe('출발');
    expect(d.enter()).toBeNull();
    expect(d.go).toBe('민수_02 빼고 출발');
  });

  it('포커스를 옮기면 풀린다', () => {
    const d = new Desk(roomOf([HOST, TURTLE, MINSU]));
    d.enter();
    expect(d.focus('car').focus('go').wait(600).go).toBe('출발');
    expect(d.enter()).toBeNull();
  });

  it('기다리던 사람이 달라지면 풀린다 — 새로 온 사람을 모르고 두고 가지 않는다', () => {
    const d = new Desk(roomOf([HOST, TURTLE, MINSU]));
    d.enter();
    d.wait(600).room(roomOf([HOST, TURTLE, MINSU, seat(14, '새벽질주', { ready: false })]));
    expect(d.go).toBe('출발');
    expect(d.enter()).toBeNull();
    expect(d.go).toBe('2명 빼고 출발');
    expect(d.wait(500).enter()).toEqual(send({ t: 'start', without: [13, 14] }));
  });

  it('받는 중인 퍼센트가 오르는 것만으로는 풀리지 않는다', () => {
    const loading = (pct: number): RoomView => roomOf([HOST, TURTLE, { ...MINSU, away: 'loading', pct }]);
    const d = new Desk(loading(10));
    d.enter();
    expect(d.wait(200).room(loading(60)).go).toBe('민수_02 빼고 출발');
  });

  it('둘뿐인데 상대가 준비 전이면 확인으로 바뀌지 않고 그 사람의 줄이 잠깐 밝아진다', () => {
    const d = new Desk(roomOf([HOST, MINSU]));
    expect(d.enter()).toBeNull();
    expect(d.go).toBe('출발');
    expect(d.view.rows.map((r) => r.called)).toEqual([false, true]);
    expect(d.wait(900).view.rows.some((r) => r.called)).toBe(false);
    expect(d.enter()).toBeNull();
  });

  it('여럿이어도 준비한 사람이 하나도 없으면 같다', () => {
    const d = new Desk(roomOf([HOST, MINSU, { ...TURTLE, ready: false }], { ai: [0] }));
    d.enter();
    expect(d.view.rows.map((r) => r.called)).toEqual([false, true, true, false]);
  });

  it('끊긴 사람: 말로는 묻지만, 방에 보내는 명단에는 넣지 않는다(방은 이어진 사람만 센다)', () => {
    const d = new Desk(roomOf([HOST, TURTLE, { ...MINSU, lost: true, build: '' }]));
    d.enter();
    expect(d.go).toBe('민수_02 빼고 출발');
    expect(d.wait(500).enter()).toEqual(send({ t: 'start', without: [] }));
  });

  it('준비한 사람의 게임이 옛 버전이면 뺄 수 없다: 그 줄을 밝힌다. 준비 전이면 빼고 출발한다', () => {
    const d = new Desk(roomOf([HOST, TURTLE, { ...MINSU, ready: true, build: '1.1' }]));
    expect(d.enter()).toBeNull();
    expect(d.view.rows.map((r) => r.called)).toEqual([false, false, true]);
    d.room(roomOf([HOST, TURTLE, { ...MINSU, build: '1.1' }])).enter();
    expect(d.wait(500).enter()).toEqual(send({ t: 'start', without: [13] }));
  });

  it('내 게임이 옛 버전이면 방에 보내지 않고 새로 고친다. 막 바뀐 버튼은 누르던 Enter를 듣지 않는다', () => {
    const d = new Desk(roomOf([{ ...HOST, build: '1.1' }, { ...TURTLE, build: '1.1' }]));
    expect(d.go).toBe('출발');
    d.room(roomOf([{ ...HOST, build: '1.1' }, TURTLE]));
    expect(d.go).toBe('새로 고침');
    expect(d.enter()).toBeNull();
    expect(d.wait(500).enter()).toEqual({ t: 'reload' });
    expect(new Desk(roomOf([HOST, { ...TURTLE, build: '1.1' }]), 12).enter()).toEqual({ t: 'reload' });
  });

  it('달릴 사람끼리 버전이 같으면 막지 않는다: 준비 전인 사람이 더 새 버전이면 그 사람을 빼고 출발한다', () => {
    const d = new Desk(roomOf([HOST, TURTLE, { ...MINSU, build: '2.2' }]));
    expect(d.view.rows.map((r) => r.text)).toEqual(['새로 고침 필요', '새로 고침 필요', '준비 전']);
    expect(d.view.go.sub).toBe('1명 기다리는 중');
    expect(d.enter()).toBeNull();
    expect(d.go).toBe('민수_02 빼고 출발');
    expect(d.wait(500).enter()).toEqual(send({ t: 'start', without: [13] }));
  });

  it('레이스 중에 먼저 돌아온 방장의 「출발」은 아무 일도 하지 않는다. 대기실로 바뀐 직후의 Enter도 듣지 않는다', () => {
    const d = new Desk(roomOf([HOST, TURTLE], RACING));
    expect(d.enter()).toBeNull();
    expect(d.ui).toEqual(LOBBY_START);
    d.room(roomOf([HOST, TURTLE]));
    expect(d.wait(499).enter()).toBeNull();
    expect(d.wait(1).enter()).toEqual(send({ t: 'start', without: [] }));
  });

  it('이용이 많아 막히면 까닭이 뜨고, 다음 판이 열리면(또는 방장이 아니게 되면) 지운다', () => {
    const room = roomOf([HOST, TURTLE]);
    const d = new Desk(room);
    d.ui = limited(d.ui, d.now);
    expect(d.view.note?.text).toBe('이용이 많아 내일 오전 9시부터 출발할 수 있습니다.');
    expect(d.room({ ...room, hostId: 12 }).ui.limitedAt).toBeNull();
    d.ui = limited(d.ui, d.now);
    expect(d.room({ ...room, ...RACING, raceNo: 1 }).ui.limitedAt).toBeNull();
  });
});

describe('손님의 버튼', () => {
  const guest = (more: Partial<SeatView>, room: Partial<RoomView> = {}): RoomView => roomOf([HOST, { ...TURTLE, ...more }], room);

  it('준비 → 준비 취소. 바뀐 직후 0.5초의 Enter는 듣지 않아 연타로 풀리지 않는다', () => {
    const d = new Desk(guest({ ready: false }), 12);
    expect(d.enter()).toEqual(send({ t: 'ready', on: true }));
    d.wait(60).room(guest({ ready: true }));
    expect(d.go).toBe('준비 취소');
    expect(d.wait(499).enter()).toBeNull();
    expect(d.wait(1).enter()).toEqual(send({ t: 'ready', on: false }));
  });

  it('불러오는 중에는 눌러도 아무 일이 없고, 다 받자마자의 「준비」는 바로 듣는다(잘못 누를 것이 없었다)', () => {
    const d = new Desk(guest({ ready: false, away: 'loading', pct: 99 }), 12);
    expect(d.enter()).toBeNull();
    d.room(guest({ ready: false }));
    expect(d.enter()).toEqual(send({ t: 'ready', on: true }));
  });

  it('불러오다 방장이 되어 「출발」로 바뀐 직후의 Enter는 듣지 않는다', () => {
    const loading = seat(12, '달리는거북이', { ready: false, away: 'loading', pct: 40 });
    const d = new Desk(roomOf([HOST, loading, { ...MINSU, ready: true }]), 12);
    d.room(roomOf([loading, { ...MINSU, ready: true }], { hostId: 12 }));
    expect(d.go).toBe('출발');
    expect(d.wait(499).enter()).toBeNull();
    expect(d.wait(1).enter()).toEqual(send({ t: 'start', without: [] }));
  });

  it('등급에 걸리면 차고로 간다', () => {
    const d = new Desk(guest({ ready: false, carClass: 'S' }, { config: { ...CONFIG, classes: classesUpTo('A') } }), 12);
    expect(d.enter()).toEqual({ t: 'garage' });
  });

  it('준비했는데 방장이 설정을 바꿔 풀렸다: 까닭 한 줄과 바뀐 낱말. 다시 준비하면 지운다', () => {
    const d = new Desk(guest({ ready: true }), 12);
    const changed = { config: { ...CONFIG, laps: 3 } };
    d.room(guest({ ready: false }, changed));
    expect(d.view.note?.text).toBe('방장이 설정을 바꿨습니다. 다시 준비해 주세요.');
    expect(d.view.setup.filter((w) => w.fresh).map((w) => w.text)).toEqual(['3랩']);
    // 잇달아 바꾸면 방금 바뀐 것들이 함께 밝다
    d.wait(1000).room(guest({ ready: false }, { config: { ...changed.config, weather: 'snow' } }));
    expect(d.view.setup.filter((w) => w.fresh).map((w) => w.text)).toEqual(['3랩', '눈']);
    expect(d.view.note).not.toBeNull();
    d.wait(3000).room(guest({ ready: true }, { config: { ...changed.config, weather: 'snow' } }));
    expect(d.view.note).toBeNull();
    expect(d.view.setup.some((w) => w.fresh)).toBe(false);
  });

  it('준비하지 않았던 사람 · 내가 스스로 푼 준비에는 그 까닭을 붙이지 않는다', () => {
    const notReady = new Desk(guest({ ready: false }), 12).room(guest({ ready: false }, { config: { ...CONFIG, laps: 3 } }));
    expect(notReady.view.note).toBeNull();
    expect(notReady.view.setup.some((w) => w.fresh)).toBe(true);
    expect(new Desk(guest({ ready: true }), 12).room(guest({ ready: false })).view.note).toBeNull();
  });

  it('그 까닭은 내가 방장이 되거나 판이 시작되면 지난 일이다', () => {
    const reset = (): Desk => new Desk(guest({ ready: true }), 12).room(guest({ ready: false }, { config: { ...CONFIG, laps: 3 } }));
    const laps3 = { config: { ...CONFIG, laps: 3 } };
    expect(reset().ui.reset).toBe(true);
    expect(reset().room(guest({ ready: false }, { ...laps3, hostId: 12 })).ui.reset).toBe(false);
    expect(reset().room(guest({ ready: false }, { ...laps3, ...RACING, raceNo: 1 })).ui.reset).toBe(false);
  });

  it('등급 제한이 바뀌면 그 낱말이 밝다', () => {
    const d = new Desk(guest({ ready: false }), 12).room(guest({ ready: false }, { config: { ...CONFIG, classes: classesUpTo('B') } }));
    expect(d.view.setup.at(-1)).toEqual({ key: 'classes', text: 'B 등급만', fresh: true });
  });
});

describe('내보내기 · AI', () => {
  const room = roomOf([HOST, TURTLE, MINSU]);

  it('내보내기는 두 번 누른다', () => {
    const d = new Desk(room).focus('seat:13');
    expect(d.enter()).toBeNull();
    expect(d.view.rows.map((r) => r.armed)).toEqual([false, false, true]);
    expect(d.wait(500).enter()).toEqual(send({ t: 'kick', id: 13 }));
    expect(d.view.rows.some((r) => r.armed)).toBe(false);
  });

  it.each([['내보내기', 'seat:13', { t: 'kick', id: 13 }], ['빼고 출발', 'go', { t: 'start', without: [13] }]] as const)('「%s」: 연달아 눌러도 하지 않는다. 마지막 누름부터 0.5초가 지나야 다음 것을 듣고, 묻는 3초는 늘지 않는다', (_what, key, msg) => {
    const asking = (l: Desk): boolean => armedKey(l.ui, l.now) === key;
    const d = new Desk(room).focus(key);
    for (let k = 0; k < 20; k++) expect(d.wait(k && 300).enter(), `${k}번째`).toBeNull();
    expect(asking(d)).toBe(true);
    expect(d.wait(499).enter()).toBeNull();
    expect(d.wait(500).enter()).toEqual(send(msg));

    const slow = new Desk(room).focus(key);
    slow.enter();
    for (let k = 0; k < 9; k++) slow.wait(300).enter();
    expect([asking(slow), asking(slow.wait(300))]).toEqual([true, false]);
  });

  it('다른 줄로 옮기거나 · 3초가 지나거나 · 그 사람의 상태가 바뀌면 풀린다. 남의 상태가 바뀐 것으로는 풀리지 않는다', () => {
    const armed = (): Desk => {
      const d = new Desk(room).focus('seat:13');
      d.enter();
      return d.wait(600);
    };
    expect(armed().focus('seat:12').enter()).toBeNull();
    expect(armed().wait(2400).enter()).toBeNull();
    expect(armed().room(roomOf([HOST, TURTLE, { ...MINSU, ready: true }])).enter()).toBeNull();
    expect(armed().room(roomOf([HOST, { ...TURTLE, ready: false }, MINSU])).enter()).toEqual(send({ t: 'kick', id: 13 }));
  });

  it('윗사람이 나가 줄이 당겨져도 포커스와 확인은 그 사람을 따라간다(엉뚱한 사람을 내보내지 않는다)', () => {
    const d = new Desk(room).focus('seat:13');
    d.enter();
    d.wait(600).room(roomOf([HOST, MINSU]));
    expect(d.ui.focus).toBe('seat:13');
    expect(d.enter()).toEqual(send({ t: 'kick', id: 13 }));
  });

  it('고른 사람이 나가면 바로 윗줄로 가고, 그 직후의 Enter는 듣지 않는다', () => {
    const d = new Desk(room).focus('seat:13');
    d.enter();
    d.wait(600).room(roomOf([HOST, TURTLE]));
    expect(d.ui.focus).toBe('seat:12');
    expect(d.wait(499).enter()).toBeNull();
    expect(d.view.rows.some((r) => r.armed)).toBe(false);
  });

  it('가운데 줄이 나가도 맨 위가 아니라 바로 윗줄이다(AI 줄도)', () => {
    const last = seat(14, '새벽질주');
    expect(new Desk(roomOf([HOST, TURTLE, MINSU, last, seat(15, '코너킹')])).focus('seat:14').room(roomOf([HOST, TURTLE, MINSU, seat(15, '코너킹')])).ui.focus).toBe('seat:13');
    expect(new Desk(roomOf([HOST, TURTLE], { ai: [0, 1, 2, 3] })).focus('ai:2').room(roomOf([HOST, TURTLE], { ai: [0, 1, 3] })).ui.focus).toBe('ai:1');
  });

  it('위에 고를 줄이 없으면 아랫줄, 그것도 없으면 주 버튼', () => {
    expect(new Desk(room).focus('seat:12').room(roomOf([HOST, MINSU])).ui.focus).toBe('seat:13');
    expect(new Desk(roomOf([HOST, TURTLE])).focus('seat:12').room(roomOf([HOST])).ui.focus).toBe('go');
  });

  it('AI는 한 번에 넣고 뺀다. 자리가 차서 「AI 차 추가」가 사라지면 주 버튼으로 가되 연타가 출발로 이어지지 않는다', () => {
    const withAi = (n: number): RoomView => roomOf([HOST, TURTLE], { ai: Array.from({ length: n }, (_, i) => i) });
    const d = new Desk(withAi(5)).focus('addAi');
    expect(d.enter()).toEqual(send({ t: 'ai', add: true }));
    d.room(withAi(6));
    expect(d.ui.focus).toBe('go');
    expect(d.wait(200).enter()).toBeNull();
    expect(d.focus('ai:5').enter()).toEqual(send({ t: 'ai', remove: 5 }));
    expect(d.room(withAi(5)).ui.focus).toBe('ai:4');
  });

  it('방장이 아니게 되면 남의 줄을 놓는다', () => {
    const d = new Desk(room).focus('seat:13');
    d.enter();
    d.room({ ...room, hostId: 12 });
    expect(d.ui).toMatchObject({ focus: 'go', armed: null });
  });
});

describe('초대', () => {
  const alone = roomOf([HOST]);

  it('누르면 복사하고, 됐으면 그 자리에서 2초 동안 「복사했습니다」', () => {
    const d = new Desk(alone);
    expect(d.enter()).toEqual({ t: 'copy' });
    d.ui = copied(d.ui, true, d.now);
    expect([d.go, d.view.waiting]).toEqual(['복사했습니다', true]);
    expect(d.wait(1999).go).toBe('복사했습니다');
    expect([d.wait(1).go, d.view.waiting]).toEqual(['초대 링크 복사', true]);
  });

  it('복사하지 못하면 링크를 보인다. 다시 눌러 되거나, 다른 일을 하거나, 친구가 들어오면 지운다', () => {
    const failed = (): Desk => {
      const d = new Desk(alone);
      d.ui = copied(d.ui, false, d.now);
      return d;
    };
    expect(failed().view.link).toBe('/?room=482913');
    const again = failed();
    again.enter();
    again.ui = copied(again.ui, true, again.now);
    expect(again.view.link).toBeNull();
    const elsewhere = failed().focus('car');
    expect(elsewhere.view.link).not.toBeNull();
    elsewhere.enter();
    expect(elsewhere.view.link).toBeNull();
    expect(failed().room(roomOf([HOST, TURTLE])).view.link).toBeNull();
    // 방의 다른 일로는 지우지 않는다: 링크를 골라 두고 복사하려는 참이다
    expect(failed().room({ ...alone, config: { ...CONFIG, laps: 3 } }).view.link).not.toBeNull();
    const withTurtle = new Desk(roomOf([HOST, TURTLE, MINSU]));
    withTurtle.ui = copied(withTurtle.ui, false, withTurtle.now);
    expect(withTurtle.room(roomOf([HOST, TURTLE])).view.link).not.toBeNull();
  });

  it('둘째 사람이 들어와 「초대 링크 복사」가 「출발」로 바뀐 직후의 Enter는 듣지 않는다', () => {
    const d = new Desk(alone).room(roomOf([HOST, TURTLE]));
    expect(d.go).toBe('출발');
    expect(d.wait(499).enter()).toBeNull();
    expect(d.wait(1).enter()).toEqual(send({ t: 'start', without: [] }));
  });

  it('목록의 초대 줄도 같은 일을 한다', () => {
    expect(new Desk(roomOf([HOST, TURTLE])).focus('invite').enter()).toEqual({ t: 'copy' });
  });
});

describe('나가기 · 채팅 · 다른 화면', () => {
  const room = roomOf([HOST, TURTLE, MINSU]);

  it('Esc 두 번이면 나간다(3초가 지나면 처음부터)', () => {
    const d = new Desk(room);
    expect(d.esc()).toBeNull();
    expect(d.view.asking).toBe(true);
    expect(d.wait(500).esc()).toEqual({ t: 'leave' });
    d.wait(1000).esc();
    expect(d.wait(3000).esc()).toBeNull();
    expect(d.view.asking).toBe(true);
  });

  it('Esc를 연달아 눌러도 나가지 않는다: 마지막 누름부터 0.5초가 지나야 다음 것을 듣고, 묻는 3초는 늘지 않는다', () => {
    const d = new Desk(room);
    for (let k = 0; k < 8; k++) expect(d.wait(k && 300).esc(), `${k}번째`).toBeNull();
    expect(d.view.asking).toBe(true);
    expect(d.wait(500).esc()).toEqual({ t: 'leave' });

    const slow = new Desk(room);
    slow.esc();
    for (let k = 0; k < 9; k++) slow.wait(300).esc();
    expect([slow.view.asking, slow.wait(300).view.asking]).toEqual([true, false]);
  });

  it('대기실 화면에 막 왔으면 0.5초는 Esc를 듣지 않는다: 레이스를 포기하던 연타가 방 나가기로 이어지지 않게', () => {
    const d = new Desk(room);
    d.ui = arrived(d.ui, d.now, false);
    expect(d.wait(499).esc()).toBeNull();
    expect(d.view.asking).toBe(false);
    expect(d.wait(499).esc()).toBeNull();
    expect(d.view.asking, '이어지는 연타').toBe(false);
    d.wait(500).esc();
    expect(d.view.asking).toBe(true);
  });

  it('차를 다 고르고 오면 주 버튼에 서고 0.5초는 Enter를 듣지 않는다: 고르던 Enter가 준비 · 출발까지 누르지 않게. 묻던 것은 걷는다', () => {
    for (const [r, me, act] of [
      [roomOf([HOST, TURTLE]), 11, send({ t: 'start', without: [] })],
      [roomOf([HOST, { ...TURTLE, ready: false }]), 12, send({ t: 'ready', on: true })],
    ] as const) {
      const d = new Desk(r, me).focus('car');
      d.ui = arrived(carChosen(d.ui, d.now), d.now, false);
      expect([d.ui.focus, d.ui.armed]).toEqual(['go', null]);
      expect([d.enter(), d.wait(499).enter(), d.wait(1).enter()]).toEqual([null, null, act]);
    }
  });

  it('끊긴 사이에 다 고르고 왔어도 주 버튼에 있다: 다시 이어질 때 「차 바꾸기」로 끌려가지 않는다', () => {
    const again = { link: { at: 'again' } } as const;
    const d = new Desk(room).focus('car').room(room, again);
    d.ui = carChosen(d.ui, d.now);
    expect(d.wait(1200).room(room).ui.focus).toBe('go');
  });

  it('판에서 돌아왔으면 0.5초는 Enter도 듣지 않는다: 결과표에서 누르던 Enter가 출발 · 준비 · 치다 만 채팅으로 이어지지 않게. 차고처럼 스스로 다녀온 화면에서는 바로 듣는다', () => {
    const ready = roomOf([HOST, TURTLE]), idle = roomOf([HOST, { ...TURTLE, ready: false }]);
    const back = (r: RoomView, me: number, key: LobbyFocus, raced: boolean): Desk => {
      const d = new Desk(r, me).focus(key);
      d.ui = arrived(d.ui, d.now, raced);
      return d;
    };
    for (const [r, me, key, act] of [
      [ready, 11, 'go', send({ t: 'start', without: [] })],
      [idle, 12, 'go', send({ t: 'ready', on: true })],
      [ready, 11, 'chat', { t: 'chat' }],
    ] as const) {
      const d = back(r, me, key, true);
      expect([d.enter(), d.wait(499).enter(), d.wait(1).enter()]).toEqual([null, null, act]);
      expect(back(r, me, key, false).enter()).toEqual(act);
    }
  });

  it('나가기를 묻는 중에 다른 것을 누르거나 옮기면 풀린다. 확인은 하나뿐이다', () => {
    const d = new Desk(room);
    d.enter();
    d.esc();
    expect([d.view.asking, d.go]).toEqual([true, '출발']);
    d.focus('car');
    expect(d.view.asking).toBe(false);
    d.esc();
    expect(d.view.asking, '옮긴 뒤의 Esc는 연타가 아니다').toBe(true);
    expect(d.enter()).toEqual({ t: 'garage' });
    expect(d.view.asking).toBe(false);
  });

  it('나가기를 묻는 중에 방이 바뀌어도 풀리지 않는다. 연결이 끊겼을 때도 나갈 수 있다', () => {
    const d = new Desk(room);
    d.esc();
    d.wait(600).room(roomOf([HOST, TURTLE]), { link: { at: 'again' } });
    expect(d.esc()).toEqual({ t: 'leave' });
  });

  it('채팅 칸에서 Enter는 보내기, Esc는 칸 밖으로 — 방 나가기가 아니다', () => {
    const d = new Desk(room).focus('chat');
    expect(d.enter()).toEqual({ t: 'chat' });
    expect(d.enter()).toEqual({ t: 'chat' });
    expect(d.esc()).toBeNull();
    expect([d.ui.focus, d.view.asking]).toEqual(['go', false]);
  });

  it('치는 동안 방이 바뀌어도 칸에 머물고 Enter는 여전히 보내기다', () => {
    const d = new Desk(roomOf([HOST, TURTLE]), 12).focus('chat').room({ ...roomOf([HOST, { ...TURTLE, ready: false }]), hostId: 12 });
    expect([d.ui.focus, d.enter()]).toEqual(['chat', { t: 'chat' }]);
    // 혼자 남으면 채팅이 사라진다
    expect(d.room({ ...roomOf([TURTLE]), hostId: 12 }).ui.focus).toBe('go');
  });

  it('차 바꾸기 · 레이스 설정', () => {
    expect(new Desk(room).focus('car').enter()).toEqual({ t: 'garage' });
    expect(new Desk(room).focus('setup').enter()).toEqual({ t: 'setup' });
  });

  const AGAIN = { link: { at: 'again' } } as const, OFF = { link: { at: 'off' } } as const;

  it('연결이 끊기면 확인이 풀리고 포커스가 주 버튼으로 온다. 못 이었으면 Enter로 다시 잇고, 이어진 직후의 Enter는 듣지 않는다', () => {
    const ready = roomOf([HOST, TURTLE]);
    const d = new Desk(roomOf([HOST, TURTLE, MINSU]));
    d.enter();
    d.wait(600).room(ready, AGAIN);
    expect(d.ui).toMatchObject({ focus: 'go', armed: null });
    expect(d.wait(600).enter()).toBeNull();
    expect(d.room(ready, OFF).wait(500).enter()).toEqual({ t: 'retry' });
    d.room(ready, { link: { at: 'entering' } }).wait(600).room(ready);
    expect(d.go).toBe('출발');
    expect(d.wait(100).enter()).toBeNull();
    expect(d.wait(400).enter()).toEqual(send({ t: 'start', without: [] }));
  });

  it('손님도 같다: 「다시 연결」을 연타하던 손이 「준비」를 누르지 않는다', () => {
    const idle = roomOf([HOST, { ...TURTLE, ready: false }]);
    const d = new Desk(idle, 12).room(idle, OFF).wait(600);
    expect(d.enter()).toEqual({ t: 'retry' });
    d.room(idle, { link: { at: 'entering' } }).wait(600).room(idle);
    expect([d.go, d.wait(499).enter()]).toEqual(['준비', null]);
    expect(d.wait(1).enter()).toEqual(send({ t: 'ready', on: true }));
  });

  it('채팅을 치다 끊겼다 이어지면 채팅 칸으로 돌아간다: 이어서 친 Space · Enter가 출발시키거나 준비를 풀지 않게', () => {
    for (const me of [11, 12]) {
      const ready = roomOf([HOST, TURTLE]);
      const d = new Desk(ready, me).focus('chat').room(ready, AGAIN);
      expect(d.ui.focus).toBe('go');
      expect(d.wait(700).enter()).toBeNull();
      d.wait(500).room(ready);
      expect(d.ui.focus).toBe('chat');
      expect(d.wait(501).enter()).toEqual({ t: 'chat' });
    }
  });

  it('「다시 연결」을 눌러 이은 뒤에도 있던 데로 돌아간다. 한 번 돌아가고 나면 지난 일이다', () => {
    const d = new Desk(room).focus('chat').room(room, AGAIN).wait(9000).room(room, OFF).wait(600);
    expect(d.enter()).toEqual({ t: 'retry' });
    expect(d.room(room, { link: { at: 'entering' } }).wait(300).room(room).ui.focus).toBe('chat');
    d.focus('go').room(room, AGAIN).wait(1000).room(room);
    expect(d.ui.focus).toBe('go');
  });

  it('다른 버튼이나 줄에 있었어도 돌아가되, 묻던 것은 처음부터이고 그 직후의 Enter는 듣지 않는다', () => {
    const d = new Desk(room).focus('seat:13');
    d.enter();
    d.wait(600).room(room, AGAIN).wait(600).room(room);
    expect(d.ui).toMatchObject({ focus: 'seat:13', armed: null });
    expect(d.wait(499).enter()).toBeNull();
    expect(d.ui.armed).toBeNull();
    expect(new Desk(room).focus('car').room(room, AGAIN).wait(1200).room(room).wait(500).enter()).toEqual({ t: 'garage' });
  });

  it('끊긴 사이에 있던 것이 사라졌으면(혼자 남아 채팅이 없다 · 그 사람이 나갔다) 주 버튼에 남고, 나중에 생겨도 끌려가지 않는다', () => {
    const d = new Desk(room).focus('chat').room(room, AGAIN).wait(1200).room(roomOf([HOST]));
    expect(d.ui.focus).toBe('go');
    expect(d.wait(5000).room(room).ui.focus).toBe('go');
    expect(new Desk(room).focus('seat:13').room(room, AGAIN).wait(1200).room(roomOf([HOST, TURTLE])).ui.focus).toBe('go');
  });

  it('「빼고 출발」을 묻는 중에 잠깐 끊겼다 이어지면 처음부터 묻는다', () => {
    const d = new Desk(room);
    d.enter();
    d.wait(100).room(room, { link: { at: 'again' } }).wait(600).room(room);
    expect(d.go).toBe('출발');
  });

  it('지난 말을 올려 보기 시작한 때부터 온 말만 「새 메시지」다. 바닥으로 오면 지운다', () => {
    const line = (text: string): ChatLine => ({ nick: 'Kyun', color: null, text });
    const chat = [line('1'), line('2')];
    let ui = chatScrolled(LOBBY_START, chat, false);
    const fresh = (lines: ChatLine[]): boolean => lobbyView(lobby(room, 11, { chat: lines }), ui, T0).chat!.fresh;
    expect(fresh(chat)).toBe(false);
    const more = [...chat, line('3')];
    expect(fresh(more)).toBe(true);
    expect(chatScrolled(ui, more, false)).toBe(ui); // 더 올려 본다: 못 본 말은 그대로다
    ui = chatScrolled(ui, more, true);
    expect(fresh(more)).toBe(false);
    expect(chatScrolled(ui, more, true)).toBe(ui); // 휠은 자주 온다: 바뀐 것이 없으면 다시 그리지 않게
  });
});

describe('다음에 다시 그릴 때', () => {
  it('저절로 바뀌는 것이 없으면 null, 있으면 가장 이른 때', () => {
    expect(nextChange(LOBBY_START, T0)).toBeNull();
    const ui: LobbyUi = { ...LOBBY_START, armed: { key: 'leave', at: T0 }, copiedUntil: T0 + 2000, called: { ids: [1], until: T0 + 900 }, changed: { keys: ['laps'], until: T0 + 2400 } };
    const seen: number[] = [];
    for (let at = nextChange(ui, T0); at !== null; at = nextChange(ui, at)) seen.push(at - T0);
    expect(seen).toEqual([900, 2000, 2400, 3000]);
  });

  it('이용이 많아 막힌 줄은 한국 시각 자정에 「오늘」이 되고 오전 9시에 풀린다', () => {
    const HOUR = 3_600_000;
    const ui = limited(LOBBY_START, T0);
    expect(nextChange(ui, T0)).toBe(T0 + 12 * HOUR);
    expect(nextChange(ui, T0 + 12 * HOUR)).toBe(T0 + 21 * HOUR);
    expect(nextChange(ui, T0 + 21 * HOUR)).toBeNull();
  });
});

describe('canAskNow — 방의 일을 끊고 딴것을 물어도 되는 때', () => {
  const asks = (l: Lobby, ui: LobbyUi = LOBBY_START, now = T0): boolean => canAskNow(l, ui, now);

  it('아직 아무도 기다리지 않을 때: 준비하지 않은 손님, 준비한 손님이 없는 방장', () => {
    expect(asks(lobby(roomOf([HOST])))).toBe(true);
    expect(asks(lobby(roomOf([HOST, MINSU])))).toBe(true);
    expect(asks(lobby(roomOf([HOST, TURTLE, MINSU]), MINSU.id))).toBe(true);
    expect(asks(lobby(roomOf([HOST, TURTLE, MINSU])))).toBe(false);
    expect(asks(lobby(roomOf([HOST, TURTLE, MINSU]), TURTLE.id))).toBe(false);
  });

  it('채팅을 치거나 두 번 누르기의 사이, 끊긴 동안, 판이 도는 동안에는 묻지 않는다', () => {
    const l = lobby(roomOf([HOST, MINSU]));
    expect(asks(l, focusOn(LOBBY_START, 'chat'))).toBe(false);
    const { ui } = pressEsc(LOBBY_START, T0);
    expect([asks(l, ui, T0 + 1000), asks(l, ui, T0 + 3000)]).toEqual([false, true]);
    expect(asks({ ...l, link: { at: 'again' } })).toBe(false);
    expect(asks(lobby(roomOf([HOST, MINSU], RACING)))).toBe(false);
  });

  it('복사가 막혀 초대 링크를 선택해 둔 동안에는 묻지 않는다: 화면이 바뀌면 「⌘C를 눌러 주세요」대로 눌러도 복사되지 않는다', () => {
    const l = lobby(roomOf([HOST]));
    expect(asks(l, copied(LOBBY_START, false, T0))).toBe(false);
    expect(asks(l, copied(LOBBY_START, true, T0))).toBe(true);
  });
});
