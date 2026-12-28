import { describe, expect, it } from 'vitest';
import { roomAi } from '../../app/room/roomAi';
import { carById } from '../../data/cars';
import { CHAT_MAX } from '../../online/room/parse';
import type { RoomConfig, RoomView, RunnerView, SeatView } from '../../online/room/protocol';
import { aiClassOf, classCapOf, classesUpTo } from './classLimit';
import { CHAT_KEEP, cutChat, hearChat, type ChatLine } from './roomChat';
import { isOutdated, LOBBY_START, LOBBY_TEXT, lobbyView, rowLabel, type Lobby, type LobbyUi, type LobbyView } from './roomModel';
import { SEAT_TEXT_COLORS } from './seatColors';

/** 대기실 뷰모델: 시안(lab/room.html)의 상태마다 화면을 글로 그려 견준다. 누르는 일은 roomPress.test.ts. */

const KST = (h: number, m = 0): number => Date.UTC(2026, 11, 22, h - 9, m);
const NOON = KST(12);

const seat = (id: number, nick: string, carId: string, more: Partial<SeatView> = {}): SeatView =>
  ({ id, nick, slot: id - 11, carId, paint: null, carClass: carById(carId)!.carClass, wins: 0, ready: false, away: null, pct: null, lost: false, build: '2.1', ...more });
const KYUN = seat(11, 'Kyun', 'lamborghini-aventador-svj', { wins: 2 });
const TURTLE = seat(12, '달리는거북이', 'porsche-911-gt3-rs', { ready: true });
const MINSU = seat(13, '민수_02', 'nissan-gtr-nismo', { wins: 1, away: 'garage' });
const READY = { ready: true, away: null } as const;
const IDLE = { ready: false, away: null } as const;
/** 가장 긴 닉네임(12자). */
const LONG = '한밤중고속도로드리프트왕';
const WAIT = [KYUN, TURTLE, MINSU];
const ALL_READY = [KYUN, TURTLE, { ...MINSU, ...READY }];
const EIGHT = [
  ...ALL_READY,
  seat(14, '새벽질주', 'mclaren-720s', { wins: 3, ready: true }),
  seat(15, LONG, 'audi-r8-v10', { wins: 1, ready: true }),
  seat(16, '코너킹', 'bmw-m4-csl', { away: 'loading', pct: 40 }),
  seat(17, 'NightOwl', 'porsche-taycan-turbo-gt', { wins: 1, ready: true }),
  seat(18, '바다바람', 'mazda-rx7', { away: 'garage' }),
];
const CONFIG: RoomConfig = { trackId: 'coast', laps: 2, timeOfDay: 'sunset', weather: 'clear', classes: null, bump: true };
const UP_TO_A = { config: { ...CONFIG, classes: classesUpTo('A') } };
const ONLY_B = { config: { ...CONFIG, classes: classesUpTo('B') } };

const roomOf = (seats: readonly SeatView[], more: Partial<RoomView> = {}): RoomView =>
  ({ code: '482913', hostId: 11, phase: 'lobby', raceNo: 0, config: CONFIG, seats: [...seats], grid: seats.map((s) => s.id), ai: [], race: null, results: null, resultsUntil: null, ...more });
const lobby = (room: RoomView, me = 11, more: Partial<Lobby> = {}): Lobby => ({
  room, me, link: { at: 'on' }, chat: [], origin: 'https://alloutgt.com', mac: false,
  ai: room.ai.map((n) => roomAi(room.code, n, aiClassOf(room.config.classes, room.seats.find((s) => s.id === room.hostId)?.carClass ?? 'S'))),
  cap: classCapOf(room.config.classes),
  ...more,
});
const race = (runners: Partial<RunnerView>[]): Pick<RoomView, 'phase' | 'race'> => ({
  phase: 'race',
  race: { goAt: 0, seed: 1, ai: [], aiClass: 'S', deadlineMs: null, runners: runners.map((r) => ({ id: 0, nick: '', carId: '', paint: null, laps: 0, ms: null, bestLapMs: null, out: false, ...r })) },
});
const at = (ui: Partial<LobbyUi>): LobbyUi => ({ ...LOBBY_START, ...ui });

/** 화면을 위에서부터 한 줄씩 글로: ● 온 밝기 · ○ 흐린 줄 · ♛ 왕관 · ┃ 빨간 띠가 켜진 버튼 · « » 방금 바뀐 낱말 · ! 주의 색. */
function draw(v: LobbyView): string[] {
  const go = [v.go.check && '✓', v.go.nick, v.go.label, v.go.sub && `(${v.go.sub})`, v.go.busy && '…', v.go.progress !== undefined && `▮${v.go.progress}`];
  return [
    v.setup.map((w) => (w.fresh ? `«${w.text}»` : w.text)).join(' · '),
    ...v.rows.map((r) =>
      [
        `${r.lit ? '●' : '○'} ${r.me ? '나 ' : ''}${r.ai ? 'AI ' : ''}${r.nick}${r.wins === null ? '' : ` 우승 ${r.wins}번`}`,
        `${r.carName}${r.carClass === null ? '' : ` [${r.carClass}]`}`,
        `${r.host ? '♛ ' : ''}${r.lap === null ? r.text : `${r.lap}랩`}`,
        ...(r.act === null ? [] : [`${r.act}${r.armed ? '!' : ''}`]),
      ].join(' | '),
    ),
    ...(v.invite ? [`+ ${v.invite.check ? '✓ ' : ''}${v.invite.label} ${v.code}`] : []),
    ...(v.addAi ? ['+ AI 차 추가'] : []),
    ...(v.note ? [`${v.note.tone === 'warn' ? '!' : '-'} ${v.note.text}`] : []),
    ...(v.link === null ? [] : [v.link]),
    `${v.go.band ? '┃' : ' '}${go.filter(Boolean).join(' ')}${v.car ? ' [차 바꾸기]' : ''}${v.setupButton ? ' [레이스 설정]' : ''}`,
    ...(v.solo ? [`초대 코드 ${v.code}${v.waiting ? ' 친구를 기다리는 중' : ''}`] : []),
    ...(v.chat ? [`채팅${v.chat.fresh ? ' 새 메시지' : ''}`] : []),
    `${v.asking ? '? ' : ''}${v.prompts.map((p) => `${p.keys.join('')} ${p.label}`).join(' · ')}`,
  ];
}
const screen = (l: Lobby, ui: Partial<LobbyUi> = {}, now = NOON): string[] => draw(lobbyView(l, at(ui), now));

