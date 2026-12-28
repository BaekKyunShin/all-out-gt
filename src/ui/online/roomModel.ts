import { carById } from '../../data/cars';
import { trackById } from '../../data/tracks';
import type { LinkState } from '../../online/room/client';
import { canDrive, ROOM_MAX } from '../../online/room/protocol';
import type { RoomConfig, RoomView, RunnerView, SeatView } from '../../online/room/protocol';
import type { CarClass, CarSpec } from '../../sim/vehicle/types';
import { CONFIRM_MS } from '../kit/askTwice';
import type { Prompt } from '../kit/promptBar';
import { CLASS_LABEL, CLASS_ORDER, TIME_LABEL, WEATHER_LABEL } from '../menu/model';
import { capLabel, isLowest } from './classLimit';
import type { ChatLine } from './roomChat';
import { colorOf } from './seatColors';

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
  /** 「AI 차 추가」에 포커스하면 옆에 뜨는 말. 둘째 줄은 친구 차가 통과하는 방에서만(LobbyView.aiHint). */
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

/** 무엇을 누를 수 있는지를 정하는 것(누르는 일은 이것만 본다 — roomPress.ts). */
export interface LobbyRoom {
  room: RoomView;
  /** 내 선수 번호. */
  me: number;
  link: Pick<LinkState, 'at'>;
  /** 방장이 정한 등급 상한(classCapOf). null = 제한 없음. */
  cap: CarClass | null;
}

