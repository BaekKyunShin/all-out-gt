import type { TimeOfDay, Weather } from '../app/launchParams';
import { isAssistLevel, type AssistLevel } from '../sim/vehicle/assistLevels';

export const SAVE_KEY = 'apex-overdrive:save';
/**
 * 저장 형식 버전. 2: 해안 코스가 생기고 기본(1번) 트랙이 됐다 — 버전 1 저장의 마지막 트랙은 도심밖에 고를 수 없던 값이라
 * 한 번 해안으로 옮긴다(그 뒤 도심을 고르면 버전 2로 저장돼 그대로 남는다).
 * 3: 온라인 기록판과 함께 물리가 바뀐 업데이트(물리 1 → 2) — 버전 3보다 옛 저장의 기록(트랙별 최고 랩·통산)을 한 번 비운다
 * (사용자 결정 2026-12-13, 「게임을 새로 시작한 느낌」. 기록 도전 기록도 같이 — ghostStore). 설정·마지막 고른 것·본 안내는 남긴다.
 * 비운 뒤 처음 쓸 때 버전 3이 되어 다시 비우지 않는다. 그 뒤 물리를 고칠 때는 비우지 않는다.
 */
const VERSION = 3;
/**
 * 기록(records·stats)을 남기는 가장 옛 저장 버전(VERSION 주석).
 * 랜딩(site/returning.ts·site/index.html 인라인 스크립트)이 같은 기준을 따로 적는다 — site/returning.test.ts가 지킨다.
 */
const RECORDS_SINCE = 3;
/** 기본(1번) 트랙. */
const DEFAULT_TRACK = 'coast';

export type QualityChoice = 'low' | 'medium' | 'high';
/** 저사양 품질 안내: pending = 아직(첫 출발 전에 성능을 보고 물을 수 있다), answered = 답했거나 설정에서 품질을 직접 골랐다. */
export type QualityCheck = 'pending' | 'answered';

export interface LapRecord {
  bestLapMs: number;
  carId: string;
  timeOfDay: TimeOfDay;
  weather: Weather;
  /** 기록한 날짜(ISO). */
  date: string;
}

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
    paint?: number;
    trackId: string;
    timeOfDay: TimeOfDay;
    weather: Weather;
    laps: number;
    opponents: number;
  };
  /** 트랙별 최고 랩. */
  records: Record<string, LapRecord>;
  stats: { races: number; wins: number; distanceKm: number };
  /** 한 번만 보여 주는 안내를 봤는지. challengeIntro = 기록 도전 안내 카드(반투명한 차가 처음 나오는 판). */
  seen: { challengeIntro: boolean };
}

export function defaultSave(): SaveData {
  return {
    version: VERSION,
    settings: { quality: 'high', assists: 0, volume: 0.8, qualityCheck: 'pending' },
    last: { carId: 'lamborghini-aventador-svj', trackId: DEFAULT_TRACK, timeOfDay: 'sunset', weather: 'clear', laps: 3, opponents: 7 },
    records: {},
    stats: { races: 0, wins: 0, distanceKm: 0 },
    seen: { challengeIntro: false },
  };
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
  if (typeof l.paint === 'number') d.last.paint = l.paint;
  // 버전 1(해안 코스 전) 저장의 트랙은 고른 값이 아니므로 기본 트랙으로 옮긴다.
  const version = typeof r.version === 'number' ? r.version : 0;
  if (typeof l.trackId === 'string' && version >= 2) d.last.trackId = l.trackId;
  d.last.timeOfDay = pick(l.timeOfDay, TIMES, d.last.timeOfDay);
  d.last.weather = pick(l.weather, WEATHERS, d.last.weather);
  d.last.laps = Math.round(num(l.laps, d.last.laps, 1, 10));
  d.last.opponents = Math.round(num(l.opponents, d.last.opponents, 0, 7));
  if (version >= RECORDS_SINCE && r.records && typeof r.records === 'object') {
    for (const [track, rec] of Object.entries(r.records as Record<string, Partial<LapRecord>>)) {
      if (rec && typeof rec.bestLapMs === 'number' && rec.bestLapMs > 0 && typeof rec.carId === 'string') {
        d.records[track] = {
          bestLapMs: rec.bestLapMs,
          carId: rec.carId,
          timeOfDay: pick(rec.timeOfDay, TIMES, 'day'),
          weather: pick(rec.weather, WEATHERS, 'clear'),
          date: typeof rec.date === 'string' ? rec.date : new Date(0).toISOString(),
        };
      }
    }
  }
  const st = (version >= RECORDS_SINCE ? (r.stats ?? {}) : {}) as Partial<SaveData['stats']>;
  d.stats.races = Math.round(num(st.races, 0, 0, 1e9));
  d.stats.wins = Math.round(num(st.wins, 0, 0, 1e9));
  d.stats.distanceKm = num(st.distanceKm, 0, 0, 1e9);
  // 칸이 없던 옛 저장·잘못된 값은 안 본 것으로 둔다.
  d.seen.challengeIntro = (r.seen as { challengeIntro?: unknown } | null | undefined)?.challengeIntro === true;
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

  /** 랩 기록. 그 트랙 최고 기록보다 빠르면 저장하고 true. */
  recordLap(trackId: string, lapMs: number, cond: { carId: string; timeOfDay: TimeOfDay; weather: Weather }): boolean {
    const prev = this.data.records[trackId];
    if (prev && prev.bestLapMs <= lapMs) return false;
    this.update((d) => {
      d.records[trackId] = { bestLapMs: lapMs, carId: cond.carId, timeOfDay: cond.timeOfDay, weather: cond.weather, date: new Date().toISOString() };
    });
    return true;
  }

  recordRace(result: { position: number; distanceM: number }): void {
    this.update((d) => {
      d.stats.races += 1;
      if (result.position === 1) d.stats.wins += 1;
      d.stats.distanceKm += result.distanceM / 1000;
    });
  }
}

/** 브라우저 localStorage(없거나 막혀 있으면 null). */
export function browserStorage(): StorageLike | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}
