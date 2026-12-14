import { CARS } from '../src/data/cars';
import { formatLapTime } from '../src/ui/hud/format';

/** 게임 저장 키와 옛 공용 기록 도전 키(계정 사본 전 — 게임은 기록을 더는 여기 남기지 않는다, 이 파일은 계획 Task 4.1에서 서버 「내 기록」 읽기로 바뀐다). 같은 주소라 랜딩에서도 읽힌다. 읽기만 하고 절대 쓰지 않는다. */
const SAVE_KEY = 'apex-overdrive:save';
const GHOST_KEY = 'apex-overdrive:ghosts';
/**
 * 게임이 이번 업데이트(물리 1 → 2)에서 한 번 비운 옛 기록은 읽지 않는다(사용자 결정 2026-12-13 — 게임이 버린 기록을 랜딩이 보이지 않게).
 * - 레이스 저장: 기록(records)·통산(stats)은 버전이 이것 이상일 때만(옛 게임 저장의 기준 — Task 4.1에서 이 파일과 함께 바뀐다, 버전 없음 = 0).
 *   지난번 차(last)는 게임처럼 버전과 상관없이 남긴다.
 * - 기록 도전 저장: 버전이 이것보다 작으면 칸이 없는 것으로(src/save/ghostStore.ts VERSION). 더 큰 버전(다음 판)·버전 없음은 게임처럼 읽는다.
 * 게임 저장 모듈을 가져오지 않는 까닭: ghostStore가 재생·코덱을 끌고 와 랜딩이 무거워진다. 같은 기준인지는 returning.test.ts가 실제 저장소와 견준다.
 * 머리의 인라인 스크립트(site/index.html)도 같은 수를 쓴다.
 */
const RECORDS_SINCE = 3;
const GHOSTS_SINCE = 2;
/** 보여 줄 서킷과 순서(연습장 proving 같은 숨은 트랙은 뺀다). */
const TRACKS: [id: string, ko: string][] = [
  ['coast', '크레센트 베이'],
  ['city', '네오 시티'],
];

export interface Returning {
  /** 지난번에 고른 차(게임이 아는 차일 때만). */
  carId?: string;
  /** 화면에 보일 [이름, 값] 줄. */
  facts: [string, string][];
  /** 「기록 깨러 가기」가 열 기록 도전. 반투명한 차(고스트)가 남은 칸이 있으면 그 서킷·날씨, 없으면 레이스 기록이 있는 서킷. */
  challenge?: { track: string; weather?: 'clear' | 'rain' | 'snow'; ghost: boolean };
}

interface SaveShape {
  version?: unknown;
  last?: { carId?: unknown };
  records?: Record<string, { bestLapMs?: unknown } | undefined>;
  stats?: { races?: unknown; wins?: unknown };
}
interface GhostShape {
  version?: unknown;
  slots?: Record<string, { best?: { lapMs?: unknown } } | undefined>;
}

/**
 * 이 브라우저에서 게임을 한 번이라도 했으면(레이스·기록·기록 도전) 지난 기록 요약, 아니면 null.
 * 저장이 깨졌어도 조용히 null. 머리의 인라인 스크립트(data-returning)와 같은 기준이다.
 */
export function readReturning(storage: Pick<Storage, 'getItem'> | null): Returning | null {
  const save = readSave(storage);
  const ghosts = readGhosts(storage);
  const races = num(save?.stats?.races);
  const best = bestByTrack(save, ghosts);

  // 최고 랩이 실제로 남은 고스트 칸만 센다(빈 칸만 있는 저장은 처음 온 사람으로 본다).
  const anyGhost = Object.values(ghosts?.slots ?? {}).some((slot) => num(slot?.best?.lapMs) > 0);
  const anyRecord = Object.keys(save?.records ?? {}).length > 0;
  if (races <= 0 && !anyRecord && !anyGhost) return null;

  const facts: [string, string][] = [];
  const carId = typeof save?.last?.carId === 'string' ? save.last.carId : undefined;
  const car = CARS.find((c) => c.id === carId);
  if (car) facts.push(['지난번에 탄 차', `${car.brand} ${car.model}`]);
  for (const [id, ko] of TRACKS) {
    const ms = best.get(id);
    if (ms !== undefined) facts.push([`${ko} 최고 랩`, formatLapTime(ms)]);
  }
  if (races > 0) facts.push(['레이스', `${races}회 · 우승 ${Math.max(0, num(save?.stats?.wins))}회`]);
  return { carId: car?.id, facts, challenge: pickChallenge(ghosts, best) };
}

