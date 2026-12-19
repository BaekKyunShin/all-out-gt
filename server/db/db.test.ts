import { neonConfig } from '@neondatabase/serverless';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { isUniqueViolation, neonDb } from './db';

/**
 * 배포 쪽 접점(Neon HTTP 드라이버)을 네트워크 없이 본다: 드라이버의 fetch를 가짜로 바꿔 Neon SQL 끝점의 답 모양
 * (열 이름·형 번호 + 글자 값 줄)을 돌려주고, 접점이 받는 값을 본다. PGlite 쪽은 schema.test.ts.
 */

const URL = 'postgresql://user:pw@ep-test-123456.ap-southeast-1.aws.neon.tech/neondb?sslmode=require';
const original = neonConfig.fetchFunction;
let sent: { query: string; params: unknown[] } | undefined;
let answer: { status: number; body: unknown };

beforeEach(() => {
  sent = undefined;
  neonConfig.fetchFunction = async (_url: string, init: { body: string }) => {
    sent = JSON.parse(init.body);
    return new Response(JSON.stringify(answer.body), { status: answer.status, headers: { 'content-type': 'application/json' } });
  };
});
afterEach(() => {
  neonConfig.fetchFunction = original;
});

describe('Neon 접점', () => {
  it('문장과 매개변수를 그대로 넘기고, 정수·배정밀도는 number로 받는다(BIGINT는 글자 — 그래서 count는 ::int로 받는다)', async () => {
    answer = {
      status: 200,
      body: {
        command: 'SELECT',
        rowCount: 1,
        rowAsArray: true,
        fields: [
          { name: 'id', dataTypeID: 23 }, // INT · SERIAL
          { name: 'assists', dataTypeID: 21 }, // SMALLINT
          { name: 'lap_ms', dataTypeID: 701 }, // DOUBLE PRECISION
          { name: 'big', dataTypeID: 20 }, // BIGINT(count(*) 그대로)
          { name: 'at', dataTypeID: 1184 }, // TIMESTAMPTZ
          { name: 'nick', dataTypeID: 25 },
        ],
        rows: [['7', '2', '61234.567890123', '5', '2026-12-12 09:00:00+00', '선수']],
      },
    };
    const rows = await neonDb(URL).query('SELECT $1::text, $2::int', ['coast', 2]);
    expect(sent).toMatchObject({ query: 'SELECT $1::text, $2::int', params: ['coast', '2'] });
    expect(rows).toEqual([{ id: 7, assists: 2, lap_ms: 61234.567890123, big: '5', at: new Date('2026-12-12T09:00:00Z'), nick: '선수' }]);
  });

  it('Postgres 오류는 코드를 싣고 온다(고유 키 위반 → isUniqueViolation)', async () => {
    answer = { status: 400, body: { message: 'duplicate key value violates unique constraint "players_nickname_key_key"', code: '23505' } };
    const err = await neonDb(URL).query('INSERT INTO players DEFAULT VALUES').catch((e: unknown) => e);
    expect(err).toMatchObject({ code: '23505' });
    expect(isUniqueViolation(err)).toBe(true);
  });
});

describe('isUniqueViolation', () => {
  it('23505만 참', () => {
    expect(isUniqueViolation({ code: '23505' })).toBe(true);
    expect(isUniqueViolation({ code: '23503' })).toBe(false);
    expect(isUniqueViolation(new Error('x'))).toBe(false);
    expect(isUniqueViolation(undefined)).toBe(false);
    expect(isUniqueViolation('23505')).toBe(false);
  });
});
