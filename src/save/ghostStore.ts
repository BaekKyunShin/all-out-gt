import { SURFACES, slotKey, type Surface } from '../data/challenge';
import { TIMES_OF_DAY, WEATHERS, type TimeOfDay, type Weather } from '../data/conditions';
import { isAssistLevel, type AssistLevel } from '../sim/vehicle/assistLevels';
import type { StorageChange, StorageEventSource, StorageLike } from './store';

export const GHOST_KEY = 'apex-overdrive:ghosts';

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

/** 온라인 기록판에 올린 상태: 올릴 차례 · 올림(서버가 받았다) · 거절(검증 실패 — 같은 조작은 몇 번 다시 달려도 같으니 다시 올리지 않는다). */
export type UploadState = 'pending' | 'done' | 'rejected';

const UPLOAD_STATES: readonly UploadState[] = ['pending', 'done', 'rejected'];
/** 같은 시각 두 항목을 합칠 때 앞서는 상태(올림 > 거절 > 올릴 차례). 올림 표시도 이 순서로만 나아간다. */
const UPLOAD_RANK: Readonly<Record<UploadState, number>> = { pending: 0, rejected: 1, done: 2 };

/**
 * 칸 안의 차별 최고(R-5): 「이 차로는 가장 빠른 기록」 + 온라인 기록판에 올릴 조작 기록(서버는 선수·코스·차마다 최고 한 줄).
 * 조작 기록(inputs)이 빈 문자열이면 올릴 수 없다 — 자동 주행 판, 또는 옛 꼴(시각뿐)에서 옮긴 기록.
 * 칸 최고 기록을 낸 차의 항목은 대개 그 기록과 같은 조작 문자열을 한 벌 더 담는다(두 번 저장 — 단순함을 위해 허용, 72개여도 localStorage 한도 안).
 */
export interface CarBest {
  lapMs: number;
  /** 기록할 때의 물리 버전. 옛 꼴에서 옮긴 시각뿐인 기록은 모른다 — `LEGACY_SIM`(어느 SIM_VERSION과도 맞지 않고, inputs ''라 쓰이지도 않는다). */
  sim: number;
  /** 주행 보조 단계. 옛 꼴에서 옮긴 시각뿐인 기록은 모른다 — 0으로 두지만 inputs ''라 올리지 않으니 쓰이지 않는다. */
  assists: AssistLevel;
  /** base64(encodeInputs(조작 기록)). ''면 올릴 수 없다. */
  inputs: string;
  upload: UploadState;
}

export interface ChallengeSlot {
  best?: GhostEntry;
  /** 차 id → 그 차의 최고. 최고 기록(best)을 낸 차의 시각은 그 기록보다 느릴 수 없다. */
  cars: Record<string, CarBest>;
}

/** 올릴 차례인 차별 최고 하나(칸·차와 함께 — 제출 모양 `Submission`으로 바로 바꿀 수 있다). */
export interface PendingUpload {
  trackId: string;
  surface: Surface;
  carId: string;
  best: CarBest;
}

export interface SubmitResult {
  newBest: boolean;
  carBest: boolean;
  prevBestMs: number | undefined;
  prevCarBestMs: number | undefined;
}

/** 저장 형식 버전. 2: 차별 최고가 시각뿐(`carBest`)에서 조작 기록·올림 상태를 담은 항목(`cars`)으로. 읽기는 1·2 모두. */
const VERSION = 2;
/** 옛 꼴(시각뿐)에서 옮긴 차별 최고의 물리 버전: 모른다. SIM_VERSION은 1부터라 어느 물리와도 맞지 않는다. */
const LEGACY_SIM = 0;

const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const str = (v: unknown): v is string => typeof v === 'string';
const isUploadState = (v: unknown): v is UploadState => (UPLOAD_STATES as readonly unknown[]).includes(v);