const SETUP = '크레센트 베이 서킷 · 2랩 · 노을 · 맑음';
const INVITE = '+ 초대 링크 복사 482 913';
const KEYS = '↑↓ 항목 · ←→ 이동 · Enter 선택 · Esc 나가기';
const HOST_KYUN = '● 나 Kyun 우승 2번 | Aventador [S] | ♛ 방장';
const HOST_ROWS = [HOST_KYUN, '● 달리는거북이 | 911 GT3 RS [A] | 준비 완료 | 내보내기', '○ 민수_02 우승 1번 | GT-R [A] | 차 고르는 중 | 내보내기'];

describe('시안: 방장', () => {
  it('host — 한 사람이 차를 고르는 중. 누가 아직인지는 흐린 줄이, 몇 명인지는 버튼의 작은 글이 말한다', () => {
    expect(screen(lobby(roomOf(WAIT)))).toEqual([SETUP, ...HOST_ROWS, INVITE, '+ AI 차 추가', ' 출발 (1명 기다리는 중) [차 바꾸기] [레이스 설정]', '채팅', KEYS]);
  });

  it('hostSkip — 한 번 눌렀다: 「민수_02 빼고 출발」', () => {
    const v = lobbyView(lobby(roomOf(WAIT)), at({ armed: { key: 'go', at: NOON } }), NOON);
    expect(v.go).toEqual({ act: 'start', nick: '민수_02', label: '빼고 출발', band: true });
  });

  it('hostSkipLong — 12자 닉네임은 자르지 않고 따로 넘긴다(자리가 모자라면 화면이 닉네임만 줄인다)', () => {
    const v = lobbyView(lobby(roomOf([KYUN, TURTLE, { ...MINSU, nick: LONG }])), at({ armed: { key: 'go', at: NOON } }), NOON);
    expect(v.go).toMatchObject({ nick: LONG, label: '빼고 출발' });
    expect(v.rows[2]!.nick).toBe(LONG);
  });

  it('hostSkipMany — 둘 이상이면 수로', () => {
    const v = lobbyView(lobby(roomOf(EIGHT)), at({ armed: { key: 'go', at: NOON } }), NOON);
    expect(v.go).toEqual({ act: 'start', label: '2명 빼고 출발', band: true });
  });

  it('hostTwo — 둘뿐인데 상대가 준비 전', () => {
    expect(screen(lobby(roomOf([KYUN, { ...TURTLE, ...IDLE }])))).toEqual([
      SETUP, HOST_KYUN, '○ 달리는거북이 | 911 GT3 RS [A] | 준비 전 | 내보내기', INVITE, '+ AI 차 추가', ' 출발 (1명 기다리는 중) [차 바꾸기] [레이스 설정]', '채팅', KEYS,
    ]);
  });

  it('hostTwo — 누르면 기다리는 사람의 줄이 잠깐 밝아진다', () => {
    const l = lobby(roomOf([KYUN, { ...TURTLE, ...IDLE }]));
    const called = at({ called: { ids: [12], until: NOON + 900 } });
    expect(lobbyView(l, called, NOON).rows.map((r) => r.called)).toEqual([false, true]);
    expect(lobbyView(l, called, NOON + 900).rows.map((r) => r.called)).toEqual([false, false]);
  });

  it('hostBuild — 옛 버전을 띄워 둔 사람은 「새로 고침 필요」이고 기다리는 사람으로 센다(준비를 눌러 두었어도)', () => {
    for (const ready of [false, true]) {
      const lines = screen(lobby(roomOf([{ ...KYUN, build: '2.10' }, { ...TURTLE, build: '2.10' }, { ...MINSU, ready, away: null, build: '2.9' }])));
      expect(lines).toContain('○ 민수_02 우승 1번 | GT-R [A] | 새로 고침 필요 | 내보내기');
      expect(lines).toContain(' 출발 (1명 기다리는 중) [차 바꾸기] [레이스 설정]');
    }
  });

  it('방장이 옛 버전이어도 왕관은 남는다: 왜 출발하지 않는지 손님이 안다', () => {
    const lines = screen(lobby(roomOf([{ ...KYUN, build: '2.9' }, { ...TURTLE, build: '2.10' }]), 12));
    expect(lines[1]).toBe('○ Kyun 우승 2번 | Aventador [S] | ♛ 새로 고침 필요');
  });

  it('내 게임이 옛 버전인지 안다(끊긴 사람의 빈 버전과는 견주지 않는다)', () => {
    const room = roomOf([{ ...KYUN, build: '2.10' }, { ...TURTLE, build: '2.9' }, { ...MINSU, lost: true, build: '' }]);
    expect([11, 12, 13].map((id) => isOutdated(room, id))).toEqual([false, true, false]);
  });

  describe('내 게임이 옛 버전이면 까닭을 말하고, 눌러도 함께 달릴 수 없는 버튼은 「새로 고침」이 된다', () => {
    const OLD = { build: '2.9' }, NEW = { build: '2.10' };
    const view = (seats: SeatView[], me: number): (string | undefined)[] => {
      const { note, go } = lobbyView(lobby(roomOf(seats), me), LOBBY_START, NOON);
      return [note?.text, go.label];
    };
    const why = '게임이 새 버전으로 바뀌었습니다.\n새로 고침하면 이 방으로 바로 돌아옵니다.';

    it('손님: 방장이 새 버전이면 준비했든 아니든', () => {
      for (const ready of [false, true]) expect(view([{ ...KYUN, ...NEW }, { ...TURTLE, ready, ...OLD }], 12)).toEqual([why, '새로 고침']);
      // 새 버전인 방장의 화면은 그대로다
      expect(view([{ ...KYUN, ...NEW }, { ...TURTLE, ...OLD }], 11)).toEqual([undefined, '출발']);
    });

    it('방장: 손님이 모두 새 버전이면 준비를 기다리지 않고, 섞여 있으면 새 버전인 사람이 준비했을 때', () => {
      const old = { ...KYUN, ...OLD };
      expect(view([old, { ...TURTLE, ...NEW }], 11)).toEqual([why, '새로 고침']);
      expect(view([old, { ...TURTLE, ...NEW, ...IDLE }, { ...MINSU, ...NEW }], 11)).toEqual([why, '새로 고침']);
      expect(view([old, { ...TURTLE, ...OLD }, { ...MINSU, ...NEW, ...READY }], 11)).toEqual([why, '새로 고침']);
      // 새 버전인 손님의 화면은 그대로다
      expect(view([old, { ...TURTLE, ...NEW }], 12)).toEqual([undefined, '준비 취소']);
    });

    it('옛 버전끼리는 새로 온 사람을 빼고 달릴 수 있으니 버튼은 그대로다', () => {
      const seats = [{ ...KYUN, ...OLD }, { ...TURTLE, ...OLD }, { ...MINSU, ...NEW }];
      expect(view(seats, 11)).toEqual([why, '출발']);
      expect(view(seats, 12)).toEqual([why, '준비 취소']);
    });

    it('끊긴 사람의 버전은 보지 않고, 연결이 끊겼으면 그 말이 먼저다', () => {
      const gone = { lost: true, build: '' };
      expect(view([{ ...KYUN, ...OLD }, { ...TURTLE, ...gone }], 11)).toEqual([undefined, '출발']);
      // 같은 옛 버전이던 방장이나 준비한 손님이 잠깐 끊겨도 버튼이 바뀌지 않는다: 바뀌면 누르던 Enter가 준비를 푼다
      expect(view([{ ...KYUN, ...gone }, { ...TURTLE, ...OLD }, { ...MINSU, ...NEW }], 12)).toEqual([why, '준비 취소']);
      expect(view([{ ...KYUN, ...OLD }, { ...TURTLE, ...gone }, { ...MINSU, ...OLD, ...READY }, { ...EIGHT[3]!, ...NEW, ...IDLE }], 11)).toEqual([why, '출발']);
      const cut = lobby(roomOf([{ ...KYUN, ...NEW }, { ...TURTLE, ...OLD }]), 12, { link: { at: 'off' } });
      const { note, go } = lobbyView(cut, LOBBY_START, NOON);
      expect([note?.text, go.label]).toEqual(['다시 연결하지 못했습니다.', '다시 연결']);
    });

    it('못 타는 차보다 먼저다: 차를 바꿔도 달릴 수 없다', () => {
      const l = lobby(roomOf([{ ...KYUN, ...NEW }, { ...TURTLE, ...OLD }], ONLY_B), 12);
      const { note, go } = lobbyView(l, LOBBY_START, NOON);
      expect([note?.text, go.label]).toEqual([why, '새로 고침']);
    });
  });

  it('hostReady — 모두 준비 완료: 「출발」만 남고 빨간 띠가 켜진다', () => {
    const v = lobbyView(lobby(roomOf(ALL_READY)), LOBBY_START, NOON);
    expect(v.go).toEqual({ act: 'start', label: '출발', band: true });
    expect(v.rows.map((r) => [r.lit, r.text])).toEqual([[true, '방장'], [true, '준비 완료'], [true, '준비 완료']]);
  });

  it('hostNight · hostRain — 설정 한 줄이 시간대와 날씨를 따라간다', () => {
    const line = (more: Partial<RoomConfig>): string => screen(lobby(roomOf(WAIT, { config: { ...CONFIG, ...more } })))[0]!;
    expect(line({ timeOfDay: 'night' })).toBe('크레센트 베이 서킷 · 2랩 · 밤 · 맑음');
    expect(line({ timeOfDay: 'day', weather: 'rain', laps: 5, trackId: 'city' })).toBe('네오 시티 서킷 · 5랩 · 낮 · 비');
  });

  it('hostLimit — 이용이 많아 출발이 막혔다: 까닭 한 줄, 빨간 띠는 꺼진다', () => {
    expect(screen(lobby(roomOf(ALL_READY)), { limitedAt: NOON }).slice(-4)).toEqual([
      '- 이용이 많아 내일 오전 9시부터 출발할 수 있습니다.', ' 출발 [차 바꾸기] [레이스 설정]', '채팅', KEYS,
    ]);
  });

  it('hostLimit — 한국 시각 0시부터 8시 59분까지는 「오늘」이고, 9시가 되면 풀린다', () => {
    const note = (limitedAt: number, now: number): string | undefined => lobbyView(lobby(roomOf(ALL_READY)), at({ limitedAt }), now).note?.text;
    const today = '이용이 많아 오늘 오전 9시부터 출발할 수 있습니다.', tomorrow = '이용이 많아 내일 오전 9시부터 출발할 수 있습니다.';
    expect(note(KST(0), KST(0))).toBe(today);
    expect(note(KST(8, 59), KST(8, 59))).toBe(today);
    expect(note(KST(9), KST(9))).toBe(tomorrow);
    expect(note(KST(23, 59), KST(23, 59))).toBe(tomorrow);
    expect(note(KST(23, 59), KST(24))).toBe(today); // 뜬 채로 자정을 넘겼다
    expect(note(KST(23, 59), KST(33))).toBeUndefined();
  });

  it('kick · kickAgain — 방장은 남의 줄을 고를 수 있고, 한 번 누르면 그 줄만 확인을 기다린다', () => {
    const v = lobbyView(lobby(roomOf(WAIT)), at({ focus: 'seat:13', armed: { key: 'seat:13', at: NOON } }), NOON);
    expect(v.rows.map((r) => [r.key, r.act, r.armed])).toEqual([['seat:11', null, false], ['seat:12', '내보내기', false], ['seat:13', '내보내기', true]]);
    expect(v.go.label).toBe('출발');
  });
});

