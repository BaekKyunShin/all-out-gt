import type { RoomSay } from '../../online/room/client';
import { sameConfig } from '../../online/room/protocol';
import type { RoomConfig, RoomView } from '../../online/room/protocol';
import { CONFIRM_MS, DEAF_MS } from '../kit/askTwice';
import { aboutOf, armedKey, goOf, isHost, isLimited, isOutdated, LOBBY_START, seatKey, seatOf, targetsOf, waitingFor } from './roomModel';
import type { ChatLine } from './roomChat';
import type { GoAct, LobbyFocus, LobbyRoom, LobbyUi } from './roomModel';

/**
 * 친구 방 대기실에서 누르는 일의 순수 상태 기계(설계 2-2): 화면 안의 상태(LobbyUi)를 고치고, 할 일이 있으면 돌려준다.
 * 화면이 부르는 것: 키 · 클릭은 focusOn · pressEnter · pressEsc(누르고 있어 되풀이되는 키는 걸러서), 방이 바뀔 때마다 seeRoom(차고에 가 있는 동안에도),
 * 다시 그린 뒤에는 nextChange의 때에 타이머 하나. now는 roomModel과 같은 벽시계다.
 * 치던 채팅 글은 화면이 쥔다: 끊겨서 칸이 사라져도(LobbyView.chat이 null) 버리지 말고, 이어져 포커스가 chat으로 돌아오면 그 글과 함께 칸을 연다.
 */

/** 화면이 할 일. */
export type LobbyAct =
  /** 초대 링크를 복사하고 copied로 알린다. */
  | { t: 'copy' }
  /** 다시 연결. */
  | { t: 'retry' }
  /** 페이지를 다시 연다(그 방으로 돌아온다). */
  | { t: 'reload' }
  | { t: 'garage' }
  | { t: 'setup' }
  /** 채팅 칸의 글을 보낸다. */
  | { t: 'chat' }
  | { t: 'leave' }
  | { t: 'send'; msg: RoomSay };

export interface Pressed { ui: LobbyUi; act: LobbyAct | null }

const COPIED_MS = 2000, CALLED_MS = 900, CHANGED_MS = 2400;

const only = (ui: LobbyUi): Pressed => ({ ui, act: null });
const send = (msg: RoomSay): LobbyAct => ({ t: 'send', msg });

export function focusOn(ui: LobbyUi, focus: LobbyFocus): LobbyUi {
  return focus === ui.focus ? ui : { ...ui, focus, armed: null, deafUntil: 0, escUntil: 0 };
}

/** 주 버튼을 누르면 할 일(출발만은 방을 보고 정한다). */
const GO_ACTS: Readonly<Record<Exclude<GoAct, 'start'>, LobbyAct>> = {
  copy: { t: 'copy' },
  retry: { t: 'retry' },
  reload: { t: 'reload' },
  garage: { t: 'garage' },
  ready: send({ t: 'ready', on: true }),
  unready: send({ t: 'ready', on: false }),
};

/** 방에 막 섰다. 들어가기 화면에서 저절로 옮겨 온 것이라 잠깐 듣지 않는다: 거기서 누르던 Enter가 「준비」를 누르지 않게. */
export const stood = (now: number): LobbyUi => ({ ...LOBBY_START, deafUntil: now + DEAF_MS });

/**
 * 대기실 화면이 섰다: 앞 화면(레이스 · 차고)에서 누르던 Esc가 방 나가기로 이어지지 않게.
 * raced = 판에서 돌아왔다. 결과표의 Enter로 나오거나 저절로 돌아온 것이라 Enter도 잠깐 듣지 않는다(차고에서 Esc로 온 것처럼 스스로 다녀온 화면에서는 바로 듣는다 — 차를 다 고르고 오는 길은 carChosen).
 */
export const arrived = (ui: LobbyUi, now: number, raced: boolean): LobbyUi => ({ ...ui, escUntil: now + DEAF_MS, deafUntil: raced ? now + DEAF_MS : ui.deafUntil });

/** 차를 다 고르고 돌아온다: 다음 할 일인 주 버튼으로. 고르던 Enter가 「준비」 · 「출발」까지 누르지 않게 잠깐 듣지 않는다. 고르는 사이에 끊겼어도 이어질 때 「차 바꾸기」로 되돌리지 않는다(cutFrom). */
export const carChosen = (ui: LobbyUi, now: number): LobbyUi => ({ ...focusOn(ui, 'go'), cutFrom: null, deafUntil: now + DEAF_MS });