function isEntry(v: unknown): v is GhostEntry {
  if (!v || typeof v !== 'object') return false;
  const e = v as Record<string, unknown>;
  return (
    e.format === 1 &&
    num(e.sim) &&
    str(e.trackId) &&
    SURFACES.includes(e.surface as Surface) &&
    str(e.carId) &&
    num(e.paint) &&
    TIMES_OF_DAY.includes(e.timeOfDay as TimeOfDay) &&
    WEATHERS.includes(e.weather as Weather) &&
    isAssistLevel(e.assists) &&
    num(e.lapMs) &&
    e.lapMs > 0 &&
    str(e.date) &&
    str(e.motion) &&
    str(e.inputs) &&
    str(e.marks)
  );
}

function readCar(v: unknown): CarBest | undefined {
  if (!v || typeof v !== 'object') return undefined;
  const c = v as Record<string, unknown>;
  if (!(num(c.lapMs) && c.lapMs > 0 && num(c.sim) && isAssistLevel(c.assists) && str(c.inputs) && isUploadState(c.upload))) return undefined;
  return { lapMs: c.lapMs, sim: c.sim, assists: c.assists, inputs: c.inputs, upload: c.upload };
}

/** 옛 꼴(version 1)의 시각뿐인 차별 최고: 조작 기록이 없어 올릴 수 없는 항목으로 옮긴다(물리 버전·보조는 모른다 — CarBest 주석). */
function legacyCar(v: unknown): CarBest | undefined {
  return num(v) && v > 0 ? { lapMs: v, sim: LEGACY_SIM, assists: 0, inputs: '', upload: 'pending' } : undefined;
}

/** 그 판의 차별 최고 항목(올릴 차례). */
export function carBestOf(e: GhostEntry): CarBest {
  return { lapMs: e.lapMs, sim: e.sim, assists: e.assists, inputs: e.inputs, upload: 'pending' };
}

/** 칸 이름(`트랙:노면`)을 나눈다. 그 꼴이 아니면 undefined. */
function parseSlotKey(key: string): { trackId: string; surface: Surface } | undefined {
  const i = key.lastIndexOf(':');
  const surface = key.slice(i + 1) as Surface;
  return i > 0 && SURFACES.includes(surface) ? { trackId: key.slice(0, i), surface } : undefined;
}

/**
 * 최고 기록을 낸 차의 항목은 그 기록보다 느릴 수 없다: 없거나 느리면 그 기록으로 채운다.
 * 같은 시각인데 조작이 없으면(옛 꼴에서 옮긴 시각뿐) 그 기록의 조작으로 채운다 — 그 판의 조작 기록이 실제로 있으니 올릴 수 있다.
 */
function fitBestCar(slot: ChallengeSlot): ChallengeSlot {
  const b = slot.best;
  if (!b) return slot;
  const c = slot.cars[b.carId];
  if (!c || b.lapMs < c.lapMs || (b.lapMs === c.lapMs && c.inputs === '' && b.inputs !== '')) slot.cars[b.carId] = carBestOf(b);
  return slot;
}

/**
 * 저장된 칸 하나를 읽는다. 최고 기록이 깨졌거나 칸 이름(`key`)이 `트랙:노면` 꼴이 아니거나 기록의 트랙·노면과 다르면 undefined(그 칸을 버린다).
 * 깨진 차 항목은 그 차만 버리고 `bad`로 알린다(원문 백업). 옛 꼴(version 1)의 시각뿐인 차별 최고는 올릴 수 없는 항목으로 옮긴다.
 */
function readSlot(v: unknown, key: string, legacy: boolean): { slot: ChallengeSlot; bad: boolean } | undefined {
  if (!v || typeof v !== 'object' || !parseSlotKey(key)) return undefined;
  const s = v as Record<string, unknown>;
  if (s.best !== undefined && !isEntry(s.best)) return undefined;
  const best = s.best as GhostEntry | undefined;
  if (best && slotKey(best.trackId, best.surface) !== key) return undefined;
  const table = legacy ? s.carBest : s.cars;
  const cars: Record<string, CarBest> = {};
  let bad = false;
  if (table && typeof table === 'object') {
    for (const [id, c] of Object.entries(table as Record<string, unknown>)) {
      const car = legacy ? legacyCar(c) : readCar(c);
      if (car) cars[id] = car;
      else bad = true;
    }
  }
  return { slot: fitBestCar(best ? { best, cars } : { cars }), bad };
}