describe('시안: 손님', () => {
  const HOST = '● Kyun 우승 2번 | Aventador [S] | ♛ 방장';
  const MINSU_READY = { ...MINSU, ...READY };
  const guest = (more: Partial<SeatView>): Lobby => lobby(roomOf([KYUN, { ...TURTLE, ...more }, MINSU_READY]), 12);

  it('guest — 준비 전: 화면의 유일한 빨간 띠가 내 「준비」다. 남의 줄에 할 일도 「AI 차 추가」 · 「레이스 설정」도 없다', () => {
    expect(screen(guest(IDLE))).toEqual([
      SETUP, HOST, '○ 나 달리는거북이 | 911 GT3 RS [A] | 준비 전', '● 민수_02 우승 1번 | GT-R [A] | 준비 완료', INVITE, '┃준비 [차 바꾸기]', '채팅', KEYS,
    ]);
  });

  it('guestReady — 「준비 취소」, 띠는 꺼진다(준비한 뒤 친구 차를 받는 중이어도)', () => {
    for (const away of [null, 'loading'] as const) {
      const lines = screen(guest({ ready: true, away }));
      expect(lines).toContain('● 나 달리는거북이 | 911 GT3 RS [A] | 준비 완료');
      expect(lines).toContain(' 준비 취소 [차 바꾸기]');
    }
  });

  it('loading — 트랙과 차를 받는 중: 퍼센트와 막대, 모르면 말만', () => {
    const v = lobbyView(guest({ ready: false, away: 'loading', pct: 62 }), LOBBY_START, NOON);
    expect(v.go).toEqual({ act: null, label: '불러오는 중 62%', progress: 0.62, band: false });
    expect(v.rows[1]).toMatchObject({ text: '불러오는 중', lit: false });
    expect(lobbyView(guest({ ready: false, away: 'loading', pct: null }), LOBBY_START, NOON).go).toEqual({ act: null, label: '불러오는 중', band: false });
  });

  const RACING = race([{ id: 11, laps: 1 }, { id: 12, laps: 0 }]);
  it('racing — 레이스 중에 들어왔다: 줄마다 지금 랩, 준비는 미리 눌러 둘 수 있다', () => {
    const seats = [KYUN, { ...TURTLE, ...IDLE }, { ...MINSU, ...IDLE, wins: 0 }];
    expect(screen(lobby(roomOf(seats, RACING), 13))).toEqual([
      SETUP,
      '● Kyun 우승 2번 | Aventador [S] | ♛ 2/2랩',
      '● 달리는거북이 | 911 GT3 RS [A] | 1/2랩',
      '○ 나 민수_02 | GT-R [A] | 준비 전',
      INVITE,
      '- 지금 레이스 중입니다. 다음 판부터 함께 달립니다.',
      '┃준비 [차 바꾸기]',
      '채팅',
      KEYS,
    ]);
    expect(screen(lobby(roomOf([KYUN, TURTLE, MINSU_READY], RACING), 13))).toContain(' 준비 취소 [차 바꾸기]');
  });

  it('레이스 중: 결승한 사람은 마지막 랩에 머물고, 포기하거나 미리 준비한 사람은 대기실의 상태로 보인다', () => {
    const on = race([{ id: 11, laps: 2, ms: 90_000 }, { id: 12, out: true }, { id: 13, laps: 2, ms: 91_000 }]);
    const rows = lobbyView(lobby(roomOf([KYUN, { ...TURTLE, ...IDLE }, MINSU_READY], on), 12), LOBBY_START, NOON).rows;
    expect(rows.map((r) => r.lap ?? r.text)).toEqual(['2/2', '준비 전', '준비 완료']);
  });

  it('결승했어도 먼저 나와 대기실을 보는 나는 달리는 사람이 아니다: 기록이 아직 방에 닿지 않았어도 내 줄은 대기실의 상태다', () => {
    const on = race([{ id: 11, laps: 0 }, { id: 12, laps: 1 }]), seats = [KYUN, { ...TURTLE, ...IDLE }];
    const own = (me: number) => lobbyView(lobby(roomOf(seats, on), me), LOBBY_START, NOON).rows.map((r) => [r.lap ?? r.text, r.lit]);
    expect(own(12)).toEqual([['1/2', true], ['준비 전', false]]);
    expect(own(11)).toEqual([['방장', true], ['2/2', true]]);
    expect(lobbyView(lobby(roomOf(seats, on), 12), LOBBY_START, NOON).note?.text).toBe('지금 레이스 중입니다. 다음 판부터 함께 달립니다.');
  });

  it('레이스를 포기하고 먼저 돌아온 방장: 출발 · 설정 · AI는 대기실에서만 된다. 내보내기는 언제나', () => {
    const on = race([{ id: 11, out: true }, { id: 12 }]);
    const lines = screen(lobby(roomOf([KYUN, { ...TURTLE, ...IDLE }], { ...on, ai: [0] })));
    expect(lines.slice(1, 3)).toEqual([HOST_KYUN, '● 달리는거북이 | 911 GT3 RS [A] | 1/2랩 | 내보내기']);
    expect(lines[3]).toMatch(/^○ AI .* \| $/);
    expect(lines.slice(4)).toEqual([INVITE, '- 지금 레이스 중입니다. 다음 판부터 함께 달립니다.', ' 출발 (1명 기다리는 중) [차 바꾸기]', '채팅', KEYS]);
  });

  it('결과가 떠 있는 동안 먼저 돌아온 방장: 결과표를 보는 사람이 있으면 출발이 잠겨 있고, 모두 준비했으면 바로 출발한다. 「레이스 중」이라고 하지 않는다', () => {
    const v = (seats: readonly SeatView[]) => lobbyView(lobby(roomOf(seats, { ...race([{ id: 11, ms: 9 }]), phase: 'results' })), LOBBY_START, NOON);
    expect(v(ALL_READY).go).toEqual({ act: 'start', label: '출발', band: true });
    expect(v(ALL_READY).note).toBeNull();
    expect(v(ALL_READY).rows.map((r) => r.text)).toEqual(['방장', '준비 완료', '준비 완료']);
    expect(v([KYUN, TURTLE, { ...MINSU, ...IDLE }]).go).toEqual({ act: null, label: '출발', sub: '1명 기다리는 중', band: false });
    expect(v([KYUN, TURTLE, { ...MINSU, ...READY, ready: false, lost: true }]).go.act, '끊긴 사람도 돌아와 볼 수 있다').toBeNull();
    expect(v(ALL_READY).setupButton, '설정은 대기실에서만').toBe(false);
  });

  it('guestReset — 준비했는데 방장이 랩 수를 바꿨다: 까닭 한 줄, 바뀐 낱말만 잠깐 밝다', () => {
    const l = lobby(roomOf([KYUN, { ...TURTLE, ...IDLE }, { ...MINSU, ...IDLE }]), 12);
    const ui = { reset: true, changed: { keys: ['laps'], until: NOON + 1000 } } as const;
    expect(screen(l, ui)).toEqual([
      '크레센트 베이 서킷 · «2랩» · 노을 · 맑음', HOST, '○ 나 달리는거북이 | 911 GT3 RS [A] | 준비 전', '○ 민수_02 우승 1번 | GT-R [A] | 준비 전', INVITE,
      '- 방장이 설정을 바꿨습니다. 다시 준비해 주세요.', '┃준비 [차 바꾸기]', '채팅', KEYS,
    ]);
    expect(screen(l, ui, NOON + 1000)[0]).toBe(SETUP);
  });

  it('guestClass — 방은 「A 등급 이하」인데 내 차는 S: 본인 줄에도 「등급 초과」, 주 버튼이 차고로 간다', () => {
    const seats = [{ ...KYUN, carId: 'audi-r8-v10', carClass: 'A' }, { ...TURTLE, ...IDLE, carId: 'mclaren-720s', carClass: 'S' }, { ...MINSU_READY, carId: 'bmw-m4-csl', carClass: 'B' }];
    const l = lobby(roomOf(seats, UP_TO_A), 12);
    const lines = [
      `${SETUP} · A 등급 이하`, '● Kyun 우승 2번 | R8 [A] | ♛ 방장', '○ 나 달리는거북이 | 720S [S] | 등급 초과', '● 민수_02 우승 1번 | M4 CSL [B] | 준비 완료', INVITE,
      '- 이 방에서는 S 등급 차를 탈 수 없습니다.', '┃A 등급 이하 차 고르기', '채팅', '↑↓ 항목 · Enter 선택 · Esc 나가기',
    ];
    expect(screen(l)).toEqual(lines);
    expect(lobbyView(l, LOBBY_START, NOON).go.act).toBe('garage');
    // 설정 바뀜과 겹치면 등급 쪽 한 줄만
    expect(screen(l, { reset: true })).toEqual(lines);
  });

  it('차고에서 고르는 중이면 「차 고르는 중」이다(등급에 걸린 차를 바꾸러 간 것이 보인다)', () => {
    const v = lobbyView(lobby(roomOf([KYUN, { ...MINSU, carId: 'mclaren-720s', carClass: 'S' }], UP_TO_A)), LOBBY_START, NOON);
    expect(v.rows[1]!.text).toBe('차 고르는 중');
  });
});

