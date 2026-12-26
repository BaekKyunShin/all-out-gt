import { fromBase64 } from '../core/base64';
import { SURFACES, SURFACE_WEATHER, slotKey, type Surface } from '../data/challenge';
import { TIMES_OF_DAY, WEATHERS, type TimeOfDay, type Weather } from '../data/conditions';
import { isIn, isIso, isNum, isRecord } from '../online/json';
import { decodeMarks, decodeMotion } from '../sim/race/ghostCodec';
import { GhostPlayback } from '../sim/race/ghostPlayback';
import { isAssistLevel, type AssistLevel } from '../sim/vehicle/assistLevels';
import { SIM_VERSION } from '../sim/version';
import type { DeferredWriter } from './deferredWriter';
import { listenOtherTabs, pullJob, setItemFreeing, type StorageEventSource, type StorageLike } from './store';

/** 기본 색(모델 원래 색)으로 달린 기록의 paint 값. 기록 칸은 숫자만 받고, 진짜 색(0x000000~0xffffff)과 겹치지 않는다. 서버 줄로 지은 기록도 이 값(서버에 색이 없다). */
export const STOCK_PAINT = -1;

/**
 * 칸 하나의 최고 기록: 반투명한 차 재생(움직임)·검증(조작)·시간 차(표지)를 함께 담는다. 바이트는 base64.
 * 시작 자리·출발선·그립·보조 묶음은 적지 않는다 — 다시 달릴 때 칸(trackId·carId·surface·assists)으로 soloStart(src/sim/race/soloStart.ts)가 낸다.
 * (그 규칙이 바뀌면 SIM_VERSION이 오른다. 1-a 개발 중 기록에 남은 startS·lateral은 읽을 때 무시한다.)
 */
export interface GhostEntry {
  format: 1;
  /** 기록할 때의 물리 버전(`SIM_VERSION`). */
  sim: number;
  trackId: string;
  surface: Surface;
  carId: string;
  paint: number;
  timeOfDay: TimeOfDay;
  weather: Weather;
  assists: AssistLevel;
  lapMs: number;
  date: string;
  motion: string;
  inputs: string;
  marks: string;
}

/** GhostEntry의 칸 전부(읽을 때 모르는 칸은 버리고, 두 기록이 같은지 볼 때 쓴다). */
const ENTRY_FIELDS: readonly (keyof GhostEntry)[] = [
  'format',
  'sim',
  'trackId',
  'surface',
  'carId',
  'paint',
  'timeOfDay',
  'weather',
  'assists',
  'lapMs',
  'date',
  'motion',
  'inputs',
  'marks',
];

/** 온라인 기록판에 올린 상태: 올릴 차례 · 올림(서버가 받았다) · 거절(검증 실패 — 같은 조작은 몇 번 다시 달려도 같으니 다시 올리지 않는다). */
export type UploadState = 'pending' | 'done' | 'rejected';

const UPLOAD_STATES: readonly UploadState[] = ['pending', 'done', 'rejected'];
/** 같은 시각 두 항목을 합칠 때 앞서는 상태(올림 > 거절 > 올릴 차례). 올림 표시도 이 순서로만 나아간다. */
const UPLOAD_RANK: Readonly<Record<UploadState, number>> = { pending: 0, rejected: 1, done: 2 };

/**
 * 칸 안의 차별 최고(R-5): 그 차로 낸 판 중 물리 버전이 가장 높은 것들의 최고 = 온라인 기록판에 올릴 판(서버는 선수·코스·차마다 최고 한 줄).
 * 결과 판의 「이 차로는 가장 빠른 기록」은 이 항목 시각이 아니라 화면 시각(carShownMs — 옛 물리 시각 olderMs까지 넣어 가장 빠른 것)과 견준다.
 * 조작 기록(inputs)이 빈 문자열이면 올릴 수 없다 — 자동 주행 판 · 서버 줄(서버가 가진 그 차 최고 — 올림, 조작 기록은 받지 않는다).
 * 크기: 이 PC에서 낸 칸 최고 기록의 차 항목은 대개 그 기록과 같은 조작 문자열을 한 벌 더 담는다(두 번 저장 — 단순함을 위해 허용).
 * 가득 차면(차 항목 144개 + 최고 기록 12개) 3.4M자쯤이다(저장소는 출처당 약 5M자 — 둘이 다 차면 한 사본을 비운다, app/accountRecords.browser.test) — 그래서 백업은 깨진 부분만 담고, 저장이 한도에 걸리면 백업부터 지운다.
 */
export interface CarBest {
  lapMs: number;
  /** 기록할 때의 물리 버전(`SIM_VERSION`). 항목끼리는 이것이 높은 쪽이 이긴다(addRun·mergeCar — 시각은 그다음). */
  sim: number;
  /** 주행 보조 단계. */
  assists: AssistLevel;
  /** base64(encodeInputs(조작 기록)). ''면 올릴 수 없다(자동 주행 판 · 서버 줄). */
  inputs: string;
  /**
   * 올림 상태. 계정 사본마다 따로다 — 사본은 그 계정으로 낸 판과 그 계정의 서버 기록만 담으니 다른 계정의 판이 섞여 올라가지 않는다.
   * 서버 「내 기록」의 줄은 조작 기록 없는 올림 항목이다(서버가 가진 그 차 최고 랩 — applyServer): 이 PC의 판은 그보다 엄격히 빠를 때만 올릴 차례로 남는다
   * (같은 랩이면 서버가 먼저 올린 것을 지킨다 — 같은 판이든 아니든 올릴 것이 없다).
   */
  upload: UploadState;
  /**
   * 이 항목보다 낮은 물리 버전으로 낸 이 차의 가장 빠른 시각 — 항목(lapMs)보다 빠를 때만 둔다. 조작 기록이 없어 올리지 않는다.
   * 항목(올릴 판)은 물리 버전이 가장 높은 판들 중 최고다: 물리를 고치면 그 차의 최고를 새 물리 판부터 다시 센다(설계 1절 「새 순위표로 시작」 —
   * 옛 물리 기록이 새 물리 판의 올리기를 막지 않게). 화면(결과 판 「이 차로는 가장 빠른 기록」)은 1-a처럼 물리와 상관없이 견주므로 옛 시각을 여기 남긴다.
   * 한계: 낮은 물리로 되돌리는 배포(롤백)를 하면 이 기기에 남은 높은 물리 항목이 이기므로, 되돌린 물리의 판은 그 차로 올라가지 않는다(규칙은 그대로 둔다).
   */
  olderMs?: number;
}