/** 트랙별 최고 랩: 레이스 기록과 기록 도전(날씨별 칸) 중 빠른 것. 0 이하·숫자 아닌 값은 버린다. */
function bestByTrack(save: SaveShape | null, ghosts: GhostShape | null): Map<string, number> {
  const best = new Map<string, number>();
  const keep = (track: string, ms: number): void => {
    // 한 시간(3_600_000ms) 이상은 깨진 값으로 본다(site/auth.ts LAP_MAX_MS와 같다).
    if (ms > 0 && ms < 3_600_000 && ms < (best.get(track) ?? Infinity)) best.set(track, ms);
  };
  for (const [track, r] of Object.entries(save?.records ?? {})) keep(track, num(r?.bestLapMs));
  for (const [key, slot] of Object.entries(ghosts?.slots ?? {})) keep(key.split(':')[0]!, num(slot?.best?.lapMs));
  return best;
}

export interface BestLap {
  track: string;
  /** 서킷 이름(한글). */
  name: string;
  ms: number;
  /** 1:02.847 꼴. */
  time: string;
}

/**
 * 보이는 서킷(크레센트 베이·네오 시티) 가운데 가장 빠른 랩 하나. 기록이 없거나 저장이 깨졌으면 null.
 * 첫 화면 기록 띠의 「내 최고 랩」 칸이 쓴다(site/main.ts).
 */
export function readBestLap(storage: Pick<Storage, 'getItem'> | null): BestLap | null {
  const best = bestByTrack(readSave(storage), readGhosts(storage));
  let top: BestLap | null = null;
  for (const [id, name] of TRACKS) {
    const ms = best.get(id);
    if (ms !== undefined && (!top || ms < top.ms)) top = { track: id, name, ms, time: formatLapTime(ms) };
  }
  return top;
}

/** 노면 칸(src/data/challenge.ts SURFACES) → 그 노면이 되는 날씨(주소의 weather). */
const SURFACE_WEATHER = { dry: 'clear', wet: 'rain', snow: 'snow' } as const;

function pickChallenge(ghosts: GhostShape | null, best: Map<string, number>): Returning['challenge'] {
  for (const [track] of TRACKS) {
    for (const surface of ['dry', 'wet', 'snow'] as const) {
      if (num(ghosts?.slots?.[`${track}:${surface}`]?.best?.lapMs) > 0) {
        return { track, ghost: true, ...(surface === 'dry' ? {} : { weather: SURFACE_WEATHER[surface] }) };
      }
    }
  }
  const track = TRACKS.find(([id]) => best.has(id))?.[0];
  return track ? { track, ghost: false } : undefined;
}

/** 레이스 저장. 옛 버전이면 지난번 차만(RECORDS_SINCE). */
function readSave(storage: Pick<Storage, 'getItem'> | null): SaveShape | null {
  const save = read<SaveShape>(storage, SAVE_KEY);
  if (!save) return null;
  const version = typeof save.version === 'number' ? save.version : 0;
  return version >= RECORDS_SINCE ? save : { last: save.last };
}

/** 기록 도전 저장. 옛 버전이면 없는 것으로(GHOSTS_SINCE). */
function readGhosts(storage: Pick<Storage, 'getItem'> | null): GhostShape | null {
  const ghosts = read<GhostShape>(storage, GHOST_KEY);
  return typeof ghosts?.version === 'number' && ghosts.version < GHOSTS_SINCE ? null : ghosts;
}

function read<T>(storage: Pick<Storage, 'getItem'> | null, key: string): T | null {
  try {
    const v = JSON.parse(storage?.getItem(key) ?? 'null') as unknown;
    return v && typeof v === 'object' ? (v as T) : null;
  } catch {
    return null;
  }
}

function num(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) ? Math.max(0, v) : 0;
}
