import { describe, expect, it } from 'vitest';
import type { Surface } from '../src/data/challenge';
import type { RaceResult } from '../src/online/types';
import type { AssistLevel } from '../src/sim/vehicle/assistLevels';
import { SIM_VERSION } from '../src/sim/version';
import type { Db } from './db/db';
import { LIMITS } from './limits';
import { addRaceResult, getMyRecords, readMyRecords } from './myRecords';
import { raceBody, useMemoryDb } from './testKit';

/** 「내 기록」과 레이스 판 저장(설계 3절 · 9-2). PGlite 하나를 파일 전체가 같이 쓰고 시험마다 표를 비운다. */

const { db, fill, count } = useMemoryDb();

/** 접속 주소 변환 값(ipSubject가 내는 값 자리 — 여기서는 아무 글자). */
const IP_A = 'ip-가';
const IP_B = 'ip-나';

async function player(nickname: string): Promise<number> {
  const [row] = await db.query<{ id: number }>(`INSERT INTO players (nickname, nickname_key, pass_hash) VALUES ($1, $1, 'x') RETURNING id`, [nickname]);
  return row!.id;
}

interface Put {
  sim?: number;
  trackId?: string;
  surface?: Surface;
  carId?: string;
  assists?: AssistLevel;
  lapMs?: number;
  inputs?: string;
}
/** 시험 전용: 검증 없이 기록 도전 한 줄을 넣고 올린 시각(ISO)을 돌려준다. */
async function putRecord(playerId: number, p: Put = {}): Promise<string> {
  const [row] = await db.query<{ submitted_at: Date }>(
    `INSERT INTO records (player_id, sim_version, track_id, surface, car_id, car_class, assists, lap_ms, inputs)
     VALUES ($1, $2, $3, $4, $5, 'A', $6, $7, $8) RETURNING submitted_at`,
    [playerId, p.sim ?? SIM_VERSION, p.trackId ?? 'coast', p.surface ?? 'dry', p.carId ?? 'mazda-rx7', p.assists ?? 0, p.lapMs ?? 61000, p.inputs ?? 'QUJD'],
  );
  return row!.submitted_at.toISOString();
}

/** 판을 올린다(실패하면 시험 실패). */
async function send(playerId: number, body: RaceResult, ip = IP_A): Promise<void> {
  expect(await addRaceResult(db, playerId, body, ip)).toEqual({ ok: true, value: null });
}

/** 서버가 적은 판의 끝난 시각(ISO). */
const finishedAt = async (id: string): Promise<string> =>
  (await db.query<{ finished_at: Date }>(`SELECT finished_at FROM race_results WHERE id = $1`, [id]))[0]!.finished_at.toISOString();