const CAR_FIELDS: readonly (keyof CarBest)[] = ['lapMs', 'sim', 'assists', 'inputs', 'upload', 'olderMs'];

export interface ChallengeSlot {
  best?: GhostEntry;
  /** 차 id → 그 차의 최고. 최고 기록(best)을 낸 차의 화면 시각(carShownMs)은 그 기록보다 느릴 수 없다(항목 시각은 best가 옛 물리면 느릴 수 있다). */
  cars: Record<string, CarBest>;
}

/** 올릴 차례인 차별 최고 하나(칸·차와 함께 — 제출 모양 `Submission`으로 바로 바꿀 수 있고, markUpload에 그대로 넘긴다). */
export interface PendingUpload extends CarBest {
  trackId: string;
  surface: Surface;
  carId: string;
}

/** 판을 짚는 칸(칸·차와 그 판의 시각·조작 기록): 올린 결과를 적을 판(markUpload — pending의 항목을 그대로). GhostEntry도 그대로 넘긴다. */
export type UploadRef = Pick<GhostEntry, 'trackId' | 'surface' | 'carId' | 'lapMs' | 'inputs'>;
/** 되살린 판(restoreBest): 다시 달린 조건(보조 단계)까지 짚는다. GhostEntry도 그대로 넘긴다. */
export type RebuiltRef = UploadRef & Pick<GhostEntry, 'assists'>;

/**
 * 한 판을 낸 결과(결과 판이 쓴다 — 1-a 그대로 물리 버전과 상관없이 견준다). carBest·prevCarBestMs는 그 차의 화면 시각(carShownMs) 기준이다.
 * 온라인 기록판에 올릴 판인지는 이것으로 정하지 않는다 — 저장소의 올릴 차례(pending, 지금 물리 안의 그 차 최고)로 정한다.
 */
export interface SubmitResult {
  newBest: boolean;
  carBest: boolean;
  prevBestMs: number | undefined;
  prevCarBestMs: number | undefined;
}

/**
 * 저장 형식 버전. 2: 차별 최고가 시각뿐(`carBest`)에서 조작 기록·올림 상태를 담은 항목(`cars`)으로. 3: 꼴은 2 그대로이고 기록만 비운다.
 * 이보다 작은 버전은 옮기지 않고 빈 저장으로 읽는다 — 기록을 모두 새로 시작하기로 한 업데이트에서만 올린다: 물리 1 → 2(사용자 결정 2026-12-13),
 * 드리프트를 「누르는 동안만」으로 바꾼 물리 2 → 3(사용자 결정 2026-12-24 — 서버 기록도 함께 비운다). 백업·알림은 없고 다음 쓰기에 덮인다.
 * 그 밖에 물리를 고칠 때는 지우지 않는다(「업데이트 전 기록」 — CarBest.olderMs).
 * 이보다 큰 버전(다음 판의 탭이 쓴 것)은 읽을 수 있는 만큼 지금 규칙으로 읽고 쓰지 않는다 — 그 탭의 데이터를 지우지 않게.
 */
const VERSION = 3;

/** 기록 하나의 꼴. 날짜는 toISOString 꼴이어야 한다 — 같은 시각의 두 기록을 날짜 글자로 견준다(betterEntry). */
function isEntry(v: unknown): v is GhostEntry {
  if (!isRecord(v)) return false;
  return (
    v.format === 1 &&
    isNum(v.sim) &&
    typeof v.trackId === 'string' &&
    isIn(SURFACES, v.surface) &&
    typeof v.carId === 'string' &&
    isNum(v.paint) &&
    isIn(TIMES_OF_DAY, v.timeOfDay) &&
    isIn(WEATHERS, v.weather) &&
    isAssistLevel(v.assists) &&
    isNum(v.lapMs) &&
    v.lapMs > 0 &&
    isIso(v.date) &&
    typeof v.motion === 'string' &&
    typeof v.inputs === 'string' &&
    typeof v.marks === 'string'
  );
}

/** 아는 칸만 옮긴 사본(옛 기록에 남은 startS·lateral 같은 것은 버린다). */
const pickEntry = (e: GhostEntry): GhostEntry => Object.fromEntries(ENTRY_FIELDS.map((f) => [f, e[f]])) as unknown as GhostEntry;

/** 기록의 움직임·표지를 풀어 재생을 만든다(반투명한 차·시간 차). 바이트가 깨졌으면 예외. */
export function playbackOf(e: Pick<GhostEntry, 'motion' | 'marks' | 'lapMs'>): GhostPlayback {
  return new GhostPlayback(decodeMotion(fromBase64(e.motion)), decodeMarks(fromBase64(e.marks)), e.lapMs);
}

/** 움직임·표지가 빈 기록(서버 줄로 지은 칸 최고 — fromServer). */
const isBare = (e: GhostEntry): boolean => e.motion === '' && e.marks === '';

/**
 * 아직 움직임을 만들지 않은 지금 물리의 기록(서버 줄로 지은 칸 최고): 조작 기록을 다시 달려 움직임·표지를 되살린다(restoreBest).
 * 서버 「내 기록」은 랩만 싣는다 — 조작 기록이 아직 없으면(needsInputs) 먼저 그 코스 최고를 받아 채운다(applyCourseBest, 그 PC에서 한 번).
 * 그 전에는 재생할 수 없다(playbackOf가 던진다) — 쓰는 쪽은 되살린 뒤에만 재생한다. 옛 물리 기록은 다시 달릴 수 없어 되살릴 기록이 아니다.
 */
