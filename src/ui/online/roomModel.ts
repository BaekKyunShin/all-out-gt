import { carById } from '../../data/cars';
import { trackById } from '../../data/tracks';
import type { LinkState, RoomNews } from '../../online/room/client';
import { canDrive, ROOM_MAX } from '../../online/room/protocol';
import type { RoomConfig, RoomView, SeatView } from '../../online/room/protocol';
import type { CarClass, CarSpec } from '../../sim/vehicle/types';
import type { Prompt } from '../kit/promptBar';
import { CLASS_LABEL, CLASS_ORDER, TIME_LABEL, WEATHER_LABEL } from '../menu/model';
import { SEAT_TEXT_COLORS } from './seatColors';

/**
 * 친구 방 대기실의 순수 뷰모델(설계 2-2, 모습과 문구는 사용자가 확정한 시안 lab/room.html): 방 + 화면 안의 상태 → 그릴 것. DOM을 모른다.
 * 누르고 옮기는 일은 roomPress.ts. 시각(now)은 모두 벽시계(Date.now)다 — 하루 몫이 풀리는 한국 시각을 읽는다.
 */

/** 화면에 그대로 찍는 말(나머지는 LobbyView가 상태에 맞춰 고른다). */
export const LOBBY_TEXT = {
  title: '친구와 레이스',
  invite: '초대 링크 복사',
  copied: '복사했습니다',
  code: '초대 코드',
  waiting: '친구를 기다리는 중',
  addAi: 'AI 차 추가',
  /** 「AI 차 추가」에 포커스하면 옆에 뜨는 두 줄. */
  aiHint: ['컴퓨터가 운전하는 차입니다.', '친구 차는 통과하지만 AI 차는 부딪힙니다.'],
  /** 내보내기를 한 번 누른 줄의 칩(앞은 주의 색). */
  kick: ['다시 못 들어옵니다.', '한 번 더 누르면 내보냅니다.'],
  car: '차 바꾸기',
  setup: '레이스 설정',
  chat: '채팅',
  fresh: '새 메시지 ↓',
} as const;

// ── 들어오는 것 ──

/** AI 한 대에서 화면이 쓰는 것(src/app/room/roomAi.ts의 답이 그대로 맞는다). */
export interface AiRacer {
  readonly driver: { readonly name: string };
  readonly spec: Pick<CarSpec, 'id' | 'carClass'>;
}

/** 방과, 게임이 풀어 준 것. AI와 등급 상한의 규칙은 src/app/room에 있고 ui는 app을 가져오지 않으므로 App이 넘긴다. */
export interface Lobby {
  room: RoomView;
  /** 내 선수 번호. */
  me: number;
  link: Pick<LinkState, 'at'>;
  /** room.ai의 차례대로(roomAi). */
  ai: readonly AiRacer[];
  /** 방장이 정한 등급 상한(classCapOf). null = 제한 없음. */
  cap: CarClass | null;
  chat: readonly ChatLine[];
  /** 초대 링크의 앞부분(location.origin). */
  origin: string;
  mac: boolean;
}

/** 포커스를 받는 것. 사람은 자리 차례가 아니라 선수 번호로 가리킨다: 누가 나가 줄이 당겨져도 고른 사람이 그대로다. */
export type SeatKey = `seat:${number}`;
export type AiKey = `ai:${number}`;
export type LobbyFocus = SeatKey | AiKey | 'invite' | 'addAi' | 'go' | 'car' | 'setup' | 'chat';

/** 화면 안의 상태. 고치는 것은 roomPress.ts뿐이다. */
export interface LobbyUi {
  /** chat이면 채팅 칸에서 치는 중이다. */
  readonly focus: LobbyFocus;
  /** 연결이 끊겨 밀려나기 전에 포커스가 있던 데. 이어지면 돌아간다 — 채팅을 치던 손이 주 버튼(출발 · 준비 취소)을 누르지 않게. */
  readonly cutFrom: LobbyFocus | null;
  /** 한 번 눌러 확인을 기다리는 것: go = 빼고 출발 · 사람 줄 = 내보내기 · leave = 방 나가기. */
  readonly armed: { readonly key: 'go' | SeatKey | 'leave'; readonly at: number } | null;
  /** 이 시각까지 Enter를 듣지 않는다(누르려던 것이 방금 다른 것으로 바뀌었다). */
  readonly deafUntil: number;
  /** 방금 바뀐 설정. */
  readonly changed: { readonly keys: readonly (keyof RoomConfig)[]; readonly until: number } | null;
  /** 준비했는데 방장이 설정을 바꿔 풀렸다. */
  readonly reset: boolean;
  /** 잠깐 밝히는 줄(이 사람들 때문에 출발할 수 없다). */
  readonly called: { readonly ids: readonly number[]; readonly until: number } | null;
  readonly copiedUntil: number;
  /** 초대 링크를 한 번이라도 복사했다. */
  readonly invited: boolean;
  readonly copyFailed: boolean;
  /** 이용이 많아 출발이 막힌 때. */
  readonly limitedAt: number | null;
  /** 지난 말을 올려 보는 동안, 올리기 시작할 때의 마지막 줄. 바닥에 있으면 null. */
  readonly readTo: ChatLine | null;
}