/** 포커스한 것을 누른다(클릭이면 focusOn 다음에). */
export function pressEnter(l: LobbyRoom, ui: LobbyUi, now: number): Pressed {
  const key = ui.focus;
  if (now < ui.deafUntil) return only(ui);
  if (key === 'chat') return { ui, act: { t: 'chat' } };
  // 다른 것을 누르면 묻던 것과 복사 실패의 안내는 걷는다
  const next: LobbyUi = { ...ui, armed: null, copyFailed: false };
  const does = (act: LobbyAct): Pressed => ({ ui: next, act });
  switch (key) {
    case 'go': {
      const { act } = goOf(l, ui, now);
      if (act === null) return only(ui);
      return act === 'start' ? pressStart(l.room, ui, next, now) : does(GO_ACTS[act]);
    }
    case 'car':
      return does({ t: 'garage' });
    case 'setup':
      return does({ t: 'setup' });
    case 'invite':
      return does({ t: 'copy' });
    case 'addAi':
      return does(send({ t: 'ai', add: true }));
  }
  const n = Number(key.slice(key.indexOf(':') + 1));
  return key.startsWith('ai:') ? does(send({ t: 'ai', remove: n })) : twice(ui, next, seatKey(n), now, send({ t: 'kick', id: n }));
}

function pressStart(room: RoomView, ui: LobbyUi, next: LobbyUi, now: number): Pressed {
  const stuck = blocking(room);
  if (stuck.length > 0) return only({ ...next, called: { ids: stuck, until: now + CALLED_MS } });
  const waiting = waitingFor(room);
  // 방은 이어져 있는 사람만 센다: 끊긴 사람은 이름을 대지 않아도 빠진다
  const start = send({ t: 'start', without: waiting.filter((s) => !s.lost).map((s) => s.id) });
  return waiting.length === 0 ? { ui: next, act: start } : twice(ui, next, 'go', now, start);
}

/**
 * 빼고도 출발할 수 없게 하는 사람들(방의 startRefusal과 같은 잣대 — 화면만 막는 출발이 없게): 함께 달릴 사람이 없으면 기다리는 사람 모두,
 * 달릴 사람끼리 버전이 섞였으면 그 가운데 옛 버전인 사람.
 */
function blocking(room: RoomView): number[] {
  const going = room.seats.filter((s) => s.id === room.hostId || s.ready);
  if (going.length < 2) return waitingFor(room).map((s) => s.id);
  return new Set(going.map((s) => s.build)).size > 1 ? going.filter((s) => isOutdated(room, s.id)).map((s) => s.id) : [];
}

/** 두 번 누르기: 처음이면 묻고, 묻는 중에 한 번 더 누르면 한다. 연타는 한 번으로 친다: 마지막 누름부터 0.5초가 지나야 다음 것을 듣는다(묻는 3초는 그대로). */
function twice(ui: LobbyUi, next: LobbyUi, key: NonNullable<LobbyUi['armed']>['key'], now: number, act: LobbyAct): Pressed {
  if (armedKey(ui, now) !== key) return only({ ...next, armed: { key, at: now } });
  const armed = ui.armed!;
  return now < (armed.last ?? armed.at) + DEAF_MS ? only({ ...ui, armed: { ...armed, last: now } }) : { ui: next, act };
}

/** Esc: 채팅 칸이면 칸 밖으로, 아니면 방 나가기(두 번). 연타는 한 번으로 친다: 마지막 누름부터 0.5초가 지나야 다음 것을 듣는다(묻는 3초는 그대로). */
export function pressEsc(ui: LobbyUi, now: number): Pressed {
  if (ui.focus === 'chat') return only(focusOn(ui, 'go'));
  const next = { ...ui, escUntil: now + DEAF_MS };
  return now < ui.escUntil ? only(next) : twice(ui, { ...next, armed: null }, 'leave', now, { t: 'leave' });
}

/** 복사한 결과. */
export function copied(ui: LobbyUi, ok: boolean, now: number): LobbyUi {
  return ok ? { ...ui, invited: true, copyFailed: false, copiedUntil: now + COPIED_MS } : { ...ui, copyFailed: true, copiedUntil: 0 };
}

/** 방이 출발을 `budget`으로 거절했다. */
export const limited = (ui: LobbyUi, now: number): LobbyUi => ({ ...ui, limitedAt: now });

/** 채팅의 지난 말을 올려 보거나 바닥으로 왔다(바뀐 것이 없으면 같은 객체). */
export function chatScrolled(ui: LobbyUi, lines: readonly ChatLine[], atBottom: boolean): LobbyUi {
  const readTo = atBottom ? null : (ui.readTo ?? lines.at(-1) ?? null);
  return readTo === ui.readTo ? ui : { ...ui, readTo };
}

