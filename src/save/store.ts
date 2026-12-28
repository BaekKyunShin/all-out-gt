import type { TimeOfDay, Weather } from '../app/launchParams';
import { isAssistLevel, type AssistLevel } from '../sim/vehicle/assistLevels';
import type { DeferredWriter } from './deferredWriter';

export const SAVE_KEY = 'apex-overdrive:save';
/**
 * 저장 형식 버전. 2: 해안 코스가 생기고 기본(1번) 트랙이 됐다 — 버전 1 저장의 마지막 트랙은 도심밖에 고를 수 없던 값이라
 * 한 번 해안으로 옮긴다(그 뒤 도심을 고르면 버전 2 이상으로 저장돼 그대로 남는다).
 * 3: 온라인 기록판과 함께 물리가 바뀐 업데이트(물리 1 → 2) — 옛 기록(트랙별 최고 랩·통산)을 한 번 비웠다.
 * 4: 기록은 계정 사본으로(설계 2026-12-14-account-records — 손님은 기록을 남기지 않는다). 이 저장에는 설정·마지막 고른 것·본 안내만 남고
 * 옛 저장의 records·stats는 읽지 않는다(다음에 쓸 때 사라진다).
 */
const VERSION = 4;
/** 기본(1번) 트랙. */
const DEFAULT_TRACK = 'coast';

export type QualityChoice = 'low' | 'medium' | 'high';
/** 저사양 품질 안내: pending = 아직(첫 출발 전에 성능을 보고 물을 수 있다), answered = 답했거나 설정에서 품질을 직접 골랐다. */
export type QualityCheck = 'pending' | 'answered';

export interface SaveData {
  version: number;
  settings: {
    quality: QualityChoice;
    /** 주행 보조 단계: 0 전체, 1 드리프트만, 2 끔(`src/sim/vehicle/assistLevels.ts`). */
    assists: AssistLevel;
    /** 0~1 */
    volume: number;
    /** 저사양 품질 안내를 이미 했는지(`QualityCheck`). 없던 저장은 pending — 기존 사용자도 한 번은 잰다. */
    qualityCheck: QualityCheck;
  };
  /** 마지막으로 고른 레이스 설정(다음에 그대로 시작). */
  last: {
    carId: string;
    trackId: string;
    timeOfDay: TimeOfDay;
    weather: Weather;
    laps: number;
    opponents: number;
  };
  /** 차마다 고른 색(차 id → 0xRRGGBB). 없는 차는 기본 색이다. 읽고 쓰기는 paintFor · setPaint로. */
  paints: Record<string, number>;
  /** 한 번만 보여 주는 것을 봤는지. challengeIntro = 기록 도전 안내 카드(반투명한 차가 처음 나오는 판), signature = 크레딧의 서명이 써지는 움직임. */
  seen: { challengeIntro: boolean; signature: boolean };
}

export function defaultSave(): SaveData {
  return {
    version: VERSION,
    settings: { quality: 'high', assists: 0, volume: 0.8, qualityCheck: 'pending' },
    last: { carId: 'lamborghini-aventador-svj', trackId: DEFAULT_TRACK, timeOfDay: 'sunset', weather: 'clear', laps: 3, opponents: 7 },
    paints: {},
    seen: { challengeIntro: false, signature: false },
  };
}

/** 그 차에 고른 색. 기본 색이면 undefined. */
export function paintFor(data: Pick<SaveData, 'paints'>, carId: string): number | undefined {
  return Object.hasOwn(data.paints, carId) ? data.paints[carId] : undefined;
}

/** 그 차의 색을 고른다(undefined = 기본 색). */
export function setPaint(data: Pick<SaveData, 'paints'>, carId: string, paint: number | undefined): void {
  if (paint === undefined) delete data.paints[carId];
  else data.paints[carId] = paint;
}

/** localStorage와 같은 최소 인터페이스(시험·대체용). */
export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/** 저장 한도에 걸린 오류인지(브라우저마다 이름·코드가 다르다 — 22·1014는 옛 브라우저). */
function isQuotaError(e: unknown): boolean {
  const { name, code } = (e ?? {}) as { name?: unknown; code?: unknown };
  return name === 'QuotaExceededError' || name === 'NS_ERROR_DOM_QUOTA_REACHED' || code === 22 || code === 1014;
}

