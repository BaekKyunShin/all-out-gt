import { isIn, isNum, isRecord, parseJson } from '../json';
import { ROOM_MAX } from './protocol';
import type { Away, ClientMsg, RoomConfig } from './protocol';
import type { CarPick } from './state';

/**
 * 방이 받는 글자 메시지 검사(방 서버 · 개발용 서버가 규칙에 넘기기 전에 본다).
 * 방은 게임을 모른다: 트랙 · 차 · 날씨 id가 실제로 있는지는 보지 않고 글자와 길이만 본다(게임을 배포해도 방 서버를 건드리지 않게 — 설계 4-1).
 */

/** 메시지 하나의 상한(UTF-8 바이트, 설계 4-5). */
export const MSG_MAX_BYTES = 1024;
/** 방 설정의 랩 수 상한. */
export const LAPS_MAX = 5;
/** 방 설정이 적는 등급 수의 상한. 게임의 등급은 셋이다. */
const CLASSES_MAX = 8;
/** 채팅 한 줄의 상한(글자 = 코드 포인트). */
export const CHAT_MAX = 60;

/** id에 쓰는 글자. 방은 id를 그대로 모두에게 보낸다 → 태그나 차례를 뒤집는 글자가 남의 화면까지 가지 않게. */
const ID = /^[A-Za-z0-9._-]+$/;
/** 트랙 · 시간대 · 날씨 · 등급 id(와 게임 버전 · 창 번호)의 상한(글자). */
const ID_MAX = 24;
/** 차 id는 더 길다(지금 가장 긴 것이 mercedes-amg-gt-black-series, 28자). */
const CAR_ID_MAX = 32;
/** 한 판에 달린 거리(출발선 기준 m)의 범위. 출발선 뒤에서는 음수이고, 가장 긴 판이 5랩 약 17km다. */
const DISTANCE_MIN = -1000;
const DISTANCE_MAX = 100_000;
/** 기록의 상한(ms, 한 시간). 판 상한 20분보다 넉넉하다 — 늦은 기록을 가리는 것은 방 규칙이 한다. */
const MS_MAX = 3_600_000;

const AWAYS: readonly Away[] = ['garage', 'loading', null];

/** UTF-8로 MSG_MAX_BYTES 안인가. 넘는 순간 그만 센다(긴 글을 끝까지 훑지 않게). */
export function fits(text: string): boolean {
  let bytes = 0;
  for (const c of text) {
    const code = c.codePointAt(0)!;
    bytes += code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
    if (bytes > MSG_MAX_BYTES) return false;
  }
  return true;
}

const isText = (v: unknown, max: number): v is string => typeof v === 'string' && v.length > 0 && v.length <= max;
/** 게임 버전 · 창 번호: 같은지만 견주는 값이라 글자는 가리지 않는다. */
export const isShort = (v: unknown): v is string => isText(v, ID_MAX);
const isId = (v: unknown): v is string => isShort(v) && ID.test(v);
const isCarId = (v: unknown): v is string => isText(v, CAR_ID_MAX) && ID.test(v);
/** 고를 수 있는 등급: 서로 다른 것 하나부터(비었으면 아무도 준비할 수 없다). null = 제한 없음. */
const isClasses = (v: unknown): v is string[] | null =>
  v === null || (Array.isArray(v) && v.length > 0 && v.length <= CLASSES_MAX && v.every(isId) && new Set(v).size === v.length);
/** min 이상 max 이하의 유한한 수. */
const isWithin = (v: unknown, min: number, max: number): v is number => isNum(v) && v >= min && v <= max;
const isIntWithin = (v: unknown, min: number, max: number): v is number => isWithin(v, min, max) && Number.isInteger(v);
const isPaint = (v: unknown): v is number | null => v === null || isIntWithin(v, 0, 0xffffff);
/** 선수 번호(서버 players.id — 1부터 오르는 정수). */
const isPlayerId = (v: unknown): v is number => isIntWithin(v, 1, Number.MAX_SAFE_INTEGER);
const isLaps = (v: unknown): v is number => isIntWithin(v, 1, LAPS_MAX);
const isDistance = (v: unknown): v is number => isWithin(v, DISTANCE_MIN, DISTANCE_MAX);
const isMs = (v: unknown): v is number => isWithin(v, 0, MS_MAX) && v > 0;
/** 서로 다른 선수 번호 목록(방 인원까지). */
const isPlayerList = (v: unknown): v is number[] => Array.isArray(v) && v.length <= ROOM_MAX && v.every(isPlayerId) && new Set(v).size === v.length;

/**
 * 보이지 않는 글자: 제어(줄바꿈 포함) · 서식(방향 뒤집기 · 폭 없는 글자 · 꼬리표) · 짝 없는 대리 문자 · 줄과 문단 나눔 · 한글 채움과 빈 점자 같은 빈 글자.
 * 글의 차례를 뒤집어 보이거나, 욕설 사이에 끼워 가리기를 피하거나, 빈 줄을 보낼 수 있다.
 * 앞쪽 묶음은 그 글자들이 제 몫을 하는 이모지(가족 · 직업의 이음 U+200D, 빨간 하트 · 숫자 단추의 꼴 표시 U+FE0F)라 통째로 남긴다.
 */