/** 원문 전체를 읽는다. JSON이 아니거나 칸 표가 없으면 undefined, 깨진 칸·차 항목은 빼고 `bad`. */
function parseSlots(raw: string): { slots: Record<string, ChallengeSlot>; bad: boolean } | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return undefined;
  }
  const p = parsed as { version?: unknown; slots?: unknown } | null;
  const table = p?.slots;
  if (!table || typeof table !== 'object') return undefined;
  const legacy = p.version !== VERSION;
  const slots: Record<string, ChallengeSlot> = {};
  let bad = false;
  for (const [k, v] of Object.entries(table as Record<string, unknown>)) {
    const r = readSlot(v, k, legacy);
    if (r) slots[k] = r.slot;
    if (!r || r.bad) bad = true;
  }
  return { slots, bad };
}

/** 값으로 견주는 열쇠(같은 시각·같은 날짜의 두 기록을 어느 순서로 합쳐도 같은 쪽을 고르게). */
const entryKey = (e: GhostEntry): string =>
  JSON.stringify([e.carId, e.sim, e.assists, e.paint, e.timeOfDay, e.weather, e.inputs, e.motion, e.marks]);
const carKey = (c: CarBest): string => JSON.stringify([c.sim, c.assists, c.inputs]);

/** 칸 최고 기록 둘 중 앞서는 것: 빠른 쪽, 같으면 먼저 세운 쪽(같은 시각은 기록을 바꾸지 않는 submit과 같다), 그래도 같으면 값으로. */
function betterEntry(a: GhostEntry, b: GhostEntry): GhostEntry {
  if (a.lapMs !== b.lapMs) return a.lapMs < b.lapMs ? a : b;
  if (a.date !== b.date) return a.date < b.date ? a : b;
  return entryKey(a) <= entryKey(b) ? a : b;
}

/** 같은 차의 항목 둘 중 앞서는 것: 빠른 쪽, 같으면 상태(올림 > 거절 > 올릴 차례), 그다음 조작이 있는 쪽, 그래도 같으면 값으로. */
function betterCar(a: CarBest, b: CarBest): CarBest {
  if (a.lapMs !== b.lapMs) return a.lapMs < b.lapMs ? a : b;
  const rank = UPLOAD_RANK[a.upload] - UPLOAD_RANK[b.upload];
  if (rank !== 0) return rank > 0 ? a : b;
  if ((a.inputs === '') !== (b.inputs === '')) return a.inputs !== '' ? a : b;
  return carKey(a) <= carKey(b) ? a : b;
}

function mergeSlot(a: ChallengeSlot | undefined, b: ChallengeSlot | undefined): ChallengeSlot {
  const best = a?.best && b?.best ? betterEntry(a.best, b.best) : (a?.best ?? b?.best);
  const cars: Record<string, CarBest> = {};
  for (const id of new Set([...Object.keys(a?.cars ?? {}), ...Object.keys(b?.cars ?? {})])) {
    const x = a?.cars[id];
    const y = b?.cars[id];
    cars[id] = { ...(x && y ? betterCar(x, y) : (x ?? y)!) };
  }
  return fitBestCar(best ? { best, cars } : { cars });
}

/**
 * 두 탭의 기록 도전 기록을 합친다(R-8, 순수 함수 — 넘긴 표를 바꾸지 않는다): 칸·차마다 빠른 쪽, 같은 시각이면 위의 규칙.
 * (a, b)와 (b, a)는 같은 값을 낸다. 합친 뒤에도 최고 기록을 낸 차의 항목은 그 기록보다 느리지 않다.
 */
export function mergeSlots(a: Readonly<Record<string, ChallengeSlot>>, b: Readonly<Record<string, ChallengeSlot>>): Record<string, ChallengeSlot> {
  const out: Record<string, ChallengeSlot> = {};
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) out[k] = mergeSlot(a[k], b[k]);
  return out;
}