export const LOBBY_START: LobbyUi = {
  focus: 'go', cutFrom: null, armed: null, deafUntil: 0, changed: null, reset: false, called: null, copiedUntil: 0, invited: false, copyFailed: false, limitedAt: null, readTo: null,
};

/** 한 번 누른 확인이 저절로 풀리는 시간. */
export const CONFIRM_MS = 3000;

// ── 그릴 것 ──

/** 사람 줄의 상태 칸. idle = 준비 전 · over = 방의 등급 제한에 걸리는 차 · build = 옛 버전의 게임. */
export type SeatState = 'host' | 'ready' | 'idle' | 'over' | 'garage' | 'loading' | 'build' | 'lost' | 'racing';
const STATE_TEXT: Readonly<Record<SeatState, string>> = {
  host: '방장',
  ready: '준비 완료',
  idle: '준비 전',
  over: '등급 초과',
  garage: '차 고르는 중',
  loading: '불러오는 중',
  build: '새로 고침 필요',
  lost: '연결 끊김',
  racing: '',
};

/** 목록의 한 줄(사람은 들어온 순서, 그 아래 AI). */
export interface LobbyRow {
  key: SeatKey | AiKey;
  ai: boolean;
  me: boolean;
  nick: string;
  /** 「우승 n번」. 0이면 null(보이지 않는다). */
  wins: number | null;
  carId: string;
  /** 이 게임이 모르는 차면 null(그림도 없다). */
  carName: string | null;
  /** 등급 칩. 방 안의 등급이 섞였을 때만. */
  carClass: string | null;
  /** 왕관과 ✓를 가르는 상태. AI이거나 혼자면 null(칸이 빈다). */
  state: SeatState | null;
  text: string;
  /** 달리는 중이면 「2/2」(화면이 뒤에 「랩」을 붙인다). */
  lap: string | null;
  /** 온 밝기인가. 아니면 흐린 줄이다. */
  lit: boolean;
  /** 자리 색 띠. AI이거나 사람이 혼자면 null. */
  color: string | null;
  /** 방장이 이 줄에 할 수 있는 일. 있으면 줄이 포커스를 받는다. */
  act: '내보내기' | '빼기' | null;
  /** 한 번 눌렀다(LOBBY_TEXT.kick). */
  armed: boolean;
  called: boolean;
}

/** 주 버튼을 누르면 하는 일. */
export type GoAct = 'copy' | 'start' | 'ready' | 'unready' | 'garage' | 'retry';
export interface GoButton {
  /** null이면 지금은 눌러도 아무 일이 없다. */
  act: GoAct | null;
  /** 말 앞의 닉네임(「민수_02 빼고 출발」): 자리가 모자라면 닉네임만 줄인다. */
  nick?: string;
  label: string;
  /** 버튼 안의 작은 글. */
  sub?: string;
  /** 빨간 띠: 지금 누르면 되는 일이다. */
  band: boolean;
  check?: boolean;
  busy?: boolean;
  /** 받는 중(0~1). */
  progress?: number;
}