const EMOJI_OR_HIDDEN =
  /((?:\p{Extended_Pictographic}[\u{1F3FB}-\u{1F3FF}]?\uFE0F?)(?:\u200D\p{Extended_Pictographic}[\u{1F3FB}-\u{1F3FF}]?\uFE0F?)*|[0-9#*]\uFE0F\u20E3)|[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}\u2800\uFFFC]/gu;

/** 한 글자에 넷 이상 쌓은 결합 문자. 60자를 다 쌓으면 위의 채팅 줄들을 덮는다. 말에 쓰는 것은 셋이면 넉넉하다(태국어 둘 · 숫자 단추 둘). */
const PILED_MARKS = /(\p{M}{3})\p{M}+/gu;

/**
 * 채팅 글을 보일 꼴로 다듬는다(남는 것이 없으면 빈 글). 60자를 넘으면 거절하지 않고 자른다 — 채팅은 막지 않는다(설계 2-2).
 * 거절하면 친 말이 까닭 없이 사라진다(방에는 채팅 거절을 알리는 답이 없다).
 */
function cleanChat(raw: string): string {
  const text = raw
    .replace(EMOJI_OR_HIDDEN, (_, emoji: string | undefined) => emoji ?? '')
    .normalize('NFC')
    .replace(PILED_MARKS, '$1')
    .trim();
  // 이모지 가운데에서 잘리면 매달린 이음은 뗀다(국기 · 숫자 단추는 반쪽이 남지만 화면이 깨지지는 않는다)
  return [...text].slice(0, CHAT_MAX).join('').replace(/\u200D$/, '').trimEnd();
}

/** 아는 칸만 담은 차. 칸이 하나라도 틀리면 undefined(차 바꾸기와 소켓을 열 때의 첫인사가 같이 쓴다). */
export function parseCar(v: unknown): CarPick | undefined {
  if (!isRecord(v)) return undefined;
  const { carId, paint, carClass } = v;
  return isCarId(carId) && isPaint(paint) && isId(carClass) ? { carId, paint, carClass } : undefined;
}

export function parseConfig(v: unknown): RoomConfig | undefined {
  if (!isRecord(v)) return undefined;
  const { trackId, laps, timeOfDay, weather, classes, bump } = v;
  if (!isId(trackId) || !isLaps(laps) || !isId(timeOfDay) || !isId(weather) || !isClasses(classes) || typeof bump !== 'boolean') return undefined;
  return { trackId, laps, timeOfDay, weather, classes, bump };
}

/**
 * 브라우저가 보낸 글자 메시지 → 아는 칸만 담은 새 객체. 모르는 종류 · 틀린 꼴 · 범위 밖이면 undefined(던지지 않는다).
 * 보낸 사람이 그 일을 해도 되는지(방장인가 · 지금 단계인가)는 방 규칙이 본다.
 */
export function parseClient(text: string): ClientMsg | undefined {
  if (!fits(text)) return undefined;
  const m = parseJson(text);
  if (!isRecord(m)) return undefined;
  switch (m.t) {
    case 'car': {
      const car = parseCar(m);
      return car && { t: 'car', ...car };
    }
    case 'ready':
      return typeof m.on === 'boolean' ? { t: 'ready', on: m.on } : undefined;
    case 'away': {
      const { what, pct } = m;
      if (!isIn(AWAYS, what)) return undefined;
      // 퍼센트는 불러오는 중에만 뜻이 있다
      if (what !== 'loading' || pct === undefined) return { t: 'away', what };
      return isWithin(pct, 0, 100) ? { t: 'away', what, pct: Math.round(pct) } : undefined;
    }
    case 'visible':
      return typeof m.on === 'boolean' ? { t: 'visible', on: m.on } : undefined;
    case 'chat': {
      const said = typeof m.text === 'string' ? cleanChat(m.text) : '';
      return said !== '' ? { t: 'chat', text: said } : undefined;
    }
    case 'config': {
      const config = parseConfig(m.config);
      return config && { t: 'config', config };
    }
    case 'ai': {
      const { add, remove } = m;
      if (add === true && remove === undefined) return { t: 'ai', add };
      return add === undefined && isIntWithin(remove, 0, ROOM_MAX - 1) ? { t: 'ai', remove } : undefined;
    }
    case 'kick':
      return isPlayerId(m.id) ? { t: 'kick', id: m.id } : undefined;
    case 'start':
      return isPlayerList(m.without) ? { t: 'start', without: [...m.without] } : undefined;
    case 'lap': {
      const { laps, distance } = m;
      return isLaps(laps) && isDistance(distance) ? { t: 'lap', laps, distance } : undefined;
    }
    case 'finish': {
      const { ms, bestLapMs } = m;
      // 최고 랩은 기록보다 길 수 없다(1랩 판은 같다 — 랩을 더한 오차로 1ms까지는 봐준다)
      return isMs(ms) && isMs(bestLapMs) && bestLapMs <= ms + 1 ? { t: 'finish', ms, bestLapMs } : undefined;
    }
    case 'stop':
      return isDistance(m.distance) ? { t: 'stop', distance: m.distance } : undefined;
    case 'time':
      return isWithin(m.c, 0, Number.MAX_SAFE_INTEGER) ? { t: 'time', c: m.c } : undefined;
    case 'leave':
      return { t: 'leave' };
    default:
      return undefined;
  }
}
