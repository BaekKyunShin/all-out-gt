import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach } from 'vitest';
import type { Surface } from '../src/data/challenge';
import type { Submission } from '../src/online/submission';
import type { RaceResult } from '../src/online/types';
import fixture from '../src/sim/race/lapFixture.json';
import type { AssistLevel } from '../src/sim/vehicle/assistLevels';
import { SIM_VERSION } from '../src/sim/version';
import type { Db } from './db/db';
import { memoryDb, type MemoryDb } from './db/memory';
import { SCHEMA } from './db/schema';
import type { LimitKind } from './limits';

/** 서버 시험이 같이 쓰는 도구 — 시험 파일만 가져온다(배포 함수·개발 서버는 닿지 않는다). */

/** SCHEMA의 표 전부 — 표가 늘어도 시험마다 비우기를 따로 고치지 않는다. */
const TABLES = [...SCHEMA.matchAll(/CREATE TABLE IF NOT EXISTS (\w+)/g)].map((m) => m[1]!).join(', ');

export interface TestDb {
  db: Db;
  /** 지난 횟수 기록을 직접 넣는다(한도 바로 앞까지 채워 두기 — scrypt·검증을 수십·수백 번 돌지 않게). */
  fill(kind: LimitKind, subject: string, n: number): Promise<unknown>;
  /** 정수 `n` 하나를 내는 문장의 값. */
  count(sql: string, params?: readonly unknown[]): Promise<number>;
}

/** PGlite 하나를 시험 파일 전체가 같이 쓰고 시험마다 모든 표를 비운다(번호도 처음부터). 시험 파일 맨 위에서 한 번 부른다(훅을 단다). */
export function useMemoryDb(): TestDb {
  let pg: MemoryDb | undefined;
  const db: Db = {
    query: <T>(text: string, params?: readonly unknown[]) => {
      if (!pg) throw new Error('useMemoryDb: DB는 beforeAll 뒤(시험 안)에서만 쓴다');
      return pg.query<T>(text, params);
    },
  };
  beforeAll(async () => {
    pg = await memoryDb();
  });
  afterAll(() => pg?.close());
  beforeEach(async () => {
    await db.query(`TRUNCATE ${TABLES} RESTART IDENTITY CASCADE`);
  });
  return {
    db,
    fill: (kind, subject, n) => db.query(`INSERT INTO limits (kind, subject) SELECT $1, $2 FROM generate_series(1, $3)`, [kind, subject, n]),
    count: async (sql, params = []) => (await db.query<{ n: number }>(sql, params))[0]!.n,
  };
}

/** 키보드로 낸 진짜 한 바퀴(고정본: 해안 · 911 GT3 RS(A) · 마른 노면 · 보조 0)를 올리는 몸통 — 바꿀 칸만 over로. */
export const fixtureSubmission = (over: Partial<Submission> = {}): Submission => ({
  trackId: fixture.trackId,
  surface: fixture.surface as Surface,
  carId: fixture.carId,
  assists: fixture.assists as AssistLevel,
  sim: SIM_VERSION,
  inputs: fixture.inputs,
  ...over,
});

/** 레이스 판 몸통(바꿀 칸만 — 판 번호는 매번 새로). */
export const raceBody = (over: Partial<RaceResult> = {}): RaceResult => ({
  id: randomUUID(),
  trackId: 'coast',
  carId: 'mazda-rx7',
  timeOfDay: 'day',
  weather: 'clear',
  bestLapMs: 80000,
  won: false,
  distanceKm: 10,
  ...over,
});