export interface LobbyView {
  /** 사람이 나 혼자다: 주 버튼이 초대이고 그 아래에 코드 한 줄. */
  solo: boolean;
  /** 내 연결이 끊겼다: 목록이 흐려진다. */
  offline: boolean;
  /** 제목 아래 한 줄. fresh = 방금 바뀐 낱말. */
  setup: { key: keyof RoomConfig; text: string; fresh: boolean }[];
  rows: LobbyRow[];
  /** 「482 913」. 초대 줄의 끝, 혼자면 버튼 아래. */
  code: string;
  invite: { label: string; check: boolean } | null;
  addAi: boolean;
  /** 버튼 위 한 줄(warn = 주의 색). */
  note: { text: string; tone: 'warn' | 'plain' } | null;
  /** 복사하지 못했다: 선택해 둘 초대 링크. */
  link: string | null;
  go: GoButton;
  /** 「차 바꾸기」 · 「레이스 설정」 버튼. */
  car: boolean;
  setupButton: boolean;
  /** 혼자이고 링크를 복사한 뒤(LOBBY_TEXT.waiting). */
  waiting: boolean;
  chat: { lines: readonly ChatLine[]; fresh: boolean } | null;
  prompts: Prompt[];
  /** 조작 안내 줄이 한 번 더 누르라고 묻는 중. */
  asking: boolean;
  /** 포커스를 받는 것(위에서부터). */
  targets: LobbyFocus[];
}

export function lobbyView(l: Lobby, ui: LobbyUi, now: number): LobbyView {
  const { room } = l;
  const { solo, online } = factsOf(l);
  const targets = targetsOf(l);
  const has = (key: LobbyFocus): boolean => targets.includes(key);
  const go = goOf(l, ui, now);
  const copied = now < ui.copiedUntil;
  const asking = armedKey(ui, now) === 'leave';
  return {
    solo,
    offline: !online,
    setup: setupOf(l, ui, now),
    rows: rowsOf(l, ui, now),
    code: room.code.replace(/^(\d{3})(\d{3})$/, '$1 $2'),
    invite: has('invite') ? { label: copied ? LOBBY_TEXT.copied : LOBBY_TEXT.invite, check: copied } : null,
    addAi: has('addAi'),
    note: noteOf(l, ui, now),
    link: online && ui.copyFailed ? inviteLink(l.origin, room.code) : null,
    go,
    car: has('car'),
    setupButton: has('setup'),
    waiting: solo && ui.invited,
    chat: has('chat') ? { lines: l.chat, fresh: ui.readTo !== null && l.chat.at(-1) !== ui.readTo } : null,
    prompts: promptsOf(targets, ui.focus === 'chat', asking, go.busy === true),
    asking,
    targets,
  };
}

export const inviteLink = (origin: string, code: string): string => `${origin}/?room=${code}`;

// ── 방에서 읽는 것 ──

export const seatOf = ({ room, me }: Lobby): SeatView | undefined => room.seats.find((s) => s.id === me);
export const isHost = ({ room, me }: Lobby): boolean => room.hostId === me;

/** 여러 곳이 같이 보는 사실. */
function factsOf(l: Lobby): { solo: boolean; online: boolean; canSetUp: boolean; overClass: boolean } {
  const { room, cap } = l;
  const mine = seatOf(l);
  const online = l.link.at === 'on';
  return {
    solo: room.seats.length === 1,
    online,
    /** 설정과 AI는 방장이 대기실에서만 바꾼다(방의 규칙 그대로 — 레이스나 결과 중에 먼저 돌아온 방장이 있다). */
    canSetUp: online && isHost(l) && room.phase === 'lobby',
    /** 내 차가 방의 등급 제한에 걸린다. */
    overClass: cap !== null && mine !== undefined && !canDrive(room.config.classes, mine.carClass),
  };
}

/** 이어져 있는 사람들의 게임 가운데 가장 새 버전(「2.10」이 「2.9」보다 새것이다). 끊긴 자리는 빈 글이라 늘 진다. */
const newestBuild = ({ seats }: RoomView): string => seats.map((s) => s.build).reduce((a, b) => (a.localeCompare(b, 'en', { numeric: true }) < 0 ? b : a), '');

/** 이 사람이 옛 버전의 게임을 띄워 두었나. 섞이면 출발이 막히므로 그 사람의 화면은 새로 고침을 권한다(설계 2-6). */
export function isOutdated(room: RoomView, id: number): boolean {
  const s = room.seats.find((v) => v.id === id);
  return s !== undefined && !s.lost && s.build !== newestBuild(room);
}

/** 달리는 사람의 지금 랩(「2/2」). 포기한 사람과, 결승하고 돌아와 다음 판을 미리 준비한 사람은 대기실의 상태로 보인다. */
function lapOf({ phase, race, config }: RoomView, s: SeatView): string | null {
  const runner = phase === 'race' && !s.ready ? race?.runners.find((r) => r.id === s.id && !r.out) : undefined;
  return runner ? `${Math.min(runner.laps + 1, config.laps)}/${config.laps}` : null;
}