/** 같은 판인지(풀 수 없는 기록을 버릴 때 — 그 사이 다른 탭이 바꾼 최고 기록은 버리지 않는다). */
const sameRun = (a: GhostEntry, b: GhostEntry): boolean => a.lapMs === b.lapMs && a.date === b.date && a.carId === b.carId;

/**
 * 기록 도전 기록(localStorage 별도 키 — 메인 저장과 크기·손상을 나눈다). 칸(`트랙:노면`)마다 최고 기록 하나 + 차별 최고(조작 기록·올림 상태).
 * 깨진 데이터는 백업 키로 옮기고 그 칸(차 항목이면 그 차)만 버린다(`dropped`). 쓸 수 없으면 메모리에만 둔다(`persistent = false`).
 * 여러 탭(R-8): 바꾸기 전에 저장소의 최신 원문을 읽어 합치고(pull), 다른 탭이 쓰면 listen으로 받아 합친다(받아서 다시 쓰지는 않는다).
 */
export class GhostStore {
  persistent: boolean;
  /** 읽다가 깨진 기록을 버렸는지. 화면은 takeDropped()로 읽고 내린다(한 번만 알린다). */
  dropped = false;
  private readonly storage: StorageLike | null;
  private readonly key: string;
  private slots: Record<string, ChallengeSlot> = {};

