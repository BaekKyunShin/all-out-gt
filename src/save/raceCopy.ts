import { TIMES_OF_DAY, WEATHERS } from '../data/conditions';
import { isIn, isIso, isNum, isRecord } from '../online/json';
import { checkRaceResult } from '../online/raceResult';
import type { RaceResult, RaceTrackRow } from '../online/types';

/**
 * 계정 하나의 레이스 사본 꼴(RaceStore가 localStorage에 쓰는 것): 읽기(parseCopy — 깨진 판만 버린다) · 쓰기(serialize) · 두 탭의 사본 합치기(mergeCopies).
 * 모두 순수 함수다(넘긴 값을 바꾸지 않는다). 합치기는 대칭·멱등이고, 상한(MAX_LOCAL·MAX_SETTLED) 안에서는 결합도 된다(raceCopy.test.ts).
 */

/** 서버 「내 기록」의 레이스 트랙 줄(가장 늦게 시작한 요청의 답)과 그 요청 표의 시각(ISO). */
export interface ServerCopy {
  rows: RaceTrackRow[];
  at: string;
}

/**
 * 정리된 판: 서버 답에 이미 든 판(applyServer)이나 서버가 끝내 받지 않은 판(discard). 그 사이 쓰지 않은 다른 탭의 사본에서
 * 이 판이 다시 들어오지 않게 번호를 남긴다. date = 그 판의 결승 시각(최근 것만 남길 때 쓴다).
 */
export interface Settled {
  id: string;
  date: string;
}

/** 이 PC에서 낸 판(결승 시각 ISO · 서버에 보냈는지). */
export interface LocalRace {
  result: RaceResult;
  date: string;
  sent: boolean;
}

export interface RaceCopy {
  server: ServerCopy | null;
  settled: Settled[];
  local: LocalRace[];
}

/**
 * 저장 꼴 버전. 이보다 큰 것(다음 판의 탭이 쓴 것)은 읽지도 덮어쓰지도 않는다.
 * 저장 꼴·읽기 검사를 바꾸면 VERSION을 올린다 — RaceStore.listen은 원문을 견주므로 같은 버전에 꼴이 다른 두 빌드는 서로 끝없이 고쳐 쓴다.
 * 서킷이나 차를 더하는 것도 읽기 검사가 바뀌는 것이다(checkRaceResult가 모르는 이름의 판을 버린다 — raceCopy.test.ts가 지킨다).
 */
const VERSION = 3;
/**
 * 이보다 작은 것은 빈 사본으로 읽는다: 2는 드리프트를 바꾼 업데이트에서 기록을 새로 시작하려고 올렸다(사용자 결정 2026-12-24) — 못 보낸 옛 판도
 * 읽지 않아야 비운 서버에 옛 기록이 다시 올라가지 않는다. 3은 레드 캐니언 서킷을 더하며 올렸고 꼴은 2와 같아, 2도 그대로 읽는다.
 */
const OLDEST = 2;
/** 이 PC의 판 상한(보내지 못한 판이 쌓여도 — 계획 「레이스 한도」). */
const MAX_LOCAL = 50;
/** 정리된 판 번호 상한(최근 것부터). 이 PC의 판 상한보다 넉넉하면 된다. */
const MAX_SETTLED = 200;

export const emptyCopy = (): RaceCopy => ({ server: null, settled: [], local: [] });

const isCount = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 0;

/** 트랙 줄 하나(아는 칸만 새 객체로 — 탭마다 같은 꼴로 써야 원문을 견줄 수 있다). 꼴이 틀리면 undefined. */
function readRow(v: unknown): RaceTrackRow | undefined {
  if (!isRecord(v) || typeof v.trackId !== 'string' || !isCount(v.races) || !isCount(v.wins)) return undefined;
  const { trackId, races, wins, distanceKm, best: b } = v;
  if (!isNum(distanceKm) || distanceKm < 0) return undefined;
  if (b === undefined) return { trackId, races, wins, distanceKm };
  if (!isRecord(b) || !isNum(b.lapMs) || b.lapMs <= 0) return undefined;
  const { lapMs, carId, timeOfDay, weather, date } = b;
  if (typeof carId !== 'string' || !isIn(TIMES_OF_DAY, timeOfDay) || !isIn(WEATHERS, weather) || typeof date !== 'string') return undefined;
  return { trackId, best: { lapMs, carId, timeOfDay, weather, date }, races, wins, distanceKm };
}

/** 서버 답의 줄 전부. 하나라도 틀리면 undefined(반쪽 답은 통산을 틀리게 보인다). */
export function readRows(v: unknown): RaceTrackRow[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const rows = v.map(readRow);
  return rows.every((r) => r !== undefined) ? rows : undefined;
}

function readServer(v: unknown): ServerCopy | null {
  if (!isRecord(v) || !isIso(v.at)) return null;
  const rows = readRows(v.rows);
  return rows ? { rows, at: v.at } : null;
}