/** 그릴 때 더 드는 것까지. AI를 뽑는 규칙은 src/app/room에 있고 ui는 app을 가져오지 않으므로 App이 넘긴다. */
export interface Lobby extends LobbyRoom {
  /** room.ai의 차례대로(roomAi). */
  ai: readonly AiRacer[];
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
  /** 한 번 눌러 확인을 기다리는 것: go = 빼고 출발 · 사람 줄 = 내보내기 · leave = 방 나가기. last = 연달아 눌렀으면 그 마지막 때. */
  readonly armed: { readonly key: 'go' | SeatKey | 'leave'; readonly at: number; readonly last?: number } | null;
  /** 이 시각까지 Enter를 듣지 않는다(누르려던 것이 방금 다른 것으로 바뀌었다). */
  readonly deafUntil: number;
  /** 이 시각까지 Esc를 듣지 않는다(대기실 화면에 막 왔거나 방금 Esc를 눌렀다). */
  readonly escUntil: number;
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

/** 처음 상태. 방에 새로 들어갈 때마다(다른 방이든 나갔다 온 방이든) 이것으로 되돌린다 — 지난 방의 까닭과 묻던 것이 남지 않게. 끊겼다 이은 것은 같은 방이라 두고 seeRoom에 맡긴다. */
export const LOBBY_START: LobbyUi = {
  focus: 'go', cutFrom: null, armed: null, deafUntil: 0, escUntil: 0, changed: null, reset: false, called: null, copiedUntil: 0, invited: false, copyFailed: false, limitedAt: null, readTo: null,
};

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
  /** 그 사람이 고른 색(기본 색이면 null). AI는 늘 null — 사람과 갈리게 그림을 회색으로 둔다. */
  paint: number | null;
  /** 등급 칩. 방 안의 등급이 섞였을 때만. */
  carClass: string | null;
  /** 상태(글자색과 ✓). AI이거나 혼자면 null(칸이 빈다). */
  state: SeatState | null;
  /** 왕관: 방장(혼자면 없다). 옆의 말이 「방장」이 아닐 때도 있다 — 왜 출발하지 않는지 손님이 안다. */
  host: boolean;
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
export type GoAct = 'copy' | 'start' | 'ready' | 'unready' | 'garage' | 'retry' | 'reload';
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
  aiHint: readonly string[];
  /** 버튼 위의 까닭(warn = 주의 색). 줄바꿈이 있으면 두 줄이다. */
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
    aiHint: LOBBY_TEXT.aiHint.slice(0, room.config.bump ? 1 : 2),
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

export const seatOf = ({ room, me }: LobbyRoom): SeatView | undefined => room.seats.find((s) => s.id === me);
export const isHost = ({ room, me }: LobbyRoom): boolean => room.hostId === me;

/** 여러 곳이 같이 보는 사실. */
function factsOf(l: LobbyRoom): { solo: boolean; online: boolean; canSetUp: boolean; overClass: boolean } {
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

/** 이 사람이 옛 버전의 게임을 띄워 두었나. */
export function isOutdated(room: RoomView, id: number): boolean {
  const s = room.seats.find((v) => v.id === id);
  return s !== undefined && !s.lost && s.build !== newestBuild(room);
}

/**
 * 내 게임이 옛 버전이라 준비하거나 출발을 눌러도 달릴 수 없나(방의 startRefusal과 같은 잣대): 손님이면 방장과, 방장이면 준비한 사람이나 손님 모두와 버전이 다르다.
 * 옛 버전끼리는 새로 온 사람을 빼고 달릴 수 있다. 끊긴 자리는 버전을 모르니 세지 않는다.
 */
function mustReload(l: LobbyRoom): boolean {
  const { room, me } = l;
  if (!isOutdated(room, me)) return false;
  const others = room.seats.filter((s) => s.id !== me && !s.lost), differs = (s: SeatView): boolean => s.build !== seatOf(l)?.build;
  return isHost(l) ? others.every(differs) || others.some((s) => s.ready && differs(s)) : others.some((s) => s.id === room.hostId && differs(s));
}

/**
 * 대기실에서 볼 때 지금 트랙을 달리는 사람(목록의 랩과 장면의 빈 출발 칸이 같이 본다). 포기한 사람과, 결승하고 돌아와 다음 판을 미리 준비한 사람은 아니다.
 * 대기실을 보고 있는 나도 아니다: 끊긴 채 결승하고 나왔으면 방은 이어질 때까지 내가 달리는 줄 안다.
 */
export const racingOf = ({ phase, race }: RoomView, me: number, s: Pick<SeatView, 'id' | 'ready'>): RunnerView | undefined =>
  phase === 'race' && s.id !== me && !s.ready ? race?.runners.find((r) => r.id === s.id && !r.out) : undefined;

/** 달리는 사람의 지금 랩(「2/2」). */
function lapOf({ room, me }: Pick<LobbyRoom, 'room' | 'me'>, s: SeatView): string | null {
  const runner = racingOf(room, me, s), { laps } = room.config;
  return runner ? `${Math.min(runner.laps + 1, laps)}/${laps}` : null;
}

function stateOf({ room, me }: Pick<LobbyRoom, 'room' | 'me'>, s: SeatView): SeatState {
  if (s.lost) return 'lost';
  if (racingOf(room, me, s)) return 'racing';
  if (isOutdated(room, s.id)) return 'build';
  const over = !canDrive(room.config.classes, s.carClass);
  if (s.id === room.hostId) return over ? 'over' : 'host';
  if (s.ready) return 'ready';
  if (s.away === 'garage') return 'garage';
  if (over) return 'over';
  return s.away === 'loading' ? 'loading' : 'idle';
}

/**
 * 방장이 기다리는 사람들: 준비 전인 손님과, 준비했어도 방장보다 옛 버전이라 함께 달릴 수 없는 손님. 끊긴 사람도 든다 — 돌아올 수 있으니 말없이 두고 가지 않는다.
 */
export function waitingFor(room: RoomView): SeatView[] {
  const build = room.seats.find((s) => s.id === room.hostId)?.build;
  return room.seats.filter((s) => s.id !== room.hostId && (!s.ready || (s.build !== build && isOutdated(room, s.id))));
}

/** 그 줄(go = 기다리는 사람 모두)의 사람과 상태. 한 번 누른 뒤에 달라지면 확인을 푼다. */
export const aboutOf = (l: LobbyRoom, key: 'go' | SeatKey | 'leave'): string =>
  key === 'leave' ? '' : (key === 'go' ? waitingFor(l.room) : l.room.seats.filter((s) => seatKey(s.id) === key)).map((s) => `${s.id}:${stateOf(l, s)}`).join();

export const seatKey = (id: number): SeatKey => `seat:${id}`;

/** 확인을 기다리는 것(시간이 지났으면 null). */
export const armedKey = (ui: LobbyUi, now: number): 'go' | SeatKey | 'leave' | null => (ui.armed && now < ui.armed.at + CONFIRM_MS ? ui.armed.key : null);

// ── 설정 줄과 등급 ──

/** 이름을 모르는 값(더 새 버전의 게임이 보낸 것)은 그 글자 그대로. */
const nameOf = (names: Readonly<Record<string, string>>, id: string): string => (Object.hasOwn(names, id) ? names[id]! : id);

/** 못 타는 차를 타고 있는 사람에게: 까닭 한 줄과 차고로 가는 버튼의 말. */
function overText(cap: CarClass): { say: string; go: string } {
  if (isLowest(cap)) return { say: `이 방에서는 ${CLASS_LABEL[cap]} 차만 탈 수 있습니다.`, go: `${CLASS_LABEL[cap]} 차 고르기` };
  const above = CLASS_ORDER.slice(CLASS_ORDER.indexOf(cap) + 1).join(', ');
  return { say: `이 방에서는 ${above} 등급 차를 탈 수 없습니다.`, go: `${capLabel(cap)} 차 고르기` };
}

/**
 * 등급과 친구 차는 처음 값(제한 없음 · 부딪힘)이면 쓰지 않는다: 늘 있는 말은 읽히지 않는다. 처음 값으로 되돌렸을 때만 바뀐 낱말이 밝은 동안 보인다
 * — 그냥 사라지면 손님은 무엇이 바뀌었는지 모른다.
 */
function setupOf({ room: { config }, cap }: LobbyRoom, ui: LobbyUi, now: number): LobbyView['setup'] {
  const words: [keyof RoomConfig, string][] = [
    ['trackId', trackById(config.trackId)?.name.ko ?? config.trackId],
    ['laps', `${config.laps}랩`],
    ['timeOfDay', nameOf(TIME_LABEL, config.timeOfDay)],
    ['weather', nameOf(WEATHER_LABEL, config.weather)],
  ];
  const fresh = ui.changed && now < ui.changed.until ? ui.changed.keys : [];
  if (cap !== null || fresh.includes('classes')) words.push(['classes', cap === null ? '등급 제한 없음' : capLabel(cap)]);
  if (!config.bump || fresh.includes('bump')) words.push(['bump', config.bump ? '친구 차 부딪힘' : '친구 차 통과']);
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
    const state = stateOf(l, s), key = seatKey(s.id);
    return {
      key, ai: false, me: s.id === me, nick: s.nick, wins: s.wins || null, ...car(s.carId, s.carClass), paint: s.paint,
      state: solo ? null : state,
      host: !solo && s.id === room.hostId,
      text: solo ? '' : STATE_TEXT[state],
      lap: lapOf(l, s),
      lit: state === 'host' || state === 'ready' || state === 'racing' || solo,
      color: solo ? null : colorOf(s),
      act: online && isHost(l) && s.id !== me && !s.lost ? '내보내기' : null,
      armed: armed === key,
      called: called.includes(s.id),
    };
  });
  const racers = ai.map(({ driver, spec }, i): LobbyRow => ({
    key: `ai:${room.ai[i]!}`, ai: true, me: false, nick: driver.name, wins: null, ...car(spec.id, spec.carClass), paint: null,
    state: null, host: false, text: '', lap: null, lit: false, color: null, act: canSetUp ? '빼기' : null, armed: false, called: false,
  }));
  return [...people, ...racers];
}

