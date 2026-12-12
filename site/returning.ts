import { CARS } from '../src/data/cars';

/** 게임 저장 키(src/save/store.ts SAVE_KEY). 같은 주소라 랜딩에서도 읽힌다. 읽기만 하고 절대 쓰지 않는다. */
const SAVE_KEY = 'apex-overdrive:save';
const TRACK_KO: Record<string, string> = { coast: '크레센트 베이', city: '네오 시티' };

export interface Returning {
  carId?: string;
  /** 화면에 보일 [이름, 값] 줄. */
  facts: [string, string][];
}

interface SaveShape {
  last?: { carId?: unknown };
  records?: Record<string, { bestLapMs?: unknown } | undefined>;
  stats?: { races?: unknown; wins?: unknown };
}

/** 이 브라우저에서 레이스를 한 번이라도 했으면 지난 기록 요약, 아니면 null. 저장이 깨졌어도 조용히 null. */
export function readReturning(storage: Pick<Storage, 'getItem'> | null): Returning | null {
  let raw: SaveShape;
  try {
    raw = JSON.parse(storage?.getItem(SAVE_KEY) ?? 'null') as SaveShape;
  } catch {
    return null;
  }
  if (!raw || typeof raw !== 'object') return null;
  const races = num(raw.stats?.races);
  const records = Object.entries(raw.records ?? {})
    .map(([track, r]) => [track, num(r?.bestLapMs)] as const)
    .filter(([, ms]) => ms > 0);
  if (races <= 0 && !records.length) return null;

  const facts: [string, string][] = [];
  const carId = typeof raw.last?.carId === 'string' ? raw.last.carId : undefined;
  const car = CARS.find((c) => c.id === carId);
  if (car) facts.push(['지난번 차', `${car.brand} ${car.model}`]);
  for (const [track, ms] of records.slice(0, 2)) facts.push([`${TRACK_KO[track] ?? track} 최고 랩`, lapTime(ms)]);
  if (races > 0) facts.push(['레이스', `${races}회 · 우승 ${num(raw.stats?.wins)}회`]);
  return { carId, facts };
}

function num(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : 0;
}

/** 63061 → "1:03.061" */
export function lapTime(ms: number): string {
  const m = Math.floor(ms / 60000);
  const s = (ms % 60000) / 1000;
  return `${m}:${s.toFixed(3).padStart(6, '0')}`;
}
