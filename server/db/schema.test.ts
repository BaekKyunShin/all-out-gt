import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { isUniqueViolation } from './db';
import { memoryDb, type MemoryDb } from './memory';

/** DB 표(설계 3-4)와 시험·개발용 접점(PGlite). PGlite는 띄우는 데 0.5초쯤 걸려 파일 하나에 하나만 쓴다. */

let db: MemoryDb;
beforeAll(async () => {
  db = await memoryDb();
});
afterAll(() => db.close());

const addPlayer = async (key: string) =>
  (await db.query<{ id: number }>(`INSERT INTO players (nickname, nickname_key, pass_hash) VALUES ($1, $2, 'h') RETURNING id`, [key, key]))[0]!.id;

describe('DB 표(설계 3-4)', () => {
  it('네 표에 넣고 읽는다 — 정수·배정밀도는 number, 시각은 Date로 온다', async () => {
    const id = await addPlayer('표넷');
    expect(typeof id).toBe('number');
    await db.query(`INSERT INTO sessions (token_hash, player_id) VALUES ($1, $2)`, ['열쇠-표넷', id]);
    await db.query(
      `INSERT INTO records (player_id, sim_version, track_id, surface, car_id, car_class, assists, lap_ms, inputs)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [id, 2, 'coast', 'dry', 'porsche-911-gt3-rs', 'A', 1, 61234.567890123, 'QUJD'],
    );
    await db.query(`INSERT INTO limits (kind, subject) VALUES ($1, $2)`, ['signup', 'ip-값']);

    const [rec] = await db.query(`SELECT * FROM records WHERE player_id = $1`, [id]);
    expect(rec).toMatchObject({ player_id: id, sim_version: 2, track_id: 'coast', surface: 'dry', car_class: 'A', assists: 1, lap_ms: 61234.567890123, inputs: 'QUJD' });
    expect(rec!.submitted_at).toBeInstanceOf(Date);
    const [ses] = await db.query(`SELECT * FROM sessions WHERE token_hash = $1`, ['열쇠-표넷']);
    expect(ses).toMatchObject({ player_id: id });
    expect(ses!.last_seen).toBeInstanceOf(Date);
    const [lim] = await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM limits WHERE kind = $1 AND subject = $2`, ['signup', 'ip-값']);
    expect(lim).toEqual({ n: 1 });
  });

  it('nickname_key가 같으면 넣지 못한다(고유 키 위반 23505)', async () => {
    await addPlayer('같은키');
    const dup = addPlayer('같은키');
    await expect(dup).rejects.toMatchObject({ code: '23505' });
    expect(isUniqueViolation(await dup.catch((e: unknown) => e))).toBe(true);
    expect(isUniqueViolation(await db.query('SELECT * FROM 없는표').catch((e: unknown) => e))).toBe(false);
  });

  it('선수를 지우면 로그인 열쇠·기록도 지워진다', async () => {
    const id = await addPlayer('지울선수');
    await db.query(`INSERT INTO sessions (token_hash, player_id) VALUES ($1, $2)`, ['열쇠-지울선수', id]);
    await db.query(
      `INSERT INTO records (player_id, sim_version, track_id, surface, car_id, car_class, assists, lap_ms, inputs)
       VALUES ($1, 2, 'coast', 'dry', 'porsche-911-gt3-rs', 'A', 0, 60000, '')`,
      [id],
    );
    await db.query(`DELETE FROM players WHERE id = $1`, [id]);
    const count = async (table: string) => (await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${table} WHERE player_id = $1`, [id]))[0]!.n;
    expect(await count('sessions')).toBe(0);
    expect(await count('records')).toBe(0);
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