describe('시안: 혼자', () => {
  const alone = lobby(roomOf([{ ...KYUN, wins: 0 }]));
  const ROW = '● 나 Kyun | Aventador | ';
  const ALONE_KEYS = '←→ 이동 · Enter 선택 · Esc 나가기';

  it('alone — 내 줄(「방장」도 없다)과 「초대 링크 복사」, 그 아래 코드뿐이다. 채팅 · AI 줄은 둘째 사람이 들어오면 생긴다', () => {
    expect(screen(alone)).toEqual([SETUP, ROW, '┃초대 링크 복사 [차 바꾸기] [레이스 설정]', '초대 코드 482 913', ALONE_KEYS]);
    expect(lobbyView(alone, LOBBY_START, NOON).rows[0]).toMatchObject({ state: null, color: null });
  });

  it('aloneCopied — 그 자리에서 「복사했습니다」, 그 뒤로 「친구를 기다리는 중」', () => {
    const ui = { invited: true, copiedUntil: NOON + 2000 };
    expect(screen(alone, ui).slice(2, 4)).toEqual(['┃✓ 복사했습니다 [차 바꾸기] [레이스 설정]', '초대 코드 482 913 친구를 기다리는 중']);
    expect(screen(alone, ui, NOON + 2000).slice(2, 4)).toEqual(['┃초대 링크 복사 [차 바꾸기] [레이스 설정]', '초대 코드 482 913 친구를 기다리는 중']);
  });

  it('aloneCopyFail — 까닭 한 줄과 선택해 둘 링크. 맥에서는 ⌘C', () => {
    expect(screen(alone, { copyFailed: true }).slice(2)).toEqual([
      '! 복사하지 못했습니다. Ctrl+C를 눌러 주세요.', 'https://alloutgt.com/?room=482913', '┃초대 링크 복사 [차 바꾸기] [레이스 설정]', '초대 코드 482 913', ALONE_KEYS,
    ]);
    expect(lobbyView({ ...alone, mac: true }, at({ copyFailed: true }), NOON).note?.text).toBe('복사하지 못했습니다. ⌘C를 눌러 주세요.');
  });

  it('여럿일 때 목록의 「초대 링크 복사」도 그 자리에서 「복사했습니다」', () => {
    expect(screen(lobby(roomOf(WAIT)), { invited: true, copiedUntil: NOON + 1 })).toContain('+ ✓ 복사했습니다 482 913');
  });

  it('혼자인데 내 차가 등급에 걸리면: 할 일은 여전히 초대다. 까닭 한 줄 옆의 「차 바꾸기」로 푼다', () => {
    expect(screen(lobby(roomOf([KYUN], UP_TO_A))).slice(2, 4)).toEqual(['- 이 방에서는 S 등급 차를 탈 수 없습니다.', '┃초대 링크 복사 [차 바꾸기] [레이스 설정]']);
  });

  it('친구가 모두 나가 AI와 남았다: 혼자 화면에 뺄 수 있는 AI 줄만 더 있다. 사람이 혼자면 색 띠도 없다', () => {
    const v = lobbyView(lobby(roomOf([KYUN], { ai: [0, 2] })), LOBBY_START, NOON);
    expect(v.rows.map((r) => [r.key, r.act, r.color])).toEqual([['seat:11', null, null], ['ai:0', '빼기', null], ['ai:2', '빼기', null]]);
    expect([v.solo, v.addAi, v.invite, v.chat, v.go.label]).toEqual([true, false, null, null, '초대 링크 복사']);
    expect(v.targets).toEqual(['ai:0', 'ai:2', 'go', 'car', 'setup']);
  });
});