export const needsRebuild = (e: GhostEntry): boolean => isBare(e) && e.sim === SIM_VERSION;

/** 되살리기 전에 조작 기록부터 받아야 하는 기록(needsRebuild이고 조작 기록이 빈 것 — 서버 줄 그대로). */
export const needsInputs = (e: GhostEntry): boolean => needsRebuild(e) && e.inputs === '';

/** 같은 시각의 두 칸 최고 중 앞설 쪽을 가르는 준비 단계: 움직임 있음(바로 재생) 2 > 조작 기록만(되살리면 된다) 1 > 둘 다 없음(받아야 한다) 0. */
const readiness = (e: GhostEntry): number => (!isBare(e) ? 2 : e.inputs !== '' ? 1 : 0);

/**
 * 기록이 풀리는지(반투명한 차로 재생할 수 있는지). 결과를 기억하지 않고 매번 푼다(판마다 약 0.2ms, 원문이 바뀔 때만 읽는다):
 * 판 열쇠로 기억하면 같은 열쇠에 내용만 다른 판을 탭마다 다르게 판정해 두 탭이 끝없이 서로 쓴다.
 */
function playable(e: GhostEntry): boolean {
  try {
    playbackOf(e);
    return true;
  } catch {
    return false;
  }
}

/**
 * 칸 최고로 둘 수 있는 기록: 풀리거나 되살릴 기록. 둘 수 없는 기록은 메모리에 들이지 않는다 — 들고 있으면 다른 탭이 버린 뒤에도 다음 쓰기에서 되살린다.
 */
const usable = (e: GhostEntry): boolean => needsRebuild(e) || playable(e);

function readCar(c: unknown): CarBest | undefined {
  if (!isRecord(c)) return undefined;
  if (!(isNum(c.lapMs) && c.lapMs > 0 && isNum(c.sim) && isAssistLevel(c.assists) && typeof c.inputs === 'string' && isIn(UPLOAD_STATES, c.upload))) return undefined;
  if (c.olderMs !== undefined && !(isNum(c.olderMs) && c.olderMs > 0)) return undefined;
  return withOlder({ lapMs: c.lapMs, sim: c.sim, assists: c.assists, inputs: c.inputs, upload: c.upload }, c.olderMs);
}

/** 그 판의 차별 최고 항목(올릴 차례). */
export function carBestOf(e: GhostEntry): CarBest {
  return { lapMs: e.lapMs, sim: e.sim, assists: e.assists, inputs: e.inputs, upload: 'pending' };
}

/** 화면이 견주는 그 차의 최고 시각: 물리 버전과 상관없이 가장 빠른 것(1-a 그대로). */
export const carShownMs = (c: CarBest): number => Math.min(c.lapMs, c.olderMs ?? Infinity);

/** 있는 값 중 가장 작은 것(없으면 undefined). */
function minOf(...xs: (number | undefined)[]): number | undefined {
  let m: number | undefined;
  for (const x of xs) if (x !== undefined && (m === undefined || x < m)) m = x;
  return m;
}

/** 항목에 옛 물리 시각을 붙인 사본 — 항목보다 빠를 때만 적는다(아니면 화면 시각이 항목 시각 그대로). */
function withOlder(c: CarBest, olderMs: number | undefined): CarBest {
  const car: CarBest = { lapMs: c.lapMs, sim: c.sim, assists: c.assists, inputs: c.inputs, upload: c.upload };
  return olderMs !== undefined && olderMs < c.lapMs ? { ...car, olderMs } : car;
}

/**
 * 그 차 항목에 한 판을 더한 결과(바뀌지 않으면 c 그 객체 그대로). 물리 버전이 높은 쪽이 항목이 된다:
 * 더 높은 물리의 판은 빠르든 느리든 새 항목(옛 시각은 olderMs로), 같은 물리는 빠를 때만, 더 낮은 물리의 판(옛 코드 탭)은 화면 시각보다 빠를 때 olderMs에만.
 */
function addRun(c: CarBest | undefined, e: GhostEntry): CarBest {
  if (!c) return carBestOf(e);
  if (e.sim > c.sim) return withOlder(carBestOf(e), carShownMs(c));
  if (e.sim === c.sim) return e.lapMs < c.lapMs ? withOlder(carBestOf(e), c.olderMs) : c;
  return e.lapMs < carShownMs(c) ? withOlder(c, e.lapMs) : c;
}

/** 칸 이름(`트랙:노면`)을 나눈다. 그 꼴이 아니면 undefined. */
function parseSlotKey(key: string): { trackId: string; surface: Surface } | undefined {
  const i = key.lastIndexOf(':');
  const surface = key.slice(i + 1);
  return i > 0 && isIn(SURFACES, surface) ? { trackId: key.slice(0, i), surface } : undefined;
}

/**
 * 최고 기록을 낸 차의 항목에 그 기록을 더한다(addRun — 화면 시각은 그 기록보다 느릴 수 없다). 그 기록이 옛 물리면 지금 물리의 항목을 밀어내지 않는다.
 * 같은 물리·같은 시각의 올릴 차례 항목인데 조작이 없으면(자동 주행 판) 그 기록의 조작으로 채운다 — 그 판의 조작 기록이 실제로 있으니 올릴 수 있다.
 * 올림 항목(서버 줄 — 조작 기록 없음)은 채우지 않는다: 서버에 이미 그 랩이 있어 올릴 것이 없다.
 */
function fitBestCar(slot: ChallengeSlot): ChallengeSlot {
  const b = slot.best;
  if (!b) return slot;
  const c = slot.cars[b.carId];
  const fill = c && c.upload === 'pending' && c.sim === b.sim && c.lapMs === b.lapMs && c.inputs === '' && b.inputs !== '';
  slot.cars[b.carId] = fill ? withOlder(carBestOf(b), c.olderMs) : addRun(c, b);
  return slot;
}

