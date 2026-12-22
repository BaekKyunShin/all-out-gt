import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CARS } from '../../src/data/cars';
import { SURFACES } from '../../src/data/challenge';
import { TIMES_OF_DAY, WEATHERS } from '../../src/data/conditions';
import { MAX_RACE_KM, MAX_RACE_LAP_MS } from '../../src/online/raceResult';
import { ASSIST_LEVELS } from '../../src/sim/vehicle/assistLevels';
import { schemaStatements } from './applySchema';
import { isUniqueViolation } from './db';
import { memoryDb, type MemoryDb } from './memory';
import { SCHEMA } from './schema';

/** DB 표(설계 3-4)와 시험·개발용 접점(PGlite). PGlite는 띄우는 데 0.5초쯤 걸려 파일 하나에 하나만 쓴다. */

let db: MemoryDb;
beforeAll(async () => {
  db = await memoryDb();
});
afterAll(() => db.close());

const addPlayer = async (key: string) =>
  (await db.query<{ id: number }>(`INSERT INTO players (nickname, nickname_key, pass_hash) VALUES ($1, $2, 'h') RETURNING id`, [key, key]))[0]!.id;

/** 레이스 판 한 줄을 넣고 그 판 번호를 돌려준다(바꿀 칸만 준다 — 랩 null = 완주 못 함). */
async function addRace(
  playerId: number,
  { timeOfDay = 'day', weather = 'clear', bestLapMs = 60000 as number | null, won = false, distanceKm = 10 } = {},
): Promise<string> {
  const id = randomUUID();
  await db.query(
    `INSERT INTO race_results (id, player_id, track_id, car_id, time_of_day, weather, best_lap_ms, won, distance_km)
     VALUES ($1, $2, 'coast', 'mazda-rx7', $3, $4, $5, $6, $7)`,
    [id, playerId, timeOfDay, weather, bestLapMs, won, distanceKm],
  );
  return id;
}