function stateOf(room: RoomView, s: SeatView): SeatState {
  if (s.lost) return 'lost';
  if (lapOf(room, s) !== null) return 'racing';
  if (isOutdated(room, s.id)) return 'build';
  if (s.id === room.hostId) return 'host';
  if (s.ready) return 'ready';
  if (s.away === 'garage') return 'garage';
  if (!canDrive(room.config.classes, s.carClass)) return 'over';
  return s.away === 'loading' ? 'loading' : 'idle';
}

/** 방장이 기다리는 사람들. 끊긴 사람도 든다 — 돌아올 수 있으니 말없이 두고 가지 않는다. */
export const waitingFor = (room: RoomView): SeatView[] => room.seats.filter((s) => s.id !== room.hostId && stateOf(room, s) !== 'ready');

/** 그 줄(go = 기다리는 사람 모두)의 사람과 상태. 한 번 누른 뒤에 달라지면 확인을 푼다. */
export const aboutOf = (room: RoomView, key: 'go' | SeatKey | 'leave'): string =>
  key === 'leave' ? '' : (key === 'go' ? waitingFor(room) : room.seats.filter((s) => seatKey(s.id) === key)).map((s) => `${s.id}:${stateOf(room, s)}`).join();

export const seatKey = (id: number): SeatKey => `seat:${id}`;

/** 확인을 기다리는 것(시간이 지났으면 null). */
export const armedKey = (ui: LobbyUi, now: number): 'go' | SeatKey | 'leave' | null => (ui.armed && now < ui.armed.at + CONFIRM_MS ? ui.armed.key : null);

// ── 설정 줄과 등급 ──

/** 이름을 모르는 값(더 새 버전의 게임이 보낸 것)은 그 글자 그대로. */
const nameOf = (names: Readonly<Record<string, string>>, id: string): string => (Object.hasOwn(names, id) ? names[id]! : id);

/** 정한 등급의 이름: 「A 등급 이하」 · 가장 낮은 등급이면 「B 등급만」. */
export const capLabel = (cap: CarClass): string => `${CLASS_LABEL[cap]}${isLowest(cap) ? '만' : ' 이하'}`;
const isLowest = (cap: CarClass): boolean => cap === CLASS_ORDER[0];

/** 못 타는 차를 타고 있는 사람에게: 까닭 한 줄과 차고로 가는 버튼의 말. */
function overText(cap: CarClass): { say: string; go: string } {
  if (isLowest(cap)) return { say: `이 방에서는 ${CLASS_LABEL[cap]} 차만 탈 수 있습니다.`, go: `${CLASS_LABEL[cap]} 차 고르기` };
  const above = CLASS_ORDER.slice(CLASS_ORDER.indexOf(cap) + 1).join(', ');
  return { say: `이 방에서는 ${above} 등급 차를 탈 수 없습니다.`, go: `${capLabel(cap)} 차 고르기` };
}

/** 정하지 않은 등급은 쓰지 않는다 — 처음 보는 사람은 「제한 없음」이 무엇의 제한인지 모른다. */
function setupOf({ room: { config }, cap }: Lobby, ui: LobbyUi, now: number): LobbyView['setup'] {
  const words: [keyof RoomConfig, string][] = [
    ['trackId', trackById(config.trackId)?.name.ko ?? config.trackId],
    ['laps', `${config.laps}랩`],
    ['timeOfDay', nameOf(TIME_LABEL, config.timeOfDay)],
    ['weather', nameOf(WEATHER_LABEL, config.weather)],
  ];
  if (cap !== null) words.push(['classes', capLabel(cap)]);
  const fresh = ui.changed && now < ui.changed.until ? ui.changed.keys : [];
  return words.map(([key, text]) => ({ key, text, fresh: fresh.includes(key) }));
}

// ── 목록 ──