describe('시안: 여럿 · AI · 등급', () => {
  it('full — 여덟 명: 초대 줄도 AI 줄도 사라지고, 12자 닉네임과 같은 우승 횟수도 그대로 보인다', () => {
    expect(screen(lobby(roomOf(EIGHT)))).toEqual([
      SETUP,
      HOST_KYUN,
      '● 달리는거북이 | 911 GT3 RS [A] | 준비 완료 | 내보내기',
      '● 민수_02 우승 1번 | GT-R [A] | 준비 완료 | 내보내기',
      '● 새벽질주 우승 3번 | 720S [S] | 준비 완료 | 내보내기',
      `● ${LONG} 우승 1번 | R8 [A] | 준비 완료 | 내보내기`,
      '○ 코너킹 | M4 CSL [B] | 불러오는 중 | 내보내기',
      '● NightOwl 우승 1번 | Taycan [A] | 준비 완료 | 내보내기',
      '○ 바다바람 | RX-7 [B] | 차 고르는 중 | 내보내기',
      ' 출발 (2명 기다리는 중) [차 바꾸기] [레이스 설정]',
      '채팅',
      KEYS,
    ]);
  });

  it('chatScroll — 지난 말을 올려 보는 동안 새 말이 왔을 때만 「새 메시지」', () => {
    const talk: ChatLine[] = [{ nick: 'Kyun', color: null, text: '1' }, { nick: 'Kyun', color: null, text: '2' }];
    const fresh = (chat: ChatLine[], readTo: ChatLine | null): boolean => lobbyView(lobby(roomOf(EIGHT), 11, { chat }), at({ readTo }), NOON).chat!.fresh;
    expect(fresh(talk, null)).toBe(false);
    expect(fresh(talk, talk[1]!)).toBe(false);
    expect(fresh(talk, talk[0]!)).toBe(true);
  });

  it('ai — AI는 사람 아래에, 가상 드라이버 이름과 차로. 상태 칸은 비고, 방장이면 뺄 수 있다', () => {
    const v = lobbyView(lobby(roomOf([KYUN, TURTLE], { ai: [0, 1, 3] })), LOBBY_START, NOON);
    const names = [0, 1, 3].map((n) => roomAi('482913', n, 'S').driver.name);
    expect(v.rows.slice(2).map((r) => [r.key, r.ai, r.nick, r.state, r.text, r.act, r.color, r.wins])).toEqual(
      [0, 1, 3].map((n, i) => [`ai:${n}`, true, names[i], null, '', '빼기', null, null]),
    );
    expect(v.go).toEqual({ act: 'start', label: '출발', band: true });
    expect(lobbyView(lobby(roomOf([KYUN, TURTLE], { ai: [0] }), 12), LOBBY_START, NOON).rows[2]!.act).toBeNull();
  });

  it('사람 + AI가 여덟이면 「AI 차 추가」가 사라진다. 친구는 아직 부를 수 있다(AI가 자리를 내준다)', () => {
    const v = (ai: number[]): LobbyView => lobbyView(lobby(roomOf([KYUN, TURTLE], { ai })), LOBBY_START, NOON);
    expect([v([0, 1, 2, 3, 4]).addAi, v([0, 1, 2, 3, 4, 5]).addAi]).toEqual([true, false]);
    expect(v([0, 1, 2, 3, 4, 5]).invite).not.toBeNull();
  });

  it('등급 칩은 방 안의 등급이 섞였을 때만 보인다(AI의 차도 함께 본다)', () => {
    const chips = (room: RoomView): (string | null)[] => lobbyView(lobby(room), LOBBY_START, NOON).rows.map((r) => r.carClass);
    const same = [TURTLE, MINSU].map((s, i) => ({ ...s, id: 11 + i }));
    expect(chips(roomOf(same))).toEqual([null, null]);
    expect(chips(roomOf(same, { ai: [0] }))).toEqual([null, null, null]);
    expect(chips(roomOf(WAIT))).toEqual(['S', 'A', 'A']);
    // 사람은 모두 A인데 AI만 다르다
    const s = lobbyView(lobby(roomOf(same, { ai: [0] }), 11, { ai: [roomAi('482913', 0, 'S')] }), LOBBY_START, NOON);
    expect(s.rows.map((r) => r.carClass)).toEqual(['A', 'A', 'S']);
  });

  it('class — 정한 등급은 설정 줄 끝에 한마디. 제한 없음은 쓰지 않는다', () => {
    const line = (more: Partial<RoomView>): string => screen(lobby(roomOf(WAIT, more)))[0]!;
    expect(line(UP_TO_A)).toBe(`${SETUP} · A 등급 이하`);
    expect(line(ONLY_B)).toBe(`${SETUP} · B 등급만`);
    expect(line({})).toBe(SETUP);
  });

  it('hostPass — 친구 차가 통과하는 방이면 설정 줄 맨 끝에 한마디. 부딪히는 방(처음 값)은 말이 없다', () => {
    const line = (config: Partial<RoomConfig>): string => screen(lobby(roomOf(WAIT, { config: { ...CONFIG, ...config } })))[0]!;
    expect(line({ bump: false })).toBe(`${SETUP} · 친구 차 통과`);
    expect(line({ bump: false, classes: ['A', 'B'] })).toBe(`${SETUP} · A 등급 이하 · 친구 차 통과`);
    expect(line({ bump: true })).toBe(SETUP);
  });

  it('처음 값으로 되돌리면 바뀐 낱말이 밝은 동안만 말한다: 그냥 사라지면 손님은 무엇이 바뀌었는지 모른다', () => {
    const l = lobby(roomOf(WAIT)), ui = (...keys: (keyof RoomConfig)[]): LobbyUi => at({ changed: { keys, until: NOON + 2400 } });
    const words = (u: LobbyUi, now = NOON): string[] => lobbyView(l, u, now).setup.slice(4).map((w) => (w.fresh ? `«${w.text}»` : w.text));
    expect(words(ui('bump'))).toEqual(['«친구 차 부딪힘»']);
    expect(words(ui('classes'))).toEqual(['«등급 제한 없음»']);
    expect(words(ui('classes', 'bump'))).toEqual(['«등급 제한 없음»', '«친구 차 부딪힘»']);
    expect(words(ui('laps'))).toEqual([]);
    expect(words(ui('classes', 'bump'), NOON + 2400)).toEqual([]);
  });

  it('「AI 차 추가」의 둘째 줄은 친구 차가 통과하는 방에서만: 부딪히는 방이면 AI 차라고 다를 것이 없다', () => {
    const hint = (bump: boolean): readonly string[] => lobbyView(lobby(roomOf(WAIT, { config: { ...CONFIG, bump } })), LOBBY_START, NOON).aiHint;
    expect(hint(true)).toEqual(['컴퓨터가 운전하는 차입니다.']);
    expect(hint(false)).toEqual(['컴퓨터가 운전하는 차입니다.', '친구 차는 통과하지만 AI 차는 부딪힙니다.']);
  });

  it('hostClass — 방장도 못 타는 차면 주 버튼이 차고로 가고, 왕관 옆의 말이 「등급 초과」로 바뀐다', () => {
    expect(screen(lobby(roomOf([KYUN, { ...TURTLE, ...IDLE }, { ...MINSU, ...IDLE }], UP_TO_A)))).toEqual([
      `${SETUP} · A 등급 이하`, '○ 나 Kyun 우승 2번 | Aventador [S] | ♛ 등급 초과', '○ 달리는거북이 | 911 GT3 RS [A] | 준비 전 | 내보내기', '○ 민수_02 우승 1번 | GT-R [A] | 준비 전 | 내보내기', INVITE, '+ AI 차 추가',
      '- 이 방에서는 S 등급 차를 탈 수 없습니다.', '┃A 등급 이하 차 고르기 [레이스 설정]', '채팅', KEYS,
    ]);
  });

  it('등급에 걸린 차를 탄 방장에게는 「이용이 많아」보다 등급의 까닭이 먼저다(버튼이 차고로 가므로)', () => {
    const v = lobbyView(lobby(roomOf(ALL_READY, UP_TO_A)), at({ limitedAt: NOON }), NOON);
    expect([v.note?.text, v.go.label]).toEqual(['이 방에서는 S 등급 차를 탈 수 없습니다.', 'A 등급 이하 차 고르기']);
  });

  it('hostClassB — 「B 등급만」이면 A 등급 차를 탄 사람도 「등급 초과」', () => {
    const v = lobbyView(lobby(roomOf([KYUN, { ...TURTLE, ...IDLE }, { ...MINSU, ...IDLE }], ONLY_B)), LOBBY_START, NOON);
    expect(v.rows.map((r) => [r.host, r.text])).toEqual([[true, '등급 초과'], [false, '등급 초과'], [false, '등급 초과']]);
    expect([v.note, v.go.label]).toEqual([{ tone: 'plain', text: '이 방에서는 B 등급 차만 탈 수 있습니다.' }, 'B 등급 차 고르기']);
  });

  it('차 그림의 색은 그 사람이 고른 색이다. AI는 고른 색이 없다(회색으로 보인다)', () => {
    const v = lobbyView(lobby(roomOf([KYUN, { ...TURTLE, paint: 0x2366c4 }], { ai: [0] })), LOBBY_START, NOON);
    expect(v.rows.map((r) => r.paint)).toEqual([null, 0x2366c4, null]);
  });

  it('방이 알려 준 값을 모르면(새 버전의 트랙 · 날씨 · 차) 그 글자 그대로 두고 던지지 않는다', () => {
    const config = { ...CONFIG, trackId: 'moon', timeOfDay: 'toString', weather: 'hail' };
    const v = lobbyView(lobby(roomOf([KYUN, { ...TURTLE, carId: 'ufo' }], { config })), LOBBY_START, NOON);
    expect(v.setup.map((w) => w.text)).toEqual(['moon', '2랩', 'toString', 'hail']);
    expect(v.rows[1]!.carName).toBeNull();
  });
});

