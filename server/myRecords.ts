import type { Surface } from '../src/data/challenge';
import type { TimeOfDay, Weather } from '../src/data/conditions';
import { checkRaceResult } from '../src/online/raceResult';
import type { CourseBest, CourseBestAnswer, MyChallengeRow, MyRecordsAnswer, RaceTrackRow } from '../src/online/types';
import type { AssistLevel } from '../src/sim/vehicle/assistLevels';
import { SIM_VERSION } from '../src/sim/version';
import type { Db } from './db/db';
import { firstBlocked } from './limits';
import { limited, type Outcome } from './outcome';

/**
 * 내 기록(설계 3절 · 9-2): 기록 도전 줄(records — 랩만)과 레이스 트랙별 줄(race_results), 그리고 코스 하나의 내 최고 + 조작 기록(반투명한 차 되살리기).
 * 레이스 판은 판마다 한 줄 쌓고 트랙별 최고·통산은 읽을 때 센다(합계 표가 없어 두 PC가 동시에 올려도 어긋나지 않는다).
 */

interface ChallengeDbRow {
  sim_version: number;
  track_id: string;
  surface: Surface;
  car_id: string;
  assists: AssistLevel;
  lap_ms: number;
  submitted_at: Date;
}

/** 코스 최고 질의의 줄(조작 기록까지). */
interface CourseDbRow extends ChallengeDbRow {
  inputs: string;
}

/** 코스: 트랙 × 노면(기록 도전 칸 · 순위표 단위). */
export interface Course {
  trackId: string;
  surface: Surface;
}

/** 트랙마다 최고 랩 판 한 줄 + 그 트랙 전체의 판 수·우승·거리. 완주한 판이 없으면 best_lap_ms가 NULL인 아무 판이다. */
interface RaceDbRow {
  track_id: string;
  best_lap_ms: number | null;
  car_id: string;
  time_of_day: TimeOfDay;
  weather: Weather;
  finished_at: Date;
  races: number;
  wins: number;
  distance_km: number;
}

/**
 * 선수의 기록 도전 줄 전부(랩만 — 조작 기록은 getCourseBest로 코스마다)와 레이스 트랙별 줄 — 줄·트랙 수와 상관없이 질의 두 번을 함께 보낸다.
 * 줄은 버전 → 트랙 → 노면 → 차, 트랙 줄은 트랙 이름순.
 * 최고 랩이 같으면 먼저 끝난 판 → 판 번호 순(늘 같은 답). 거리는 numeric으로 더한다(0.1 세 번이 0.30000000000000004가 되지 않게).
 */
export async function getMyRecords(db: Db, playerId: number): Promise<Omit<MyRecordsAnswer, 'id' | 'nickname'>> {
  const [challenge, race] = await Promise.all([
    db.query<ChallengeDbRow>(
      `SELECT sim_version, track_id, surface, car_id, assists, lap_ms, submitted_at
       FROM records WHERE player_id = $1
       ORDER BY sim_version, track_id, surface, car_id`,
      [playerId],
    ),
    db.query<RaceDbRow>(
      `SELECT DISTINCT ON (track_id) track_id, best_lap_ms, car_id, time_of_day, weather, finished_at,
         (COUNT(*) OVER w)::int AS races, (COUNT(*) FILTER (WHERE won) OVER w)::int AS wins,
         (SUM(distance_km::numeric) OVER w)::float8 AS distance_km
       FROM race_results WHERE player_id = $1
       WINDOW w AS (PARTITION BY track_id)
       ORDER BY track_id, best_lap_ms ASC NULLS LAST, finished_at, id`,
      [playerId],
    ),
  ]);
  return { challenge: challenge.map(challengeRow), race: race.map(raceRow) };
}

/**
 * 「내 기록」 받기(GET /api/records — 게임·랜딩): 한도(접속 주소당 600번 → 선수당 60번, 한 시간 — 앞에서 막히면 뒤는 세지 않는다) → getMyRecords.
 * `ip`는 접속 주소 변환 값(limits.ts의 ipSubject).
 */
export async function readMyRecords(db: Db, playerId: number, ip: string): Promise<Outcome<Omit<MyRecordsAnswer, 'id' | 'nickname'>>> {
  const blocked = await firstBlocked(db, [
    ['myRecordsIp', ip],
    ['myRecords', String(playerId)],
  ]);
  if (blocked) return limited(blocked);
  return { ok: true, value: await getMyRecords(db, playerId) };
}