describe('내 기록(getMyRecords)', () => {
  it('기록이 없는 계정 → 빈 배열 둘', async () => {
    expect(await getMyRecords(db, await player('빈'))).toEqual({ challenge: [], race: [] });
  });

  it('기록 도전: 내 줄 전부 — 지금 물리 버전 줄만 조작 기록을 싣고, 옛 버전 줄은 랩만', async () => {
    const a = await player('가');
    const now = await putRecord(a, { surface: 'wet', carId: 'bmw-m4-csl', assists: 2, lapMs: 61234.567890123, inputs: 'QUJD' });
    const old = await putRecord(a, { sim: SIM_VERSION - 1, lapMs: 60000, inputs: 'T0xE' });
    expect((await getMyRecords(db, a)).challenge).toStrictEqual([
      { sim: SIM_VERSION - 1, trackId: 'coast', surface: 'dry', carId: 'mazda-rx7', assists: 0, lapMs: 60000, date: old },
      { sim: SIM_VERSION, trackId: 'coast', surface: 'wet', carId: 'bmw-m4-csl', assists: 2, lapMs: 61234.567890123, date: now, inputs: 'QUJD' },
    ]);
  });

  it('조작 기록 없이(inputs 거짓 — 랜딩): 같은 줄에서 조작 기록만 뺀다', async () => {
    const a = await player('가');
    const now = await putRecord(a, { inputs: 'QUJD' });
    const old = await putRecord(a, { sim: SIM_VERSION - 1, lapMs: 60000, inputs: 'T0xE' });
    expect((await getMyRecords(db, a, { inputs: false })).challenge).toStrictEqual([
      { sim: SIM_VERSION - 1, trackId: 'coast', surface: 'dry', carId: 'mazda-rx7', assists: 0, lapMs: 60000, date: old },
      { sim: SIM_VERSION, trackId: 'coast', surface: 'dry', carId: 'mazda-rx7', assists: 0, lapMs: 61000, date: now },
    ]);
    expect((await getMyRecords(db, a, { inputs: true })).challenge[1]!.inputs).toBe('QUJD');
  });

  it('다른 선수의 줄은 섞이지 않는다', async () => {
    const [a, b] = [await player('가'), await player('나')];
    await putRecord(b);
    await send(b, raceBody({ trackId: 'city' }));
    await putRecord(a, { trackId: 'city' });
    await send(a, raceBody());
    const mine = await getMyRecords(db, a);
    expect(mine.challenge.map((r) => r.trackId)).toEqual(['city']);
    expect(mine.race.map((r) => [r.trackId, r.races])).toEqual([['coast', 1]]);
  });

  it('레이스: 트랙마다 한 줄(트랙 이름순) — 최고 랩 판의 차·시간대·날씨·날짜와 판 수·우승·거리 합', async () => {
    const a = await player('가');
    const best = raceBody({ carId: 'bmw-m4-csl', timeOfDay: 'night', weather: 'rain', bestLapMs: 75000.5, won: true, distanceKm: 12.5 });
    await send(a, raceBody({ bestLapMs: 80000, distanceKm: 10 }));
    await send(a, best);
    await send(a, raceBody({ bestLapMs: null, distanceKm: 3.25 }));
    const city = raceBody({ trackId: 'city', bestLapMs: 90000, won: true, distanceKm: 7 });
    await send(a, city);
    expect((await getMyRecords(db, a)).race).toStrictEqual([
      { trackId: 'city', best: { lapMs: 90000, carId: 'mazda-rx7', timeOfDay: 'day', weather: 'clear', date: await finishedAt(city.id) }, races: 1, wins: 1, distanceKm: 7 },
      { trackId: 'coast', best: { lapMs: 75000.5, carId: 'bmw-m4-csl', timeOfDay: 'night', weather: 'rain', date: await finishedAt(best.id) }, races: 3, wins: 1, distanceKm: 25.75 },
    ]);
  });

  it('거리 합은 십진수로 더한다 — 0.1km 세 판이 정확히 0.3(부동소수 합 0.30000000000000004가 아니다)', async () => {
    const a = await player('가');
    for (let i = 0; i < 3; i++) await send(a, raceBody({ distanceKm: 0.1 }));
    expect((await getMyRecords(db, a)).race[0]!.distanceKm).toBe(0.3);
  });

  it('최고 랩이 같으면 먼저 끝난 판, 끝난 시각도 같으면 판 번호가 작은 판(응답이 늘 같다)', async () => {
    const a = await player('가');
    const later = raceBody({ id: '00000000-0000-4000-8000-000000000001', carId: 'mazda-rx7' });
    const earlier = raceBody({ id: '00000000-0000-4000-8000-000000000002', carId: 'bmw-m4-csl' });
    await send(a, later);
    await send(a, earlier);
    await db.query(`UPDATE race_results SET finished_at = now() - interval '1 hour' WHERE id = $1`, [earlier.id]);
    expect((await getMyRecords(db, a)).race[0]!.best!.carId).toBe('bmw-m4-csl');
    const tieB = raceBody({ id: 'ffffffff-0000-4000-8000-000000000000', trackId: 'city', carId: 'mazda-rx7' });
    const tieA = raceBody({ id: '0fffffff-0000-4000-8000-000000000000', trackId: 'city', carId: 'bmw-m4-csl' });
    await send(a, tieB);
    await send(a, tieA);
    await db.query(`UPDATE race_results SET finished_at = '2026-12-01T00:00:00Z' WHERE track_id = 'city'`);
    expect((await getMyRecords(db, a)).race.find((r) => r.trackId === 'city')!.best!.carId).toBe('bmw-m4-csl');
  });

  it('완주한 판이 없는 트랙은 최고가 없다(판 수·우승·거리는 센다)', async () => {
    const a = await player('가');
    await send(a, raceBody({ trackId: 'proving', bestLapMs: null, won: true, distanceKm: 1.5 }));
    await send(a, raceBody({ trackId: 'proving', bestLapMs: null, distanceKm: 2 }));
    expect((await getMyRecords(db, a)).race).toStrictEqual([{ trackId: 'proving', races: 2, wins: 1, distanceKm: 3.5 }]);
  });

  it('질의는 두 번뿐이고 함께 보낸다(줄·트랙 수와 상관없이 — N+1 없음)', async () => {
    const a = await player('가');
    for (const trackId of ['coast', 'city']) {
      await putRecord(a, { trackId });
      await putRecord(a, { trackId, surface: 'snow' });
      await send(a, raceBody({ trackId }));
      await send(a, raceBody({ trackId }));
    }
    let calls = 0;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const counted: Db = {
      query: async <T>(text: string, params?: readonly unknown[]) => {
        calls++;
        await gate;
        return db.query<T>(text, params);
      },
    };
    for (const inputs of [true, false]) {
      calls = 0;
      const pending = getMyRecords(counted, a, { inputs });
      expect(calls).toBe(2); // 첫 답을 기다리기 전에 둘 다 보냈다
      release();
      const mine = await pending;
      expect(calls).toBe(2);
      expect([mine.challenge.length, mine.race.length]).toEqual([4, 2]);
    }
  });
});