/** 방(또는 연결)이 바뀌었다: 풀릴 확인을 풀고, 사라진 것에서 포커스를 옮기고(끊긴 것이면 이어질 때 되돌린다), 까닭과 바뀐 낱말을 적는다. */
export function seeRoom(ui: LobbyUi, before: LobbyRoom, after: LobbyRoom, now: number): LobbyUi {
  const targets = targetsOf(after);
  const online = after.link.at === 'on';
  const wanted = (online ? ui.cutFrom : null) ?? ui.focus;
  const focus = targets.includes(wanted) ? wanted : nextTo(wanted, targetsOf(before), targets);
  const was = goOf(before, ui, now).act, is = goOf(after, ui, now).act;
  // 불러오던 손님의 「준비」가 열린 것만은 바로 듣는다: 기다리던 그 버튼이다
  const opened = was === null && is === 'ready' && before.link.at === 'on';
  const turned = was !== is && !opened;
  const { armed } = ui;
  const keep =
    armed === null || armed.key === 'leave' ||
    (targets.includes(armed.key) && !(armed.key === 'go' && was !== is) && aboutOf(before, armed.key) === aboutOf(after, armed.key));
  const joined = after.room.seats.length > before.room.seats.length;
  return {
    ...ui,
    focus,
    cutFrom: online ? null : (ui.cutFrom ?? (focus === ui.focus ? null : ui.focus)),
    armed: keep ? armed : null,
    deafUntil: focus !== ui.focus || (focus === 'go' && turned) ? now + DEAF_MS : ui.deafUntil,
    changed: changedOf(ui, before.room.config, after.room.config, now),
    reset: resetOf(ui, before, after),
    copyFailed: ui.copyFailed && !joined,
    limitedAt: isHost(after) && after.room.raceNo === before.room.raceNo ? ui.limitedAt : null,
  };
}

/** 사라진 것 대신 포커스할 것: 목록의 줄이면 바로 윗줄(없으면 아랫줄), 그 밖에는 주 버튼. */
function nextTo(gone: LobbyFocus, before: readonly LobbyFocus[], after: readonly LobbyFocus[]): LobbyFocus {
  const isRow = (key: LobbyFocus): boolean => key.includes(':');
  if (!isRow(gone)) return 'go';
  const at = before.indexOf(gone);
  const near = [...before.slice(0, at).reverse(), ...before.slice(at + 1)];
  return near.find((key) => isRow(key) && after.includes(key)) ?? 'go';
}

function changedOf(ui: LobbyUi, before: RoomConfig, after: RoomConfig, now: number): LobbyUi['changed'] {
  const keys = (Object.keys(after) as (keyof RoomConfig)[]).filter((k) => !sameConfig(before, { ...before, [k]: after[k] }));
  if (keys.length === 0) return ui.changed;
  const still = ui.changed && now < ui.changed.until ? ui.changed.keys : [];
  return { keys: [...new Set([...still, ...keys])], until: now + CHANGED_MS };
}

/** 준비해 둔 손님의 준비를 방장의 설정 바꾸기가 풀었나. 다시 준비하거나 방장이 되거나 판이 시작되면 지난 일이다. */
function resetOf(ui: LobbyUi, before: LobbyRoom, after: LobbyRoom): boolean {
  const mine = seatOf(after);
  if (!mine || mine.ready || isHost(after) || after.room.phase === 'race') return false;
  return ui.reset || (seatOf(before)?.ready === true && !sameConfig(before.room.config, after.room.config));
}

/** 방의 일을 끊고 딴것(그래픽 품질)을 물어도 되나: 아무도 나를 기다리지 않고, 하던 일(채팅 · 두 번 누르기 · 선택해 둔 링크를 손으로 복사하기)이 없을 때. */
export function canAskNow(l: LobbyRoom, ui: LobbyUi, now: number): boolean {
  if (l.link.at !== 'on' || l.room.phase !== 'lobby' || ui.focus === 'chat' || ui.copyFailed || armedKey(ui, now) !== null) return false;
  return isHost(l) ? !l.room.seats.some((s) => s.id !== l.me && s.ready) : seatOf(l)?.ready === false;
}

const HOUR = 3_600_000;
/** 방이 그대로여도 화면이 저절로 바뀌는 다음 때(없으면 null). */
export function nextChange(ui: LobbyUi, now: number): number | null {
  const times = [ui.armed && ui.armed.at + CONFIRM_MS, ui.changed?.until, ui.called?.until, ui.copiedUntil];
  // 「내일」 → 「오늘」 → 풀림(한국 시각 자정과 오전 9시 = UTC 15시와 24시)
  if (isLimited(ui, now)) times.push(...[15, 24].map((h) => now - (now % (24 * HOUR)) + h * HOUR));
  const ahead = times.filter((t): t is number => typeof t === 'number' && t > now);
  return ahead.length > 0 ? Math.min(...ahead) : null;
}