/** 누를 수 있는 줄의 이름표(화면 읽기 도구): 보이는 것 모두와 할 일. 이름표가 줄 안의 글을 대신하므로 빠뜨리면 읽히지 않는다. */
export function rowLabel(r: LobbyRow): string {
  if (r.armed) return `${r.nick} ${LOBBY_TEXT.kick.join(' ')}`;
  const wins = r.wins === null ? null : `우승 ${r.wins}번`, carClass = r.carClass === null ? null : `${r.carClass} 등급`;
  return [r.ai ? `AI ${r.nick}` : r.nick, wins, r.carName, carClass, r.lap === null ? r.text : `${r.lap}랩`, r.act].filter(Boolean).join(', ');
}

// ── 버튼과 그 위의 한 줄 ──

export function goOf(l: LobbyRoom, ui: LobbyUi, now: number): GoButton {
  const { solo, online, overClass } = factsOf(l);
  if (!online) return l.link.at === 'off' ? { act: 'retry', label: '다시 연결', band: true } : { act: null, label: '다시 연결하는 중', busy: true, band: false };
  if (solo) return now < ui.copiedUntil ? { act: 'copy', label: LOBBY_TEXT.copied, check: true, band: true } : { act: 'copy', label: LOBBY_TEXT.invite, band: true };
  if (mustReload(l)) return { act: 'reload', label: '새로 고침', band: true };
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
  // 결과를 보이는 동안에는 모두 준비했을 때만(방의 onStart와 같은 잣대): 결과표를 보는 사람을 끌고 가지 않는다
  const open = room.phase === 'lobby' || (room.phase === 'results' && !first);
  return { act: open ? 'start' : null, label: '출발', ...(first && { sub: `${waiting.length}명 기다리는 중` }), band: open && !first && !isLimited(ui, now) };
}