describe('「내 기록」 받기 한도(readMyRecords)', () => {
  it('선수당 한 시간 60번 — 61번째는 limited(묻지 않는다)', async () => {
    const a = await player('가');
    await putRecord(a);
    await fill('myRecords', String(a), LIMITS.myRecords.max - 1);
    expect(await readMyRecords(db, a, IP_A)).toMatchObject({ ok: true, value: { challenge: [{ inputs: 'QUJD' }] } }); // 예순째
    expect(await readMyRecords(db, a, IP_A)).toEqual({ ok: false, error: 'limited', retryAfterSec: LIMITS.myRecords.windowSec });
    // 랜딩(조작 기록 없이)도 같은 몫이다
    expect(await readMyRecords(db, a, IP_B, { inputs: false })).toEqual({ ok: false, error: 'limited', retryAfterSec: LIMITS.myRecords.windowSec });
  });

  it('접속 주소당 한 시간 600번 — 같은 주소의 다른 선수도 같은 몫을 쓴다(다른 주소는 따로)', async () => {
    const [a, b] = [await player('가'), await player('나')];
    await fill('myRecordsIp', IP_A, LIMITS.myRecordsIp.max - 1);
    expect(await readMyRecords(db, a, IP_A)).toMatchObject({ ok: true });
    expect(await readMyRecords(db, b, IP_A, { inputs: false })).toEqual({ ok: false, error: 'limited', retryAfterSec: LIMITS.myRecordsIp.windowSec });
    expect(await readMyRecords(db, b, IP_B)).toMatchObject({ ok: true });
  });

  it('주소 → 선수 순으로 센다 — 주소에서 막힌 요청은 선수 몫을 쓰지 않는다', async () => {
    const a = await player('가');
    await fill('myRecordsIp', IP_A, LIMITS.myRecordsIp.max);
    for (let i = 0; i < 3; i++) expect(await readMyRecords(db, a, IP_A)).toMatchObject({ ok: false, error: 'limited' });
    expect(await count(`SELECT count(*)::int AS n FROM limits WHERE kind = 'myRecords'`)).toBe(0);
  });
});