describe('시안: 채팅 · 나가기 · 끊김', () => {
  it('chat — 치는 중에는 조작 안내가 칸의 것이다', () => {
    expect(screen(lobby(roomOf(WAIT)), { focus: 'chat' }).at(-1)).toBe('Enter 보내기 · Esc 닫기');
  });

  it('leave — Esc를 한 번 눌렀다: 안내 줄이 묻는다. 3초가 지나면 돌아온다', () => {
    const ui = { armed: { key: 'leave', at: NOON } } as const;
    expect(screen(lobby(roomOf(WAIT)), ui).at(-1)).toBe('? Esc 한 번 더 누르면 방에서 나갑니다.');
    expect(screen(lobby(roomOf(WAIT)), ui, NOON + 2999).at(-1)).toMatch(/^\?/);
    expect(screen(lobby(roomOf(WAIT)), ui, NOON + 3000).at(-1)).toBe(KEYS);
  });

  const LOST = { ...KYUN, lost: true, build: '' };
  it('lost — 방장이 끊겨 내가 방장이 되었다: 끊긴 줄은 흐리고 내보낼 수 없지만, 기다리는 사람으로는 센다', () => {
    expect(screen(lobby(roomOf([LOST, TURTLE, { ...MINSU, ...IDLE }], { hostId: 13 }), 13))).toEqual([
      SETUP, '○ Kyun 우승 2번 | Aventador [S] | 연결 끊김', '● 달리는거북이 | 911 GT3 RS [A] | 준비 완료 | 내보내기', '● 나 민수_02 우승 1번 | GT-R [A] | ♛ 방장', INVITE, '+ AI 차 추가',
      ' 출발 (1명 기다리는 중) [차 바꾸기] [레이스 설정]', '채팅', KEYS,
    ]);
    expect(lobbyView(lobby(roomOf([KYUN, { ...TURTLE, lost: true }, MINSU])), LOBBY_START, NOON).targets).toEqual(['seat:13', 'invite', 'addAi', 'go', 'car', 'setup', 'chat']);
  });

  it('lostGuest — 다른 사람의 화면. 방장이 막 끊긴 동안에는 방장도 「연결 끊김」이다', () => {
    const lines = screen(lobby(roomOf([LOST, TURTLE, { ...MINSU, ...IDLE }], { hostId: 13 }), 12));
    expect(lines[3]).toBe('● 민수_02 우승 1번 | GT-R [A] | ♛ 방장');
    expect(lines).toContain(' 준비 취소 [차 바꾸기]');
    expect(screen(lobby(roomOf([LOST, TURTLE]), 12))[1]).toBe('○ Kyun 우승 2번 | Aventador [S] | ♛ 연결 끊김');
  });

  it('offline — 내 연결이 끊겼다: 방을 바꾸는 일과 채팅은 걷히고 다시 잇는 중', () => {
    const rows = [HOST_KYUN, '● 달리는거북이 | 911 GT3 RS [A] | 준비 완료', '● 민수_02 우승 1번 | GT-R [A] | 준비 완료'];
    expect(screen(lobby(roomOf(ALL_READY), 11, { link: { at: 'again' } }))).toEqual([SETUP, ...rows, '! 연결이 끊겼습니다.', ' 다시 연결하는 중 …', 'Esc 나가기']);
  });

  it('offlineFail — 다시 잇지 못했다(다른 까닭 줄보다 먼저다)', () => {
    const ui = { copyFailed: true, reset: true, limitedAt: NOON };
    expect(screen(lobby(roomOf(ALL_READY), 11, { link: { at: 'off' } }), ui).slice(-3)).toEqual(['! 다시 연결하지 못했습니다.', '┃다시 연결', 'Enter 선택 · Esc 나가기']);
  });
});