/** 깨진 부분(경로 → 그 원문 조각): `칸`(칸 전체) · `칸/best` · `칸/cars/차`. 백업 키에 이것만 남긴다. 통째로 못 읽은 원문은 경로 ''. */
type Broken = Record<string, unknown>;

/**
 * 저장된 칸 하나를 읽는다. 최고 기록의 모양이 틀렸거나 칸 이름(`key`)이 `트랙:노면` 꼴이 아니거나 기록의 트랙·노면과 다르면 undefined(그 칸을 버린다).
 * 최고 기록을 둘 수 없으면(usable) 그 기록만, 깨진 차 항목은 그 차만 버린다. 버린 것은 `broken`에 적는다 — 움직임 없는 기록은 적지 않는다:
 * 물리가 바뀌어 되살릴 수 없게 된 것이지 깨진 것이 아니다(차별 최고는 남는다).
 */
function readSlot(v: unknown, key: string, broken: Broken): ChallengeSlot | undefined {
  const s = v as Record<string, unknown> | null;
  if (!s || typeof s !== 'object' || !parseSlotKey(key) || (s.best !== undefined && !isEntry(s.best))) {
    broken[key] = v;
    return undefined;
  }
  let best = s.best === undefined ? undefined : pickEntry(s.best as GhostEntry);
  if (best && slotKey(best.trackId, best.surface) !== key) {
    broken[key] = v;
    return undefined;
  }
  if (best && !usable(best)) {
    if (!isBare(best)) broken[`${key}/best`] = s.best;
    best = undefined;
  }
  const table = s.cars;
  const cars: Record<string, CarBest> = {};
  if (table && typeof table === 'object') {
    for (const [id, c] of Object.entries(table as Record<string, unknown>)) {
      const car = readCar(c);
      if (car) cars[id] = car;
      else broken[`${key}/cars/${id}`] = c;
    }
  }
  return fitBestCar(best ? { best, cars } : { cars });
}

interface Parsed {
  slots: Record<string, ChallengeSlot>;
  broken: Broken;
  /** 다음 판의 탭이 쓴 저장(version > VERSION): 읽기만 하고 쓰지 않는다. */
  future: boolean;
}

/**
 * 원문 전체를 읽는다. JSON이 아니거나 칸 표가 없으면 undefined.
 * 옛 꼴(version < VERSION)은 빈 표로 읽는다(VERSION 주석 — 기록을 새로 시작한다. 깨진 것이 아니니 백업하지 않는다).
 * 다음 판의 저장(version > VERSION)은 칸 표를 보기 전에 가린다 — 구조가 바뀌어 칸 표가 없어도 깨진 것으로 보고 덮어쓰지 않게(빈 표로 읽는다).
 */
function parseSlots(raw: string): Parsed | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return undefined;
  }
  const p = parsed as { version?: unknown; slots?: unknown } | null;
  const version = p && typeof p === 'object' && isNum(p.version) ? p.version : undefined;
  if (version !== undefined && version < VERSION) return { slots: {}, broken: {}, future: false };
  const future = version !== undefined && version > VERSION;
  const table = p?.slots;
  if (!table || typeof table !== 'object') return future ? { slots: {}, broken: {}, future } : undefined;
  const slots: Record<string, ChallengeSlot> = {};
  const broken: Broken = {};
  for (const [k, v] of Object.entries(table as Record<string, unknown>)) {
    const slot = readSlot(v, k, broken);
    if (slot) slots[k] = slot;
  }
  return { slots, broken, future };
}

/** 값으로 견주는 열쇠(같은 시각·같은 날짜의 두 기록을 어느 순서로 합쳐도 같은 쪽을 고르게). */
const entryKey = (e: GhostEntry): string => JSON.stringify(ENTRY_FIELDS.map((f) => e[f]));
const carKey = (c: CarBest): string => JSON.stringify([c.sim, c.assists, c.inputs]);

/**
 * 칸 최고 기록 둘 중 앞서는 것: 빠른 쪽, 같으면 준비가 된 쪽(readiness — 움직임 > 조작 기록만 > 서버 줄 그대로: 받은 조작 기록·되살린 움직임을 다음 서버 답이
 * 덮지 않게), 그다음 먼저 세운 쪽(같은 시각은 기록을 바꾸지 않는 submit과 같다), 그래도 같으면 값으로.
 */
function betterEntry(a: GhostEntry, b: GhostEntry): GhostEntry {
  if (a.lapMs !== b.lapMs) return a.lapMs < b.lapMs ? a : b;
  const ready = readiness(a) - readiness(b);
  if (ready !== 0) return ready > 0 ? a : b;
  if (a.date !== b.date) return a.date < b.date ? a : b;
  return entryKey(a) <= entryKey(b) ? a : b;
}

/** 같은 물리 버전의 차 항목 둘 중 앞서는 것: 빠른 쪽, 같으면 상태(올림 > 거절 > 올릴 차례), 그다음 조작이 있는 쪽, 그래도 같으면 값으로. */
function betterCar(a: CarBest, b: CarBest): CarBest {
  if (a.lapMs !== b.lapMs) return a.lapMs < b.lapMs ? a : b;
  const rank = UPLOAD_RANK[a.upload] - UPLOAD_RANK[b.upload];
  if (rank !== 0) return rank > 0 ? a : b;
  if ((a.inputs === '') !== (b.inputs === '')) return a.inputs !== '' ? a : b;
  return carKey(a) <= carKey(b) ? a : b;
}

/** 같은 차의 두 항목을 합친다(addRun과 같은 규칙): 물리 버전이 높은 쪽이 항목, 같으면 betterCar. 진 쪽의 옛 물리 시각은 olderMs로. 대칭. */
function mergeCar(a: CarBest, b: CarBest): CarBest {
  if (a.sim === b.sim) return withOlder(betterCar(a, b), minOf(a.olderMs, b.olderMs));
  const [win, lose] = a.sim > b.sim ? [a, b] : [b, a];
  return withOlder(win, minOf(win.olderMs, carShownMs(lose)));
}