  constructor(storage: StorageLike | null, key = GHOST_KEY) {
    this.storage = storage;
    this.key = key;
    this.persistent = storage !== null;
    this.load();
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
   * 한 판의 기록을 낸다. 모양이 틀린 기록(시각 NaN 등)은 받지 않는다 — 저장하면 다음에 읽을 때 칸이 통째로 버려진다.
   * 견주기 전에 저장소의 최신을 합친다: 다른 탭이 더 빠른 기록을 이미 냈으면 이번 판은 신기록이 아니다.
   * 차별 최고를 바꾸면 그 판의 조작 기록·물리 버전·보조를 담아 올릴 차례로 둔다(신기록이 아니어도).
   */
  submit(e: GhostEntry): SubmitResult {
    if (!isEntry(e)) throw new Error('기록 도전 기록의 모양이 틀렸다');
    this.pull();
    const k = slotKey(e.trackId, e.surface);
    const slot = (this.slots[k] ??= { cars: {} });
    const prevBestMs = slot.best?.lapMs;
    const prevCarBestMs = slot.cars[e.carId]?.lapMs;
    const newBest = prevBestMs === undefined || e.lapMs < prevBestMs;
    const carBest = prevCarBestMs === undefined || e.lapMs < prevCarBestMs;
    if (newBest) slot.best = e;
    if (carBest) slot.cars[e.carId] = carBestOf(e);
    if (newBest || carBest) this.write();
    return { newBest, carBest, prevBestMs, prevCarBestMs };
  }

  /**
   * 올릴 차례인 차별 최고(같은 물리 버전 `sim`, 조작 기록이 있고, 올리지도 거절되지도 않은 것). 칸 이름·차 id 순(결정적).
   * 돌려준 항목은 사본이다 — 올림 표시는 markUpload로.
   */
  pending(sim: number): PendingUpload[] {
    const out: PendingUpload[] = [];
    for (const k of Object.keys(this.slots).sort()) {
      const at = parseSlotKey(k);
      if (!at) continue;
      const cars = this.slots[k]!.cars;
      for (const carId of Object.keys(cars).sort()) {
        const c = cars[carId]!;
        if (c.upload === 'pending' && c.inputs !== '' && c.sim === sim) out.push({ ...at, carId, best: { ...c } });
      }
    }
    return out;
  }

  /**
   * 올린 결과를 적는다: 그 차의 최고 시각이 `lapMs` 그대로일 때만(올리는 사이 이 탭이나 다른 탭이 더 빠른 판을 냈으면 그대로 둔다 — 새 판이 올릴 차례로 남는다).
   * 상태는 올림 > 거절 > 올릴 차례 순으로 나아가기만 한다(합치기와 같은 순서 — 되돌려도 다른 탭과 합치면 다시 앞선다).
   */
  markUpload(trackId: string, surface: Surface, carId: string, lapMs: number, result: 'done' | 'rejected'): void {
    this.pull();
    const slot = this.slots[slotKey(trackId, surface)];
    const c = slot?.cars[carId];
    if (!slot || !c || c.lapMs !== lapMs || UPLOAD_RANK[result] <= UPLOAD_RANK[c.upload]) return;
    slot.cars[carId] = { ...c, upload: result };
    this.write();
  }

  /**
   * 칸의 최고 기록이 모양은 맞는데 풀 수 없을 때(바이트가 깨짐) 그 기록만 버린다. 차별 최고는 남긴다.
   * 버리기 전 원문은 백업 키로 옮기고 `dropped`를 세운다(설정 화면이 한 번 알린다).
   * 저장소의 최신을 먼저 합치고 버린 뒤에는 합치지 않고 쓴다 — 버린 뒤 합치면 저장소의 옛 원문에서 되살아난다.
   * 그 사이 다른 탭이 낸 더 빠른 기록이 최고가 됐으면 그것은 버리지 않는다.
   */
  discardBest(trackId: string, surface: Surface): void {
    const k = slotKey(trackId, surface);
    const bad = this.slots[k]?.best;
    if (!bad) return;
    const raw = this.serialize();
    this.pull();
    const slot = this.slots[k];
    if (slot?.best && sameRun(slot.best, bad)) delete slot.best;
    this.backup(raw);
  }

  /**
   * 다른 탭이 이 키를 쓰면(또는 저장소를 통째로 비우면) 다시 읽어 합친다. 받아서 다시 쓰지는 않는다(탭끼리 이벤트가 끝없이 오가지 않게).
   * 돌려준 함수를 부르면 그만 듣는다.
   */
  listen(target: StorageEventSource): () => void {
    const onStorage = (e: StorageChange): void => {
      if (e.key !== null && e.key !== this.key) return;
      this.pull();
    };
    target.addEventListener('storage', onStorage);
    return () => target.removeEventListener('storage', onStorage);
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
    const parsed = parseSlots(raw);
    if (!parsed) {
      this.backup(raw);
      return;
    }
    this.slots = parsed.slots;
    if (parsed.bad) this.backup(raw);
  }

  /**
   * 저장소의 최신 원문을 읽어 메모리와 합친다(R-8). 저장소가 없거나 쓰기에 실패한 뒤(`persistent` 거짓)에는 하지 않는다.
   * 원문이 깨졌으면(다른 탭의 이상한 쓰기) 읽히는 칸만 합치고 백업하지 않는다 — 백업 키는 하나뿐이라,
   * 여기서 덮어쓰면 처음 읽을 때 옮겨 둔 진짜 백업을 잃는다. 깨진 부분은 다음 쓰기가 덮는다.
   */
  private pull(): void {
    if (!this.storage || !this.persistent) return;
    let raw: string | null;
    try {
      raw = this.storage.getItem(this.key);
    } catch {
      return;
    }
    if (raw === null) return;
    const parsed = parseSlots(raw);
    if (parsed) this.slots = mergeSlots(this.slots, parsed.slots);
  }

  /** 깨진 원문을 백업 키 하나에 덮어쓰고(새로 고침마다 쌓이지 않게) 정리된 칸을 바로 쓴다(합치지 않고 — 지금 메모리가 정리된 것). */
  private backup(raw: string): void {
    this.dropped = true;
    try {
      this.storage?.setItem(`${this.key}:backup`, raw);
    } catch {
      // 백업도 못 하면 버린다.
    }
    this.write();
  }

  private serialize(): string {
    return JSON.stringify({ version: VERSION, slots: this.slots });
  }

  /** 메모리를 그대로 쓴다. 바꾸는 쪽(submit·markUpload)은 바꾸기 전에 pull로 저장소의 최신을 합쳐 둔다. */
  private write(): void {
    if (!this.storage || !this.persistent) return;
    try {
      this.storage.setItem(this.key, this.serialize());
    } catch {
      this.persistent = false;
    }
  }
}