describe('온점', () => {
  it('설명 문장에는 온점이 있고, 제목 · 버튼 · 이름표에는 없다(설계 2-6)', () => {
    const { aiHint, kick, ...labels } = LOBBY_TEXT;
    for (const text of [...aiHint, ...kick]) expect(text).toMatch(/다\.$/);
    for (const text of Object.values(labels)) expect(text).not.toMatch(/\.$/);
  });
});

describe('자리 색', () => {
  it('방이 준 자리의 색이다: 누가 나가도 남은 사람의 색은 그대로', () => {
    const colors = (list: SeatView[]): (string | null)[] => lobbyView(lobby(roomOf(list)), LOBBY_START, NOON).rows.map((r) => r.color);
    expect(colors(WAIT)).toEqual(SEAT_TEXT_COLORS.slice(0, 3));
    expect(colors([KYUN, MINSU, seat(19, '새로온사람', 'mazda-rx7', { slot: 1 })])).toEqual([SEAT_TEXT_COLORS[0], SEAT_TEXT_COLORS[2], SEAT_TEXT_COLORS[1]]);
  });

  it('여덟 자리의 색이 모두 다르다', () => {
    const colors = lobbyView(lobby(roomOf(EIGHT)), LOBBY_START, NOON).rows.map((r) => r.color);
    expect(new Set(colors).size).toBe(8);
    expect(colors).toEqual([...SEAT_TEXT_COLORS]);
  });
});