function mergeSlot(a: ChallengeSlot | undefined, b: ChallengeSlot | undefined): ChallengeSlot {
  const best = a?.best && b?.best ? betterEntry(a.best, b.best) : (a?.best ?? b?.best);
  const cars: Record<string, CarBest> = {};
  for (const id of new Set([...Object.keys(a?.cars ?? {}), ...Object.keys(b?.cars ?? {})])) {
    const x = a?.cars[id];
    const y = b?.cars[id];
    cars[id] = x && y ? mergeCar(x, y) : { ...(x ?? y)! };
  }
  return fitBestCar(best ? { best, cars } : { cars });
}

/**
 * 두 탭의 기록 도전 기록을 합친다(R-8, 순수 함수 — 넘긴 표를 바꾸지 않는다): 칸마다 빠른 쪽, 차마다 물리 버전이 높은 쪽 → 빠른 쪽(mergeCar), 같은 시각이면 위의 규칙.
 * (a, b)와 (b, a)는 같은 값을 낸다. 합친 뒤에도 최고 기록을 낸 차의 화면 시각(carShownMs)은 그 기록보다 느리지 않다.
 */
export function mergeSlots(a: Readonly<Record<string, ChallengeSlot>>, b: Readonly<Record<string, ChallengeSlot>>): Record<string, ChallengeSlot> {
  const out: Record<string, ChallengeSlot> = {};
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) out[k] = mergeSlot(a[k], b[k]);
  return out;
}

/**
 * 서버 줄 하나 → 움직임 없는 기록(꼴은 부르는 쪽이 isEntry로 본다). 서버에 없는 색·시간대·날씨는 기본 색·낮·노면의 날씨(SURFACE_WEATHER), 날짜는 올린 시각.
 * 조작 기록은 코스 최고·상대 기록(serverEntry)에서만 넣는다 — 「내 기록」 줄에는 없다(실려 와도 쓰지 않는다).
 */
const rowEntry = (r: Record<string, unknown>, inputs = ''): unknown => ({
  format: 1,
  sim: r.sim,
  trackId: r.trackId,
  surface: r.surface,
  carId: r.carId,
  paint: STOCK_PAINT,
  timeOfDay: 'day',
  weather: SURFACE_WEATHER[r.surface as Surface],
  assists: r.assists,
  lapMs: r.lapMs,
  date: r.date,
  motion: '',
  inputs,
  marks: '',
});

/**
 * 서버 줄 하나 + 조작 기록 → 움직임 없는 기록(rowEntry 규칙). 꼴이 틀리면 undefined. 코스 최고(applyCourseBest)와 상대 기록
 * (src/app/rivalGhost.ts — 사본에 넣지 않는다)이 쓴다.
 */
export function serverEntry(r: Record<string, unknown>, inputs: string): GhostEntry | undefined {
  const e = rowEntry(r, inputs);
  return isEntry(e) ? e : undefined;
}

/** 서버 「내 기록」의 기록 도전 줄 → 움직임 없는 기록들. 하나라도 꼴이 틀리면 undefined(우리 서버가 지키지만 틀린 줄을 사본에 들이지 않는다). */
function serverEntries(rows: unknown): GhostEntry[] | undefined {
  if (!Array.isArray(rows)) return undefined;
  const entries = rows.map((r) => (isRecord(r) ? rowEntry(r) : undefined));
  return entries.every(isEntry) ? entries : undefined;
}

/**
 * 서버 줄(serverEntries · 코스 최고) → 칸 표(순수). 차마다 서버가 가진 그 차 최고 = 조작 기록 없는 올림 항목(올릴 것이 없다 — 이 PC의 더 빠른 판만
 * 합칠 때 올릴 차례로 남는다) — 같은 차의 줄끼리는 mergeCar(물리 버전이 높은 쪽이 항목, 진 쪽이 더 빠르면 그 시각은 olderMs).
 * 칸 최고는 되살릴 수 있는 줄(지금 물리) 중 앞서는 것 — 옛 물리 줄은 되지 않는다.
 */
function fromServer(entries: readonly GhostEntry[]): Record<string, ChallengeSlot> {
  const slots: Record<string, ChallengeSlot> = {};
  for (const e of entries) {
    const slot = (slots[slotKey(e.trackId, e.surface)] ??= { cars: {} });
    const car: CarBest = { ...carBestOf(e), inputs: '', upload: 'done' };
    const prev = slot.cars[e.carId];
    slot.cars[e.carId] = prev ? mergeCar(prev, car) : car;
    if (needsRebuild(e)) slot.best = slot.best ? betterEntry(slot.best, e) : e;
  }
  return slots;
}

const sameFields = <T>(a: T, b: T, fields: readonly (keyof T)[]): boolean => fields.every((f) => a[f] === b[f]);

/** 두 칸 표가 뜻이 같은지(키 순서·JSON 모양과 상관없이). 같으면 저장소를 다시 쓸 까닭이 없다. */
function sameSlots(a: Readonly<Record<string, ChallengeSlot>>, b: Readonly<Record<string, ChallengeSlot>>): boolean {
  const keys = Object.keys(a);
  if (keys.length !== Object.keys(b).length) return false;
  return keys.every((k) => {
    const x = a[k]!;
    const y = b[k];
    if (!y || !x.best !== !y.best || (x.best && !sameFields(x.best, y.best!, ENTRY_FIELDS))) return false;
    const ids = Object.keys(x.cars);
    if (ids.length !== Object.keys(y.cars).length) return false;
    return ids.every((id) => y.cars[id] !== undefined && sameFields(x.cars[id]!, y.cars[id]!, CAR_FIELDS));
  });
}

/** 같은 판인지(풀 수 없는 기록을 버릴 때 — 그 사이 다른 탭이 바꾼 최고 기록은 버리지 않는다). */
const sameRun = (a: GhostEntry, b: GhostEntry): boolean => a.lapMs === b.lapMs && a.date === b.date && a.carId === b.carId;