/**
 * 저장소에 쓴다. 한도에 걸리면 free로 자리를 비우고 다시 쓴다 — free가 비운 것이 없다고(거짓) 할 때까지.
 * 한도가 아닌 실패(저장소 막힘 등)면 비우지 않는다(지워도 소용없다). 썼는지(던지지 않는다).
 */
export function setItemFreeing(storage: StorageLike, key: string, value: string, free: () => boolean): boolean {
  for (;;) {
    try {
      storage.setItem(key, value);
      return true;
    } catch (e) {
      if (!isQuotaError(e) || !free()) return false;
    }
  }
}

/** 다른 탭의 바뀜 알림에서 읽는 것(브라우저 StorageEvent의 일부 — 시험은 가짜를 넘긴다). */
export interface StorageChange {
  /** 바뀐 키. null이면 그 저장소를 통째로 비웠다(clear). */
  readonly key: string | null;
}

/** storage 이벤트를 들을 곳(브라우저에서는 window). */
export interface StorageEventSource {
  addEventListener(type: 'storage', listener: (e: StorageChange) => void): void;
  removeEventListener(type: 'storage', listener: (e: StorageChange) => void): void;
}

/** 계정 사본(GhostStore·RaceStore)의 다른 탭 합치기 일 자리 — 그 키의 쓰기 일(key)과 따로다(listenOtherTabs). 사본을 닫으면 둘 다 버린다. */
export const pullJob = (key: string): string => `${key}:pull`;

/**
 * 계정 사본의 다른 탭 듣기: 다른 탭이 그 키를 쓰거나 저장소를 통째로 비우면 합치기(pull)를 쓰개에 맡긴다 — 주행 중이면 주행이 끝날 때
 * (사본이 1MB 가까이라 그 자리에서 풀면 프레임이 끊긴다). 쓰기 일과는 다른 자리(pullJob)에 둔다 — 쓰기 일을 바꾸면 이벤트보다 먼저 그 원문을
 * 읽은 이 탭의 미룬 바뀜을 잃는다. 돌려준 함수를 부르면 그만 듣는다.
 */
export function listenOtherTabs(target: StorageEventSource, key: string, writer: DeferredWriter, pull: () => void): () => void {
  const onStorage = (e: StorageChange): void => {
    if (e.key === null || e.key === key) writer.write(pullJob(key), pull);
  };
  target.addEventListener('storage', onStorage);
  return () => target.removeEventListener('storage', onStorage);
}

const TIMES: readonly string[] = ['day', 'sunset', 'night'];
const WEATHERS: readonly string[] = ['clear', 'rain', 'fog', 'snow'];
const QUALITIES: readonly string[] = ['low', 'medium', 'high'];
const QUALITY_CHECKS: readonly string[] = ['pending', 'answered'];

function num(v: unknown, fallback: number, min: number, max: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback;
}

function pick<T extends string>(v: unknown, allowed: readonly string[], fallback: T): T {
  return typeof v === 'string' && allowed.includes(v) ? (v as T) : fallback;
}

const isPaint = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 0xffffff;

/**
 * 차마다의 색. 칸이 없으면 색을 하나로 저장하던 때(2026-12-28 전)의 저장이다: 그 색(last.paint)은 그때 타던 차가 물려받고 나머지는 기본 색이다
 * (사용자 결정 — 열두 대에 모두 옮기면 차 고르기의 띠가 온통 한 색이 된다).
 */
function readPaints(raw: Record<string, unknown>, carId: string): Record<string, number> {
  const old = (raw.last as { paint?: unknown } | undefined)?.paint;
  const from = raw.paints === undefined ? { [carId]: old } : raw.paints;
  if (!from || typeof from !== 'object') return {};
  return Object.fromEntries(Object.entries(from).filter((e): e is [string, number] => isPaint(e[1])));
}