describe('rowLabel — 누를 수 있는 줄의 이름표', () => {
  const labels = (room: RoomView, ui: LobbyUi = LOBBY_START): string[] => lobbyView(lobby(room), ui, NOON).rows.filter((r) => r.act).map(rowLabel);

  it('줄에 보이는 것(우승 · 차 · 등급 · 상태나 랩)과 할 일을 모두 읽는다', () => {
    const garage = '민수_02, 우승 1번, GT-R, A 등급, 차 고르는 중, 내보내기';
    expect(labels(roomOf(WAIT))).toEqual(['달리는거북이, 911 GT3 RS, A 등급, 준비 완료, 내보내기', garage]);
    expect(labels(roomOf([KYUN, { ...TURTLE, ready: false, carId: 'future-car', carClass: KYUN.carClass }], race([{ id: 12, laps: 1 }])))).toEqual(['달리는거북이, 2/2랩, 내보내기']);
  });

  it('되묻는 중이면 되묻는 말만', () => {
    expect(labels(roomOf(WAIT), { ...LOBBY_START, armed: { key: 'seat:13', at: NOON } })).toContain('민수_02 다시 못 들어옵니다. 한 번 더 누르면 내보냅니다.');
  });

  it('AI는 AI라고 읽는다', () => {
    expect(labels(roomOf(WAIT, { ai: [0] })).at(-1)).toMatch(/^AI .+, 빼기$/);
  });
});

describe('채팅', () => {
  const said = (id: number, text: string) => ({ t: 'chat', id, nick: WAIT.find((s) => s.id === id)!.nick, text }) as const;

  it('chatLeft — 나간 사람의 지난 말은 말할 때의 색을 남긴다', () => {
    let log = hearChat([], said(13, '차 좀 고르고ㅋㅋ'), roomOf(WAIT), 11);
    log = hearChat(log, said(12, '민수 금방 다시 온대'), roomOf([KYUN, TURTLE]), 11);
    expect(log).toEqual([
      { nick: '민수_02', color: SEAT_TEXT_COLORS[2], text: '차 좀 고르고ㅋㅋ' },
      { nick: '달리는거북이', color: SEAT_TEXT_COLORS[1], text: '민수 금방 다시 온대' },
    ]);
  });

  it('방이 하는 말은 방장이 바뀐 것뿐이다. 들어오고 나간 일은 목록과 장면이 말한다', () => {
    const notice = (what: 'joined' | 'left' | 'kicked' | 'host') => ({ t: 'notice', what, id: 13, nick: '민수_02' }) as const;
    expect(hearChat([], notice('host'), roomOf(WAIT), 13)).toEqual([{ nick: null, color: null, text: '방장이 되었습니다.' }]);
    expect(hearChat([], notice('host'), roomOf(WAIT), 12)).toEqual([{ nick: null, color: null, text: '민수_02 님이 방장이 되었습니다.' }]);
    const log: ChatLine[] = [];
    for (const what of ['joined', 'left', 'kicked'] as const) expect(hearChat(log, notice(what), roomOf(WAIT), 12)).toBe(log);
  });

  it('너무 자주 쳐서 버려진 말은 나에게만 알린다. 다른 거절은 채팅의 일이 아니다', () => {
    expect(hearChat([], { t: 'no', why: 'chat' }, roomOf(WAIT), 12)).toMatchObject([{ nick: null, text: '채팅을 너무 빨리 보냈습니다. 잠시 뒤 다시 보내 주세요.' }]);
    const log: ChatLine[] = [];
    expect(hearChat(log, { t: 'no', why: 'budget' }, roomOf(WAIT), 12)).toBe(log);
  });

  it('cutChat — 방이 세는 글자로 60자. 넘친 만큼 방금 넣은 글에서 뺀다', () => {
    const full = '가'.repeat(CHAT_MAX), fire = '🔥'.repeat(CHAT_MAX);
    expect(cutChat(full, 3)).toEqual({ text: full, caret: 3 });
    expect(cutChat(fire, 4)).toEqual({ text: fire, caret: 4 });
    expect(cutChat(`${full}나다`, 62)).toEqual({ text: full, caret: 60 });
    expect(cutChat(`가가🔥나${'가'.repeat(CHAT_MAX - 2)}`, 5)).toEqual({ text: full, caret: 2 });
    // 앞에서 뺄 것이 모자라면(끌어다 놓기) 뒤를 자른다
    expect(cutChat(`${full}나`, 0)).toEqual({ text: full, caret: 0 });
  });

  it('최근 100개만 남기고, 남은 줄은 같은 객체다(화면이 새 줄만 그린다)', () => {
    let log: readonly ChatLine[] = [];
    for (let i = 0; i < CHAT_KEEP; i++) log = hearChat(log, said(12, `${i}`), roomOf(WAIT), 11);
    const next = hearChat(log, said(12, '새 말'), roomOf(WAIT), 11);
    expect([next.length, next[0]!.text, next.at(-1)!.text]).toEqual([100, '1', '새 말']);
    expect(next[0]).toBe(log[1]);
  });
});