/**
 * 계정 하나의 기록 도전 사본(localStorage, 키는 부른 쪽이 accountKey로 — 메인 저장과 크기·손상을 나눈다). 칸(`트랙:노면`)마다 최고 기록 하나 +
 * 차별 최고(조작 기록·올림 상태). 서버 「내 기록」(랩만)과 합치고(applyServer), 서버 줄이 칸 최고면 움직임·조작 기록 없는 기록으로 두었다가
 * 그 코스 최고를 받아 조작 기록을 채우고(needsInputs → applyCourseBest) 되살린다(needsRebuild → restoreBest).
 * 깨진 데이터는 그 부분만 백업 키로 옮기고 버린다(`dropped`). 쓸 수 없으면 메모리에만 둔다(`persistent = false`).
 * 쓰기는 모두 DeferredWriter로(주행 중에는 미룬다). 여러 탭(R-8): 바꾸기 전과 쓸 때 저장소의 최신 원문을 읽어 합치고(pull), 다른 탭이 쓰면 listen으로 받아 합친다 —
 * 합친 결과가 저장소와 뜻이 다르면(옛 코드 탭이 덮어썼거나 동시에 써서 빠진 기록) 한 번 쓴다.
 * 한도에 걸리면 자기 백업 → freeSpace(다른 계정 사본 — AccountRecords) 순으로 비우며 다시 쓴다. 계정을 지우면 close(그 뒤로는 메모리에만).
 */
export class GhostStore {
  persistent: boolean;
  /** 읽다가 깨진 기록을 버렸는지. 화면은 takeDropped()로 읽고 내린다(한 번만 알린다). */
  dropped = false;
  private readonly storage: StorageLike | null;
  private readonly key: string;
  private readonly writer: DeferredWriter;
  /** 한도에 걸렸을 때 다른 곳을 비운다(비웠는지). */
  private readonly freeSpace: (() => boolean) | undefined;
  private slots: Record<string, ChallengeSlot> = {};
  /** 마지막으로 읽었거나 쓴 원문. 저장소가 이것과 같으면 다시 풀지 않는다(다른 탭이 올리기를 이어 쓰는 동안 수 MB를 거듭 풀지 않게). */
  private lastRaw: string | undefined;
  /** 백업 키에 아직 쓰지 않은 깨진 부분(미뤄 둔 백업 쓰기가 비운다). */
  private unsavedBroken: Broken = {};

  constructor(storage: StorageLike | null, key: string, writer: DeferredWriter, freeSpace?: () => boolean) {
    this.storage = storage;
    this.key = key;
    this.writer = writer;
    this.freeSpace = freeSpace;
    this.persistent = storage !== null;
    this.load();
  }

  /** 계정을 지울 때: 미룬 쓰기(백업 포함)·합치기를 버리고 그 뒤로는 저장소에 쓰지 않는다(늦은 올림 표시가 지운 키를 다시 만들지 않게). */
  close(): void {
    this.persistent = false;
    this.writer.drop(this.key);
    this.writer.drop(this.backupKey());
    this.writer.drop(pullJob(this.key));
  }

  /** 깨진 기록을 버린 일이 있었는지 한 번만 알려 주고 내린다(설정 화면이 한 번 알린다). */
  takeDropped(): boolean {
    const was = this.dropped;
    this.dropped = false;
    return was;
  }

  slot(trackId: string, surface: Surface): ChallengeSlot | undefined {
    return this.slots[slotKey(trackId, surface)];
  }

  /**
   * 한 판의 기록을 낸다. 모양이 틀리거나 풀 수 없는 기록(시각 NaN, 깨진 움직임, 움직임 없는 기록 등)은 받지 않는다 — 다 달린 판은 늘 풀린다
   * (움직임 없는 기록은 읽기·서버 줄에서만 들어온다).
   * 견주기 전에 저장소의 최신을 합친다: 다른 탭이 더 빠른 기록을 이미 냈으면 이번 판은 신기록이 아니다.
   * 결과(신기록·차별 최고)는 물리 버전과 상관없이 견준다(1-a 그대로 — 칸 최고도 옛 물리 기록이 남아 목표가 된다).
   * 그 차의 항목은 addRun으로: 지금 물리 안에서 그 차의 최고가 되면 그 판의 조작 기록·물리 버전·보조를 담아 올릴 차례로 둔다
   * (신기록·화면의 차별 최고가 아니어도 — 옛 물리의 더 빠른 시각이 막지 않는다).
   */
  submit(e: GhostEntry): SubmitResult {
    if (!isEntry(e) || !playable(e)) throw new Error('기록 도전 기록의 모양이 틀렸거나 풀 수 없다');
    const stale = this.pull();
    const k = slotKey(e.trackId, e.surface);
    const slot = (this.slots[k] ??= { cars: {} });
    const prevBestMs = slot.best?.lapMs;
    const prevCar = slot.cars[e.carId];
    const prevCarBestMs = prevCar && carShownMs(prevCar);
    const newBest = prevBestMs === undefined || e.lapMs < prevBestMs;
    const carBest = prevCarBestMs === undefined || e.lapMs < prevCarBestMs;
    const nextCar = addRun(prevCar, e);
    const carChanged = nextCar !== prevCar;
    if (newBest) slot.best = e;
    if (carChanged) slot.cars[e.carId] = nextCar;
    if (newBest || carChanged || stale) this.save();
    return { newBest, carBest, prevBestMs, prevCarBestMs };
  }

  /**
   * 올릴 차례인 차별 최고(같은 물리 버전 `sim`, 조작 기록이 있고, 올리지도 거절되지도 않은 것). 칸 이름·차 id 순(결정적).
   * 돌려준 항목은 사본이다 — 올림 표시는 그 항목을 markUpload에 넘긴다.
   */
  pending(sim: number): PendingUpload[] {
    const out: PendingUpload[] = [];
    for (const k of Object.keys(this.slots).sort()) {
      const at = parseSlotKey(k);
      if (!at) continue;
      const cars = this.slots[k]!.cars;
      for (const carId of Object.keys(cars).sort()) {
        const c = cars[carId]!;
        if (c.upload === 'pending' && c.inputs !== '' && c.sim === sim) out.push({ ...at, carId, ...c });
      }
    }
    return out;
  }