function rowsOf(l: Lobby, ui: LobbyUi, now: number): LobbyRow[] {
  const { room, me, ai } = l;
  const { solo, online, canSetUp } = factsOf(l);
  const armed = armedKey(ui, now);
  const called = ui.called && now < ui.called.until ? ui.called.ids : [];
  const mixed = new Set([...room.seats.map((s) => s.carClass), ...ai.map((a) => a.spec.carClass)]).size > 1;
  const car = (carId: string, carClass: string) => ({ carId, carName: carById(carId)?.shortName ?? null, carClass: mixed ? carClass : null });
  const people = room.seats.map((s): LobbyRow => {
    const state = stateOf(room, s), key = seatKey(s.id);
    return {
      key, ai: false, me: s.id === me, nick: s.nick, wins: s.wins || null, ...car(s.carId, s.carClass),
      state: solo ? null : state,
      text: solo ? '' : STATE_TEXT[state],
      lap: lapOf(room, s),
      lit: state === 'host' || state === 'ready' || state === 'racing' || solo,
      color: solo ? null : colorOf(s),
      act: online && isHost(l) && s.id !== me && !s.lost ? '내보내기' : null,
      armed: armed === key,
      called: called.includes(s.id),
    };
  });
  const racers = ai.map(({ driver, spec }, i): LobbyRow => ({
    key: `ai:${room.ai[i]!}`, ai: true, me: false, nick: driver.name, wins: null, ...car(spec.id, spec.carClass),
    state: null, text: '', lap: null, lit: false, color: null, act: canSetUp ? '빼기' : null, armed: false, called: false,
  }));
  return [...people, ...racers];
}

/** 그 사람의 색: 목록의 차례가 아니라 방이 준 자리 번호로 고른다(누가 나가도 남은 사람의 색은 그대로다). */
const colorOf = ({ slot }: SeatView): string => SEAT_TEXT_COLORS[slot]!;

// ── 버튼과 그 위의 한 줄 ──

export function goOf(l: Lobby, ui: LobbyUi, now: number): GoButton {
  const { solo, online, overClass } = factsOf(l);
  if (!online) return l.link.at === 'off' ? { act: 'retry', label: '다시 연결', band: true } : { act: null, label: '다시 연결하는 중', busy: true, band: false };
  if (solo) return now < ui.copiedUntil ? { act: 'copy', label: LOBBY_TEXT.copied, check: true, band: true } : { act: 'copy', label: LOBBY_TEXT.invite, band: true };
  if (overClass) return { act: 'garage', label: overText(l.cap!).go, band: true };
  if (isHost(l)) return startOf(l.room, ui, now);
  const mine = seatOf(l);
  if (mine?.ready) return { act: 'unready', label: '준비 취소', band: false };
  if (mine?.away !== 'loading') return { act: 'ready', label: '준비', band: true };
  const { pct } = mine;
  return pct === null ? { act: null, label: '불러오는 중', band: false } : { act: null, label: `불러오는 중 ${pct}%`, progress: pct / 100, band: false };
}

function startOf(room: RoomView, ui: LobbyUi, now: number): GoButton {
  const waiting = waitingFor(room), [first] = waiting;
  if (armedKey(ui, now) === 'go' && first) {
    return waiting.length === 1 ? { act: 'start', nick: first.nick, label: '빼고 출발', band: true } : { act: 'start', label: `${waiting.length}명 빼고 출발`, band: true };
  }
  const open = room.phase === 'lobby';
  return { act: open ? 'start' : null, label: '출발', ...(first && { sub: `${waiting.length}명 기다리는 중` }), band: open && !first && !isLimited(ui, now) };
}

/** 하루 몫은 한국 시각 오전 9시에 풀린다 = UTC 0시. */
const DAY = 86_400_000, KST_MIDNIGHT = 15 * 3_600_000;
export const isLimited = (ui: LobbyUi, now: number): boolean => ui.limitedAt !== null && Math.floor(now / DAY) === Math.floor(ui.limitedAt / DAY);
/** 「오늘/내일 오전 9시」: 자정부터 8시 59분까지는 오늘이다. */
export const openDay = (now: number): '오늘' | '내일' => (now % DAY >= KST_MIDNIGHT ? '오늘' : '내일');

/** 한 줄뿐이라 겹치면 앞의 것이다: 지금 풀어야 하는 것부터(못 타는 차를 바꾸기 전에는 다시 준비할 수도 없다). */
function noteOf(l: Lobby, ui: LobbyUi, now: number): LobbyView['note'] {
  const { online, overClass } = factsOf(l);
  if (!online) return { tone: 'warn', text: l.link.at === 'off' ? '다시 연결하지 못했습니다.' : '연결이 끊겼습니다.' };
  if (ui.copyFailed) return { tone: 'warn', text: `복사하지 못했습니다. ${l.mac ? '⌘C' : 'Ctrl+C'}를 눌러 주세요.` };
  if (overClass) return { tone: 'plain', text: overText(l.cap!).say };
  if (isLimited(ui, now)) return { tone: 'plain', text: `이용이 많아 ${openDay(now)} 오전 9시부터 출발할 수 있습니다.` };
  if (l.room.phase === 'race') return { tone: 'plain', text: '지금 레이스 중입니다. 다음 판부터 함께 달립니다.' };
  return ui.reset ? { tone: 'plain', text: '방장이 설정을 바꿨습니다. 다시 준비해 주세요.' } : null;
}