/** 저장된 값을 검사해 빠지거나 틀린 항목은 기본값으로 채운다(이전 버전 호환). */
function sanitize(raw: unknown): SaveData {
  const d = defaultSave();
  if (!raw || typeof raw !== 'object') return d;
  const r = raw as Partial<SaveData> & Record<string, unknown>;
  const s = (r.settings ?? {}) as Partial<SaveData['settings']>;
  d.settings.quality = pick(s.quality, QUALITIES, d.settings.quality);
  d.settings.assists = isAssistLevel(s.assists) ? s.assists : d.settings.assists;
  d.settings.volume = num(s.volume, d.settings.volume, 0, 1);
  d.settings.qualityCheck = pick(s.qualityCheck, QUALITY_CHECKS, d.settings.qualityCheck);
  const l = (r.last ?? {}) as Partial<SaveData['last']>;
  if (typeof l.carId === 'string') d.last.carId = l.carId;
  d.paints = readPaints(r, d.last.carId);
  // 버전 1(해안 코스 전) 저장의 트랙은 고른 값이 아니므로 기본 트랙으로 옮긴다.
  const version = typeof r.version === 'number' ? r.version : 0;
  if (typeof l.trackId === 'string' && version >= 2) d.last.trackId = l.trackId;
  d.last.timeOfDay = pick(l.timeOfDay, TIMES, d.last.timeOfDay);
  d.last.weather = pick(l.weather, WEATHERS, d.last.weather);
  d.last.laps = Math.round(num(l.laps, d.last.laps, 1, 10));
  d.last.opponents = Math.round(num(l.opponents, d.last.opponents, 0, 7));
  // 칸이 없던 옛 저장·잘못된 값은 안 본 것으로 둔다.
  const seen = (r.seen ?? {}) as Partial<Record<keyof SaveData['seen'], unknown>>;
  d.seen.challengeIntro = seen.challengeIntro === true;
  d.seen.signature = seen.signature === true;
  return d;
}

/**
 * 진행 저장(localStorage). 깨진 데이터는 백업 키로 옮겨 두고 기본값으로 시작하며,
 * 저장소를 쓸 수 없는 환경에서는 메모리에만 둔다(persistent = false).
 */
export class SaveStore {
  data: SaveData;
  persistent = true;
  private readonly storage: StorageLike | null;
  private readonly key: string;
  private readonly listeners = new Set<(d: SaveData) => void>();

  constructor(storage: StorageLike | null, key = SAVE_KEY) {
    this.storage = storage;
    this.key = key;
    this.data = this.load();
  }

  private load(): SaveData {
    let raw: string | null = null;
    try {
      raw = this.storage?.getItem(this.key) ?? null;
    } catch {
      this.persistent = false;
      return defaultSave();
    }
    if (raw === null) return defaultSave();
    try {
      return sanitize(JSON.parse(raw));
    } catch {
      try {
        this.storage?.setItem(`${this.key}:backup-${Date.now()}`, raw);
      } catch {
        // 백업도 못 하면 그냥 새로 시작
      }
      return defaultSave();
    }
  }

  private save(): void {
    if (!this.storage || !this.persistent) return;
    try {
      this.storage.setItem(this.key, JSON.stringify(this.data));
    } catch {
      this.persistent = false;
    }
  }

  /**
   * 다른 탭이 저장하면 차마다의 색만 따라간다. 쓸 때는 통째로 쓰므로, 듣지 않으면 먼저 열린 탭이 무엇이든 저장하는 순간 다른 탭에서 고른 색이 모두 사라진다.
   * 색 칸이 없는 저장(이 칸이 생기기 전에 열어 둔 탭)과 비워진 저장소는 따르지 않는다 — 다음에 쓸 때 이 탭의 색이 돌아간다.
   * 듣는 쪽(subscribe)에는 알리지 않는다: 다음에 읽는 화면부터 보인다.
   */
  listen(target: StorageEventSource): void {
    target.addEventListener('storage', (e) => {
      if (e.key !== this.key) return;
      try {
        const raw = JSON.parse(this.storage?.getItem(this.key) ?? '{}') as Record<string, unknown>;
        if (raw.paints !== undefined) this.data.paints = readPaints(raw, this.data.last.carId);
      } catch {
        // 깨진 저장이다: 이 탭의 것을 그대로 둔다
      }
    });
  }

  update(fn: (d: SaveData) => void): void {
    fn(this.data);
    this.save();
    for (const listener of this.listeners) listener(this.data);
  }

  /**
   * 데이터가 바뀔 때마다(update 뒤) 부른다. 돌려주는 함수를 부르면 구독을 끊는다.
   * 메뉴 화면은 update만 부르므로, 설정을 바꾸는 즉시 게임에 적용하려면 이것으로 듣는다(`src/app/settingsLink.ts`).
   */
  subscribe(listener: (d: SaveData) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }
}

/** 브라우저 localStorage(없거나 막혀 있으면 null). 키 목록도 읽는다(계정 사본 — AccountRecords). */
export function browserStorage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}