  /**
   * 올린 결과를 적는다: 그 차의 최고가 올린 판(시각·조작 기록) 그대로일 때만. 올리는 사이 이 탭이나 다른 탭이 더 빠르거나 물리가 높은 판을 냈거나
   * 같은 시각의 다른 판으로 바뀌었으면 그대로 둔다(새 판이 올릴 차례로 남는다). 조작 기록이 없는 판은 올릴 수 없으니 적지 않는다.
   * 상태는 올림 > 거절 > 올릴 차례 순으로 나아가기만 한다(합치기와 같은 순서 — 되돌려도 다른 탭과 합치면 다시 앞선다).
   */
  markUpload(ref: UploadRef, result: 'done' | 'rejected'): void {
    const stale = this.pull();
    const slot = this.slots[slotKey(ref.trackId, ref.surface)];
    const c = slot?.cars[ref.carId];
    const ok = !!slot && !!c && ref.inputs !== '' && c.lapMs === ref.lapMs && c.inputs === ref.inputs && UPLOAD_RANK[result] > UPLOAD_RANK[c.upload];
    if (ok) slot.cars[ref.carId] = { ...c, upload: result };
    if (ok || stale) this.save();
  }

  /**
   * 서버 「내 기록」의 기록 도전 줄(랩만)을 사본에 합친다(mergeSlots — 칸마다 빠른 쪽, 차마다 물리 버전 → 시각 → 상태 순).
   * 차마다 서버 랩보다 엄격히 빠른 이 PC의 판만 올릴 차례로 남고(Uploader가 올린다), 같거나 느리면 서버 줄(올림)이 된다.
   * 칸 최고가 서버 줄이면 조작 기록을 받아야 되살릴 기록(needsInputs)이 된다 — 이미 받았거나 되살렸으면 그쪽이 남는다. 바뀐 것이 없으면 쓰지 않는다.
   * 답의 꼴은 여기서 본다(Api는 보지 않는다): 배열이 아니거나 꼴이 틀린 줄이 하나라도 있으면 받지 않는다(false · 사본 그대로).
   */
  applyServer(rows: unknown): boolean {
    const entries = serverEntries(rows);
    if (!entries) {
      console.warn('서버 기록 도전 기록의 꼴이 틀려 받지 않는다', rows);
      return false;
    }
    this.mergeServer(entries);
    return true;
  }

  /**
   * 서버가 준 코스 최고(CourseBestAnswer의 best — 지금 물리 줄 + 조작 기록)를 서버 줄 하나처럼 합친다(applyServer와 같은 규칙): 칸 최고가 같은 판이면
   * 조작 기록이 있는 쪽이 앞서 채워지고(betterEntry — 저장소에 남아 그 PC에서는 다시 받지 않는다), 그사이 서버에 더 빠른 판이 올라왔으면 그 판이 칸 최고가
   * 된다(조작 기록이 있어 바로 되살릴 수 있다). 이 PC의 더 빠른 판은 그대로. 꼴이 틀리면(없음 · 옛 물리 · 빈 조작 기록 포함) 받지 않는다(false · 경고).
   */
  applyCourseBest(best: unknown): boolean {
    const e = isRecord(best) && best.sim === SIM_VERSION && typeof best.inputs === 'string' && best.inputs !== '' ? serverEntry(best, best.inputs) : undefined;
    if (!e) {
      console.warn('서버 코스 최고의 꼴이 틀려 받지 않는다', best);
      return false;
    }
    this.mergeServer([e]);
    return true;
  }

  /**
   * 되살린 움직임·표지(base64)를 칸 최고에 채운다: 칸 최고가 아직 그 판(움직임 없음 · 같은 차·보조 단계·시각·조작 기록)일 때만. 되살리는 사이 이 탭이나
   * 다른 탭이 더 빠른 판을 냈거나 먼저 되살렸으면, 또는 풀리지 않는 움직임이면 그대로 둔다. 채웠는지 돌려준다.
   */
  restoreBest(run: RebuiltRef, motion: string, marks: string): boolean {
    const stale = this.pull();
    const slot = this.slots[slotKey(run.trackId, run.surface)];
    const b = slot?.best;
    const same = b && needsRebuild(b) && run.inputs !== '' && b.carId === run.carId && b.assists === run.assists && b.lapMs === run.lapMs && b.inputs === run.inputs;
    const restored = same ? { ...b, motion, marks } : undefined;
    const ok = !!slot && !!restored && playable(restored);
    if (ok) slot.best = restored;
    if (ok || stale) this.save();
    return ok;
  }

  /**
   * 대비용: 칸의 최고 기록이 쓰는 쪽(재생)에서 풀리지 않을 때 그 기록만 버린다. 차별 최고는 남긴다.
   * (읽을 때·submit에서 풀리는지 이미 보므로 보통은 오지 않는다.) 그 기록은 백업 키로 옮기고 `dropped`를 세운다.
   * 저장소의 최신을 먼저 합친 뒤 버린다(쓸 때 다시 합쳐도 풀 수 없는 기록은 읽을 때 버리므로 되살아나지 않는다). 그 사이 다른 탭이 낸 더 빠른 기록이 최고가 됐으면 그것은 버리지 않는다.
   */
  discardBest(trackId: string, surface: Surface): void {
    const k = slotKey(trackId, surface);
    const bad = this.slots[k]?.best;
    if (!bad) return;
    this.pull();
    const slot = this.slots[k];
    if (slot?.best && sameRun(slot.best, bad)) delete slot.best;
    this.backup({ [`${k}/best`]: bad });
    this.save();
  }