/**
 * 코스 하나에서 내 지금 물리 버전 기록 중 가장 빠른 줄과 그 조작 기록(차는 가리지 않는다 — 브라우저 칸 최고가 고르는 줄). 옛 물리 줄은 다시 달릴 수
 * 없어 보지 않는다. 같은 랩이면 먼저 올린 줄 → 차 id 순(순위표가 선수마다 고르는 줄과 같다 — records.ts RANKED). 없으면 undefined.
 * 기본 키(선수 · 물리 버전 · 트랙 · 노면 · 차)의 앞부분으로 찾는다 — 코스 하나에 줄은 많아야 차 수(12)만큼.
 */
export async function getCourseBest(db: Db, playerId: number, course: Course): Promise<CourseBest | undefined> {
  const [r] = await db.query<CourseDbRow>(
    `SELECT sim_version, track_id, surface, car_id, assists, lap_ms, submitted_at, inputs
     FROM records WHERE player_id = $1 AND sim_version = $2 AND track_id = $3 AND surface = $4
     ORDER BY lap_ms, submitted_at, car_id LIMIT 1`,
    [playerId, SIM_VERSION, course.trackId, course.surface],
  );
  return r && { ...challengeRow(r), inputs: r.inputs };
}

/**
 * 코스 최고 받기(GET /api/records?track=&surface= — 게임의 반투명한 차 되살리기): 한도(접속 주소당 600번 — 상대 받기와 한 몫 inputsIp →
 * 선수당 60번, 한 시간 — 「내 기록」과 따로, 앞에서 막히면 뒤는 세지 않는다) → getCourseBest. `ip`는 접속 주소 변환 값(limits.ts의 ipSubject).
 */
export async function readCourseBest(db: Db, playerId: number, ip: string, course: Course): Promise<Outcome<CourseBestAnswer>> {
  const blocked = await firstBlocked(db, [
    ['inputsIp', ip],
    ['myInputs', String(playerId)],
  ]);
  if (blocked) return limited(blocked);
  const best = await getCourseBest(db, playerId, course);
  return { ok: true, value: best ? { best } : {} };
}

function challengeRow(r: ChallengeDbRow): MyChallengeRow {
  return {
    sim: r.sim_version,
    trackId: r.track_id,
    surface: r.surface,
    carId: r.car_id,
    assists: r.assists,
    lapMs: r.lap_ms,
    date: r.submitted_at.toISOString(),
  };
}

function raceRow(r: RaceDbRow): RaceTrackRow {
  const row: RaceTrackRow = { trackId: r.track_id, races: r.races, wins: r.wins, distanceKm: r.distance_km };
  if (r.best_lap_ms !== null) {
    row.best = { lapMs: r.best_lap_ms, carId: r.car_id, timeOfDay: r.time_of_day, weather: r.weather, date: r.finished_at.toISOString() };
  }
  return row;
}

/**
 * 레이스 판 하나를 쌓는다: 한도(접속 주소당 300번 → 선수당 100번, 한 시간 — 앞에서 막히면 뒤는 세지 않는다) → 몸통 검사 → 넣기.
 * 같은 판 번호가 이미 있으면 아무것도 하지 않고 성공으로 답한다(다시 보내도 한 번만 센다 — 남의 판 번호여도 그 줄은 그대로).
 * 끝난 시각은 서버 now(). `ip`는 접속 주소 변환 값(limits.ts의 ipSubject).
 */
export async function addRaceResult(db: Db, playerId: number, body: unknown, ip: string): Promise<Outcome<null>> {
  const blocked = await firstBlocked(db, [
    ['raceIp', ip],
    ['race', String(playerId)],
  ]);
  if (blocked) return limited(blocked);
  const r = checkRaceResult(body);
  if (!r) return { ok: false, error: 'body' };
  await db.query(
    `INSERT INTO race_results (id, player_id, track_id, car_id, time_of_day, weather, best_lap_ms, won, distance_km)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
     ON CONFLICT (id) DO NOTHING`,
    [r.id, playerId, r.trackId, r.carId, r.timeOfDay, r.weather, r.bestLapMs, r.won, r.distanceKm],
  );
  return { ok: true, value: null };
}