// ── 포커스와 조작 안내 ──

export function targetsOf(l: Lobby): LobbyFocus[] {
  const { room } = l;
  const { solo, online, canSetUp, overClass } = factsOf(l);
  if (!online) return ['go'];
  const targets: LobbyFocus[] = [];
  if (isHost(l)) targets.push(...room.seats.filter((s) => s.id !== l.me && !s.lost).map((s) => seatKey(s.id)));
  if (canSetUp) targets.push(...room.ai.map((n): AiKey => `ai:${n}`));
  if (!solo && room.seats.length < ROOM_MAX) targets.push('invite');
  if (!solo && canSetUp && room.seats.length + room.ai.length < ROOM_MAX) targets.push('addAi');
  targets.push('go');
  // 못 타는 차면 주 버튼이 차고로 간다. 혼자일 때만은 주 버튼이 초대라 따로 있어야 한다
  if (solo || !overClass) targets.push('car');
  if (canSetUp) targets.push('setup');
  if (!solo) targets.push('chat');
  return targets;
}

/** 지금 듣는 키만. 채팅 칸에서는 Enter와 Esc가 칸의 것이다. 「T 채팅」은 칸의 키캡이 말한다. */
function promptsOf(targets: readonly LobbyFocus[], typing: boolean, asking: boolean, busy: boolean): Prompt[] {
  if (typing) return [{ keys: ['Enter'], label: '보내기' }, { keys: ['Esc'], label: '닫기' }];
  if (asking) return [{ keys: ['Esc'], label: '한 번 더 누르면 방에서 나갑니다' }];
  const beside = targets.filter((k) => k === 'car' || k === 'setup').length;
  return [
    ...(targets.length > 1 + beside ? [{ keys: ['↑', '↓'], label: '항목' }] : []),
    ...(beside > 0 ? [{ keys: ['←', '→'], label: '이동' }] : []),
    ...(busy ? [] : [{ keys: ['Enter'], label: '선택' }]),
    { keys: ['Esc'], label: '나가기' },
  ];
}

// ── 채팅 ──

/** 채팅의 한 줄. 색은 말할 때의 자리 색이다: 그 사람이 나가고 자리를 다른 사람이 받아도 지난 말은 그대로다. */
export interface ChatLine {
  /** null이면 방이 하는 말. */
  readonly nick: string | null;
  readonly color: string | null;
  readonly text: string;
}

/** 남겨 두는 지난 말. 방은 채팅을 저장하지 않아, 이 방에 들어온 뒤에 받은 것뿐이다. */
export const CHAT_KEEP = 100;

/**
 * 방의 소식을 채팅에 잇는다(채팅에 쓸 것이 없으면 받은 목록 그대로). 화면이 아니라 방을 쥔 쪽이 부른다 — 차고나 레이스에 가 있는 동안의 말도 남게.
 * room = 지금 보이는 방, 방마다 빈 목록에서 시작한다.
 */
export function hearChat(log: readonly ChatLine[], news: RoomNews, room: RoomView, me: number): readonly ChatLine[] {
  const line = lineOf(news, room, me);
  return line ? [...log, line].slice(-CHAT_KEEP) : log;
}

function lineOf(news: RoomNews, { seats }: RoomView, me: number): ChatLine | undefined {
  const fromRoom = (text: string): ChatLine => ({ nick: null, color: null, text });
  if (news.t === 'chat') {
    const from = seats.find((s) => s.id === news.id);
    return { nick: news.nick, color: from ? colorOf(from) : null, text: news.text };
  }
  if (news.t === 'notice' && news.what === 'host') return fromRoom(news.id === me ? '방장이 되었습니다.' : `${news.nick} 님이 방장이 되었습니다.`);
  if (news.t === 'no' && news.why === 'chat') return fromRoom('채팅을 너무 빨리 보냈습니다. 잠시 뒤 다시 보내 주세요.');
  return undefined;
}