  /**
   * 다른 탭이 이 키를 쓰면(또는 저장소를 통째로 비우면) 다시 읽어 합친다(쓰개로 — listenOtherTabs). 합친 결과가 저장소와 뜻이 같으면 쓰지 않는다
   * (그래서 두 탭이 주고받다 곧 멈춘다 — 합치기는 어느 순서로 해도 같은 값이다). 돌려준 함수를 부르면 그만 듣는다.
   */
  listen(target: StorageEventSource): () => void {
    return listenOtherTabs(target, this.key, this.writer, () => {
      if (this.pull()) this.save();
    });
  }

  /** 서버 줄(꼴을 본 기록들)을 사본에 합친다 — 저장소의 최신과 먼저 합치고, 뜻이 바뀌었을 때만 쓴다. */
  private mergeServer(entries: readonly GhostEntry[]): void {
    const stale = this.pull();
    const next = mergeSlots(this.slots, fromServer(entries));
    const changed = !sameSlots(this.slots, next);
    this.slots = next;
    if (changed || stale) this.save();
  }

  private load(): void {
    let raw: string | null = null;
    try {
      raw = this.storage?.getItem(this.key) ?? null;
    } catch {
      this.persistent = false;
      return;
    }
    if (raw === null) return;
    this.lastRaw = raw;
    const parsed = parseSlots(raw);
    if (!parsed) {
      this.backup({ '': raw });
      this.save();
      return;
    }
    this.slots = parsed.slots;
    if (parsed.future) {
      this.persistent = false;
      return;
    }
    if (Object.keys(parsed.broken).length > 0) {
      this.backup(parsed.broken);
      this.save();
    }
  }

  /**
   * 저장소의 최신 원문을 읽어 메모리와 합친다(R-8). 저장소가 없거나 쓰기에 실패한 뒤(`persistent` 거짓)에는 하지 않는다.
   * 참을 돌려주면 저장소를 다시 써야 한다: 합친 결과가 저장소와 뜻이 다르거나, 깨진 부분을 버렸거나(그 부분만 백업에 더하고 알린다),
   * 원문을 읽을 수 없다(JSON이 아니거나, 다음 판도 아닌데 칸 표가 없다 — 다른 탭의 이상한 쓰기: 합치지 않고 내 것을 쓴다.
   * 통째 원문은 백업하지 않는다 — 우리 코드는 칸 표가 있는 JSON만 쓴다).
   * 다음 판의 저장이면 읽을 수 있는 만큼 합치고 그때부터 쓰지 않는다.
   */
  private pull(): boolean {
    if (!this.storage || !this.persistent) return false;
    let raw: string | null;
    try {
      raw = this.storage.getItem(this.key);
    } catch {
      return false;
    }
    if (raw === null || raw === this.lastRaw) return false;
    this.lastRaw = raw;
    const parsed = parseSlots(raw);
    if (!parsed) return true;
    this.slots = mergeSlots(this.slots, parsed.slots);
    if (parsed.future) {
      this.persistent = false;
      return false;
    }
    const broken = Object.keys(parsed.broken).length > 0;
    if (broken) this.backup(parsed.broken);
    return broken || !sameSlots(this.slots, parsed.slots);
  }

  /**
   * 깨진 부분을 백업 키에 더한다(쓰개로 — 앞선 백업은 지킨다, 같은 경로만 새것으로). 깨진 부분만 담아 백업이 저장 한도를 먹지 않게 한다.
   */
  private backup(parts: Broken): void {
    this.dropped = true;
    if (!this.storage || !this.persistent) return;
    this.unsavedBroken = { ...this.unsavedBroken, ...parts };
    this.writer.write(this.backupKey(), () => this.writeBackup());
  }

  private backupKey(): string {
    return `${this.key}:backup`;
  }

  /** 미뤄 둔 백업 쓰기(쓰개가 부른다). 앞선 백업이 이 꼴이 아니면(옛 판이 남긴 통째 원문) 경로 ''에 옮겨 둔다. 백업을 못 하면 버린다. */
  private writeBackup(): void {
    const parts = this.unsavedBroken;
    this.unsavedBroken = {};
    if (!this.storage) return;
    const backupKey = this.backupKey();
    try {
      const prev = this.storage.getItem(backupKey);
      let old: Broken = {};
      if (prev !== null) {
        try {
          const p = JSON.parse(prev) as { parts?: unknown } | null;
          old = p?.parts && typeof p.parts === 'object' ? (p.parts as Broken) : { '': prev };
        } catch {
          old = { '': prev };
        }
      }
      this.storage.setItem(backupKey, JSON.stringify({ parts: { ...old, ...parts } }));
    } catch {
      // 백업도 못 하면 버린다.
    }
  }

  private serialize(): string {
    return JSON.stringify({ version: VERSION, slots: this.slots });
  }

  /** 쓰개에 이 키의 쓰기를 맡긴다(앞서 맡긴 것은 이것으로 바뀐다). 메모리에만 두는 중이면 아무것도 하지 않는다. */
  private save(): void {
    if (this.persistent) this.writer.write(this.key, () => this.write());
  }

  /**
   * 미뤄 둔 쓰기(쓰개가 부른다): 그사이 다른 탭이 쓴 것을 합치고(pull) 메모리를 쓴다. 던지지 않는다 — 한도에 걸리면 백업(깨진 조각 —
   * 기록보다 덜 중요하다)부터, 그다음 freeSpace로 비우며 다시 쓰고, 더 비울 것이 없으면 메모리에만 둔다.
   */
  private write(): void {
    this.pull();
    const storage = this.storage;
    if (!storage || !this.persistent) return;
    const text = this.serialize();
    if (setItemFreeing(storage, this.key, text, () => this.dropBackup(storage) || (this.freeSpace?.() ?? false))) this.lastRaw = text;
    else this.persistent = false;
  }

  /** 자기 백업을 지운다(있었고 지웠는지). */
  private dropBackup(storage: StorageLike): boolean {
    try {
      if (storage.getItem(this.backupKey()) === null) return false;
      storage.removeItem(this.backupKey());
      return true;
    } catch {
      return false;
    }
  }
}