describe('레이스 판 저장(addRaceResult)', () => {
  it('맞는 판 → 한 줄(끝난 시각은 서버), 다음 「내 기록」에 바로 나온다', async () => {
    const a = await player('가');
    await send(a, raceBody({ won: true }));
    expect((await getMyRecords(db, a)).race).toMatchObject([{ trackId: 'coast', races: 1, wins: 1, distanceKm: 10 }]);
    expect(await count(`SELECT count(*)::int AS n FROM race_results WHERE finished_at > now() - interval '1 minute'`)).toBe(1);
  });

  it('같은 판(같은 id)을 다시 보내도 한 줄 — 두 번째도 ok(브라우저가 다시 보내지 않게)', async () => {
    const a = await player('가');
    const once = raceBody();
    await send(a, once);
    await send(a, once);
    expect(await count(`SELECT count(*)::int AS n FROM race_results`)).toBe(1);
  });

  it('다른 선수가 같은 id를 보내면 무시한다 — 첫 줄 그대로', async () => {
    const [a, b] = [await player('가'), await player('나')];
    const first = raceBody({ won: true });
    await send(a, first);
    await send(b, { ...first, trackId: 'city', won: false });
    expect(await db.query(`SELECT player_id, track_id, won FROM race_results`)).toEqual([{ player_id: a, track_id: 'coast', won: true }]);
    expect((await getMyRecords(db, b)).race).toEqual([]);
  });

  it('모양·범위가 틀린 몸통 → body, 줄은 없다', async () => {
    const a = await player('가');
    for (const bad of [null, 'race', [raceBody()], { ...raceBody(), bestLapMs: -1 }, { ...raceBody(), id: 'race-1' }, { ...raceBody(), trackId: 'monaco' }])
      expect(await addRaceResult(db, a, bad, IP_A), JSON.stringify(bad)).toEqual({ ok: false, error: 'body' });
    expect(await count(`SELECT count(*)::int AS n FROM race_results`)).toBe(0);
  });

  it('선수당 한 시간 100번 — 101번째는 limited(저장하지 않는다)', async () => {
    const a = await player('가');
    await fill('race', String(a), LIMITS.race.max);
    expect(await addRaceResult(db, a, raceBody(), IP_A)).toEqual({ ok: false, error: 'limited', retryAfterSec: LIMITS.race.windowSec });
    expect(await count(`SELECT count(*)::int AS n FROM race_results`)).toBe(0);
  });

  it('접속 주소당 한 시간 300번 — 같은 주소의 다른 선수도 같은 몫을 쓴다(다른 주소는 따로)', async () => {
    const [a, b] = [await player('가'), await player('나')];
    await fill('raceIp', IP_A, LIMITS.raceIp.max - 1);
    await send(a, raceBody()); // 삼백째
    expect(await addRaceResult(db, b, raceBody(), IP_A)).toEqual({ ok: false, error: 'limited', retryAfterSec: LIMITS.raceIp.windowSec });
    await send(b, raceBody(), IP_B);
  });

  it('한도를 몸통 검사보다 먼저, 주소 → 선수 순으로 센다 — 주소에서 막힌 요청은 선수 몫을 쓰지 않는다', async () => {
    const a = await player('가');
    await fill('raceIp', IP_A, LIMITS.raceIp.max);
    for (let i = 0; i < 3; i++) expect(await addRaceResult(db, a, 'race', IP_A)).toMatchObject({ ok: false, error: 'limited' });
    expect(await count(`SELECT count(*)::int AS n FROM limits WHERE kind = 'race'`)).toBe(0);
  });
});