describe('DB 표(설계 3-4)', () => {
  it('여섯 표에 넣고 읽는다 — 정수·배정밀도는 number, 시각은 Date로 온다', async () => {
    const id = await addPlayer('표넷');
    expect(typeof id).toBe('number');
    await db.query(`INSERT INTO sessions (token_hash, player_id) VALUES ($1, $2)`, ['열쇠-표넷', id]);
    await db.query(
      `INSERT INTO records (player_id, sim_version, track_id, surface, car_id, car_class, assists, lap_ms, inputs)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [id, 2, 'coast', 'dry', 'porsche-911-gt3-rs', 'A', 1, 61234.567890123, 'QUJD'],
    );
    await db.query(`INSERT INTO limits (kind, subject) VALUES ($1, $2)`, ['signupIp', 'ip-값']);

    const [rec] = await db.query(`SELECT * FROM records WHERE player_id = $1`, [id]);
    expect(rec).toMatchObject({ player_id: id, sim_version: 2, track_id: 'coast', surface: 'dry', car_class: 'A', assists: 1, lap_ms: 61234.567890123, inputs: 'QUJD' });
    expect(rec!.submitted_at).toBeInstanceOf(Date);
    const [ses] = await db.query(`SELECT * FROM sessions WHERE token_hash = $1`, ['열쇠-표넷']);
    expect(ses).toMatchObject({ player_id: id });
    expect(ses!.last_seen).toBeInstanceOf(Date);
    const [lim] = await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM limits WHERE kind = $1 AND subject = $2`, ['signupIp', 'ip-값']);
    expect(lim).toEqual({ n: 1 });
    const raceId = await addRace(id, { timeOfDay: 'night', weather: 'snow', bestLapMs: 83456.789012345, won: true, distanceKm: 12.5 });
    const [race] = await db.query(`SELECT * FROM race_results WHERE id = $1`, [raceId]);
    expect(race).toMatchObject({ id: raceId, player_id: id, track_id: 'coast', car_id: 'mazda-rx7', time_of_day: 'night', weather: 'snow', best_lap_ms: 83456.789012345, won: true, distance_km: 12.5 });
    expect(race!.finished_at).toBeInstanceOf(Date);
    const [unfinished] = await db.query(`SELECT best_lap_ms FROM race_results WHERE id = $1`, [await addRace(id, { bestLapMs: null })]);
    expect(unfinished).toEqual({ best_lap_ms: null });
    await db.query(`INSERT INTO rooms (code, host_id) VALUES ('048291', $1)`, [id]);
    const [room] = await db.query(`SELECT * FROM rooms WHERE host_id = $1`, [id]);
    expect(room).toEqual({ code: '048291', host_id: id, created_at: expect.any(Date) });
  });

  it('nickname_key가 같으면 넣지 못한다(고유 키 위반 23505)', async () => {
    await addPlayer('같은키');
    const dup = addPlayer('같은키');
    await expect(dup).rejects.toMatchObject({ code: '23505' });
    expect(isUniqueViolation(await dup.catch((e: unknown) => e))).toBe(true);
    expect(isUniqueViolation(await db.query('SELECT * FROM 없는표').catch((e: unknown) => e))).toBe(false);
  });

  it('선수를 지우면 로그인 열쇠·기록·레이스 판·만든 방도 지워진다', async () => {
    const id = await addPlayer('지울선수');
    await db.query(`INSERT INTO sessions (token_hash, player_id) VALUES ($1, $2)`, ['열쇠-지울선수', id]);
    await db.query(
      `INSERT INTO records (player_id, sim_version, track_id, surface, car_id, car_class, assists, lap_ms, inputs)
       VALUES ($1, 2, 'coast', 'dry', 'porsche-911-gt3-rs', 'A', 0, 60000, '')`,
      [id],
    );
    await addRace(id);
    await db.query(`INSERT INTO rooms (code, host_id) VALUES ('000001', $1)`, [id]);
    await db.query(`DELETE FROM players WHERE id = $1`, [id]);
    const count = async (table: string) => (await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${table} WHERE player_id = $1`, [id]))[0]!.n;
    expect(await count('sessions')).toBe(0);
    expect(await count('records')).toBe(0);
    expect(await count('race_results')).toBe(0);
    expect(await db.query(`SELECT 1 FROM rooms WHERE host_id = $1`, [id])).toEqual([]);
  });

  it('같은 (선수·물리 버전·트랙·노면·차)의 기록은 한 줄뿐이다', async () => {
    const id = await addPlayer('한줄');
    const put = () =>
      db.query(
        `INSERT INTO records (player_id, sim_version, track_id, surface, car_id, car_class, assists, lap_ms, inputs)
         VALUES ($1, 2, 'coast', 'dry', 'porsche-911-gt3-rs', 'A', 0, 60000, '')`,
        [id],
      );
    await put();
    await expect(put()).rejects.toMatchObject({ code: '23505' });
  });

  it('받지 않는 값은 표가 막는다(보조 단계 · 랩 · 노면 · 등급 — 검사 위반 23514)', async () => {
    const id = await addPlayer('검사');
    const put = (assists: number, lapMs: number, surface: string, carClass: string) =>
      db.query(
        `INSERT INTO records (player_id, sim_version, track_id, surface, car_id, car_class, assists, lap_ms, inputs)
         VALUES ($1, 2, 'coast', $2, 'porsche-911-gt3-rs', $3, $4, $5, '')`,
        [id, surface, carClass, assists, lapMs],
      );
    for (const [assists, lapMs, surface, carClass] of [
      [3, 60000, 'dry', 'A'],
      [-1, 60000, 'dry', 'A'],
      [0, 0, 'dry', 'A'],
      [0, -5, 'dry', 'A'],
      [0, 60000, 'ice', 'A'],
      [0, 60000, 'dry', 'C'],
    ] as const)
      await expect(put(assists, lapMs, surface, carClass), `${assists} ${lapMs} ${surface} ${carClass}`).rejects.toMatchObject({ code: '23514' });
    // 게임이 쓰는 값은 모두 들어간다(노면·차 등급·보조 단계를 늘리면 표의 CHECK도 같이 고쳐야 한다)
    for (const surface of SURFACES)
      for (const carClass of new Set(CARS.map((c) => c.carClass)))
        for (const assists of ASSIST_LEVELS) {
          await db.query(`DELETE FROM records WHERE player_id = $1`, [id]);
          await put(assists, 1, surface, carClass);
        }
  });

  it('레이스 판이 받지 않는 값은 표가 막는다(시간대 · 날씨 · 랩 · 거리 — 23514), 게임이 쓰는 값과 경계값은 들어간다', async () => {
    const id = await addPlayer('레이스검사');
    for (const bad of [
      { timeOfDay: 'dawn' },
      { weather: 'storm' },
      { bestLapMs: 0 },
      { bestLapMs: -1 },
      { bestLapMs: MAX_RACE_LAP_MS + 0.001 },
      { bestLapMs: Number.NaN },
      { distanceKm: -0.1 },
      { distanceKm: MAX_RACE_KM + 0.001 },
      { distanceKm: Number.NaN },
    ])
      await expect(addRace(id, bad), JSON.stringify(bad)).rejects.toMatchObject({ code: '23514' });
    for (const timeOfDay of TIMES_OF_DAY) for (const weather of WEATHERS) await addRace(id, { timeOfDay, weather });
    await addRace(id, { bestLapMs: MAX_RACE_LAP_MS, distanceKm: MAX_RACE_KM });
    await addRace(id, { bestLapMs: null, distanceKm: 0 });
  });

  it('방 코드는 숫자 여섯 자리만(23514), 같은 코드는 한 줄뿐(23505)', async () => {
    const id = await addPlayer('방검사');
    const put = (code: string) => db.query(`INSERT INTO rooms (code, host_id) VALUES ($1, $2)`, [code, id]);
    for (const bad of ['', '12345', '1234567', '12345a', '123456\n']) await expect(put(bad), JSON.stringify(bad)).rejects.toMatchObject({ code: '23514' });
    await put('000000');
    await put('999999');
    await expect(put('000000')).rejects.toMatchObject({ code: '23505' });
  });

  it('레이스 판 CHECK의 값은 브라우저·서버 검사(src/online/raceResult.ts)와 같다', () => {
    const table = schemaStatements(SCHEMA).find((s) => s.startsWith('CREATE TABLE IF NOT EXISTS race_results'))!;
    const allowed = (column: string) => [...table.match(new RegExp(`${column} IN \\(([^)]*)\\)`))![1]!.matchAll(/'(\w+)'/g)].map((m) => m[1]);
    expect(allowed('time_of_day')).toEqual(TIMES_OF_DAY);
    expect(allowed('weather')).toEqual(WEATHERS);
    expect(table).toContain(`best_lap_ms <= ${MAX_RACE_LAP_MS}`);
    expect(table).toContain(`distance_km <= ${MAX_RACE_KM}`);
  });

  it('레이스 판 인덱스는 선수 → 트랙 순(「내 기록」이 선수의 트랙별 줄을 모은다)', async () => {
    const [ix] = await db.query<{ indexdef: string }>(`SELECT indexdef FROM pg_indexes WHERE indexname = 'race_results_player'`);
    expect(ix?.indexdef).toContain('(player_id, track_id)');
  });

  it('순위 인덱스는 칸 → 선수 → 랩 → 올린 시각 순(선수마다 가장 빠른 한 줄을 고르는 순서)', async () => {
    const [ix] = await db.query<{ indexdef: string }>(`SELECT indexdef FROM pg_indexes WHERE indexname = 'records_board'`);
    expect(ix?.indexdef).toContain('(sim_version, track_id, surface, player_id, lap_ms, submitted_at)');
  });

  it('횟수 제한 기록은 시각 인덱스도 가진다(한 시간 지난 줄 지우기가 표 전체를 훑지 않게)', async () => {
    const [ix] = await db.query<{ indexdef: string }>(`SELECT indexdef FROM pg_indexes WHERE indexname = 'limits_at'`);
    expect(ix?.indexdef).toContain('ON public.limits USING btree (at)');
  });
});

describe('폴더에 남기는 PGlite(개발 서버)', () => {
  it('다시 열어도 표를 다시 만들며 실패하지 않고 넣은 줄이 남아 있다', async () => {
    const root = mkdtempSync(join(tmpdir(), 'aog-pglite-'));
    const dir = join(root, 'data');
    try {
      const first = await memoryDb(dir);
      await first.query(`INSERT INTO players (nickname, nickname_key, pass_hash) VALUES ('남는다', '남는다', 'h')`);
      await first.close();
      const again = await memoryDb(dir);
      expect(await again.query(`SELECT nickname FROM players`)).toEqual([{ nickname: '남는다' }]);
      await again.close();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }, 20_000);
});