function readSettled(v: unknown): Settled | undefined {
  return isRecord(v) && typeof v.id === 'string' && isIso(v.date) ? { id: v.id, date: v.date } : undefined;
}

function readLocal(v: unknown): LocalRace | undefined {
  if (!isRecord(v) || !isIso(v.date) || typeof v.sent !== 'boolean') return undefined;
  const result = checkRaceResult(v.result);
  return result && { result, date: v.date, sent: v.sent };
}

/** 배열의 읽히는 것만(배열이 아니면 빈 배열). */
const readList = <T>(v: unknown, read: (x: unknown) => T | undefined): T[] => (Array.isArray(v) ? v.map(read).filter((x) => x !== undefined) : []);

/** 원문을 읽는다. 없거나 깨졌으면 빈 사본(깨진 판만 버린다), 다음 판의 꼴이면 'future'. */
export function parseCopy(raw: string | null): RaceCopy | 'future' {
  let p: unknown;
  try {
    p = raw === null ? null : JSON.parse(raw);
  } catch {
    return emptyCopy();
  }
  if (!isRecord(p) || typeof p.version !== 'number') return emptyCopy();
  if (p.version > VERSION) return 'future';
  if (p.version < OLDEST) return emptyCopy();
  return { server: readServer(p.server), settled: readList(p.settled, readSettled), local: readList(p.local, readLocal) };
}

export const serialize = (c: RaceCopy): string => JSON.stringify({ version: VERSION, server: c.server, settled: c.settled, local: c.local });

/** 옛것부터 줄 세운다: 시각, 같으면 번호(ISO 시각은 길이가 같아 글자 순 = 시각 순). 어느 탭에서 합쳐도 같은 차례. */
function sortByTime<T>(list: T[], date: (x: T) => string, id: (x: T) => string): T[] {
  const key = (x: T): string => `${date(x)} ${id(x)}`;
  return list.sort((a, b) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0));
}

export const settledOf = (e: LocalRace): Settled => ({ id: e.result.id, date: e.date });

/** 정리된 판 번호의 합집합에서 최근 MAX_SETTLED개. 같은 번호는 이른 시각 하나로. */
export function mergeSettled(a: readonly Settled[], b: readonly Settled[]): Settled[] {
  const byId = new Map<string, Settled>();
  for (const s of [...a, ...b]) {
    const prev = byId.get(s.id);
    if (!prev || s.date < prev.date) byId.set(s.id, s);
  }
  return sortByTime([...byId.values()], (s) => s.date, (s) => s.id).slice(-MAX_SETTLED);
}

/** 50개를 넘으면 보낸 판부터 옛것 순으로, 그래도 넘으면 남은 옛 판부터 버린다(list는 옛것부터). */
function capLocal(list: LocalRace[]): LocalRace[] {
  const over = list.length - MAX_LOCAL;
  if (over <= 0) return list;
  const drop = new Set([...list.filter((e) => e.sent), ...list.filter((e) => !e.sent)].slice(0, over));
  return list.filter((e) => !drop.has(e));
}

/** 같은 번호의 두 판: 보냄은 둘 중 참. 내용이 다르면(생기지 않는다) 값이 작은 쪽 — 합치는 차례와 상관없이 같게. */
function mergeRace(x: LocalRace, y: LocalRace): LocalRace {
  const content = (e: LocalRace): string => JSON.stringify([e.result, e.date]);
  const keep = content(x) <= content(y) ? x : y;
  return { result: keep.result, date: keep.date, sent: x.sent || y.sent };
}

/** 이 PC의 판을 번호로 합쳐 정리된 판을 빼고, 옛것부터 줄 세워 상한을 지킨다. */
export function mergeLocal(a: readonly LocalRace[], b: readonly LocalRace[], settled: readonly Settled[]): LocalRace[] {
  const gone = new Set(settled.map((s) => s.id));
  const byId = new Map<string, LocalRace>();
  for (const e of [...a, ...b]) {
    const id = e.result.id;
    if (gone.has(id)) continue;
    const prev = byId.get(id);
    byId.set(id, prev ? mergeRace(prev, e) : e);
  }
  return capLocal(sortByTime([...byId.values()], (e) => e.date, (e) => e.result.id));
}

/** 늦게 시작한 요청의 서버 답. 같은 시각이면 값이 작은 쪽(차례와 상관없이 같게). */
export function laterServer(a: ServerCopy | null, b: ServerCopy | null): ServerCopy | null {
  if (!a || !b) return a ?? b;
  if (a.at !== b.at) return a.at > b.at ? a : b;
  return JSON.stringify(a.rows) <= JSON.stringify(b.rows) ? a : b;
}

/** 두 탭의 사본을 합친다(순수 · (a, b)와 (b, a)가 같은 값). */
export function mergeCopies(a: RaceCopy, b: RaceCopy): RaceCopy {
  const settled = mergeSettled(a.settled, b.settled);
  return { server: laterServer(a.server, b.server), settled, local: mergeLocal(a.local, b.local, settled) };
}