/** 하루 몫은 한국 시각 오전 9시에 풀린다 = UTC 0시. */
const DAY = 86_400_000, KST_MIDNIGHT = 15 * 3_600_000;
export const isLimited = (ui: LobbyUi, now: number): boolean => ui.limitedAt !== null && Math.floor(now / DAY) === Math.floor(ui.limitedAt / DAY);
/** 「오늘/내일 오전 9시」: 자정부터 8시 59분까지는 오늘이다. */
export const openDay = (now: number): '오늘' | '내일' => (now % DAY >= KST_MIDNIGHT ? '오늘' : '내일');

/** 까닭은 하나뿐이라 겹치면 앞의 것이다: 지금 풀어야 하는 것부터(옛 버전이면 차를 바꿔도, 못 타는 차면 다시 준비해도 달릴 수 없다). */
function noteOf(l: Lobby, ui: LobbyUi, now: number): LobbyView['note'] {
  const { online, overClass } = factsOf(l);
  if (!online) return { tone: 'warn', text: l.link.at === 'off' ? '다시 연결하지 못했습니다.' : '연결이 끊겼습니다.' };
  if (ui.copyFailed) return { tone: 'warn', text: `복사하지 못했습니다. ${l.mac ? '⌘C' : 'Ctrl+C'}를 눌러 주세요.` };
  if (isOutdated(l.room, l.me)) return { tone: 'plain', text: '게임이 새 버전으로 바뀌었습니다.\n새로 고침하면 이 방으로 바로 돌아옵니다.' };
  if (overClass) return { tone: 'plain', text: overText(l.cap!).say };
  if (isLimited(ui, now)) return { tone: 'plain', text: `이용이 많아 ${openDay(now)} 오전 9시부터 출발할 수 있습니다.` };
  if (l.room.phase === 'race') return { tone: 'plain', text: '지금 레이스 중입니다. 다음 판부터 함께 달립니다.' };
  return ui.reset ? { tone: 'plain', text: '방장이 설정을 바꿨습니다. 다시 준비해 주세요.' } : null;
}

// ── 포커스와 조작 안내 ──

export function targetsOf(l: LobbyRoom): LobbyFocus[] {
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
  if (asking) return [{ keys: ['Esc'], label: '한 번 더 누르면 방에서 나갑니다.' }];
  const beside = targets.filter((k) => k === 'car' || k === 'setup').length;
  return [
    ...(targets.length > 1 + beside ? [{ keys: ['↑', '↓'], label: '항목' }] : []),
    ...(beside > 0 ? [{ keys: ['←', '→'], label: '이동' }] : []),
    ...(busy ? [] : [{ keys: ['Enter'], label: '선택' }]),
    { keys: ['Esc'], label: '나가기' },
  ];
}
