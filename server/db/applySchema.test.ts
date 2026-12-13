import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { applySchema, envValue, publicTables, schemaStatements } from './applySchema';
import type { Db } from './db';
import { SCHEMA } from './schema';

/**
 * 배포 DB에 스키마 적용(scripts/db/apply-schema.mjs가 쓰는 규칙). Neon HTTP는 한 요청에 한 문장이라 SCHEMA를 문장마다 나눠 실행한다.
 * 빈 PGlite(memoryDb는 열 때 이미 SCHEMA를 적용하므로 쓰지 않는다)를 매개변수 질의 접점으로 감싸 — Neon처럼 한 번에 한 문장만 — 확인한다.
 */

let pg: PGlite;
let db: Db;
beforeAll(async () => {
  pg = new PGlite();
  db = { query: async <T>(text: string, params: readonly unknown[] = []) => (await pg.query<T>(text, [...params])).rows };
});
afterAll(() => pg.close());

const names = (re: RegExp): string[] => [...SCHEMA.matchAll(re)].map((m) => m[1]!).sort();

describe('schemaStatements', () => {
  it('; 로 나누고 앞뒤 공백을 지우며 빈 문장은 버린다', () => {
    expect(schemaStatements('\n  CREATE TABLE a (x INT);\n;  \nCREATE INDEX b ON a(x)  ;\n')).toEqual(['CREATE TABLE a (x INT)', 'CREATE INDEX b ON a(x)']);
    expect(schemaStatements('  \n ; ')).toEqual([]);
  });

  it('SCHEMA의 문장은 모두 CREATE로 시작하고 CREATE 수와 같다(따옴표 속 ; 같은 것이 문장을 가르지 않는다)', () => {
    const statements = schemaStatements(SCHEMA);
    expect(statements.length).toBe(SCHEMA.match(/\bCREATE\b/g)!.length);
    for (const s of statements) expect(s).toMatch(/^CREATE (TABLE|INDEX) IF NOT EXISTS \w+ /);
  });
});

describe('applySchema', () => {
  it('문장마다 질의 하나씩, 순서대로, 매개변수 없이 실행하고 문장 수를 돌려준다', async () => {
    const seen: { text: string; params: readonly unknown[] | undefined }[] = [];
    const spy: Db = {
      query: async (text, params) => {
        seen.push({ text, params });
        return [];
      },
    };
    expect(await applySchema(spy, 'CREATE TABLE a (x INT); CREATE INDEX b ON a(x);')).toBe(2);
    expect(seen).toEqual([
      { text: 'CREATE TABLE a (x INT)', params: undefined },
      { text: 'CREATE INDEX b ON a(x)', params: undefined },
    ]);
  });

  it('한 문장이 실패하면 그 오류로 멈춘다(뒤 문장은 실행하지 않는다)', async () => {
    const seen: string[] = [];
    const broken: Db = {
      query: async (text) => {
        seen.push(text);
        if (text.startsWith('CREATE INDEX')) throw new Error('relation "a" does not exist');
        return [];
      },
    };
    await expect(applySchema(broken, 'CREATE TABLE a (x INT); CREATE INDEX b ON a(x); CREATE TABLE c (y INT)')).rejects.toThrow('does not exist');
    expect(seen).toHaveLength(2);
  });

  it('빈 DB에 SCHEMA를 적용하면 네 표와 모든 인덱스가 생기고, 다시 적용해도 그대로다', async () => {
    expect(await publicTables(db)).toEqual([]);
    const count = schemaStatements(SCHEMA).length;
    expect(await applySchema(db, SCHEMA)).toBe(count);
    expect(await applySchema(db, SCHEMA)).toBe(count);

    const tables = names(/CREATE TABLE IF NOT EXISTS (\w+)/g);
    expect(tables).toEqual(['limits', 'players', 'records', 'sessions']);
    expect(await publicTables(db)).toEqual(tables);

    const indexes = names(/CREATE INDEX IF NOT EXISTS (\w+)/g);
    expect(indexes).toEqual(['limits_at', 'limits_lookup', 'records_board', 'sessions_player']);
    const made = (await db.query<{ indexname: string }>(`SELECT indexname FROM pg_indexes WHERE schemaname = 'public'`)).map((r) => r.indexname);
    expect(made).toEqual(expect.arrayContaining(indexes));
    // 기본 키 · 고유 제약의 인덱스도(닉네임 중복 검사 키)
    expect(made).toEqual(expect.arrayContaining(['players_pkey', 'players_nickname_key_key', 'sessions_pkey', 'records_pkey']));
  });
});

describe('envValue — `vercel env pull`이 쓰는 dotenv 파일에서 값 하나', () => {
  const FILE = [
    '# Created by Vercel CLI',
    'DATABASE_URL_UNPOOLED="postgresql://other:x@h/db"',
    'DATABASE_URL="postgresql://user:pw-secret@ep-x.neon.tech/neondb?sslmode=require"',
    '',
    '   # 들여 쓴 주석',
    'LIMIT_SALT="a\\"b\\\\c\\nd"',
    'PLAIN=a=b=c',
    "SINGLE='x \\n y'",
    'SPACED = " v "',
    'export EXPORTED=e',
    'COMMENTED=v # 끝 주석',
    'EMPTY=',
    'EMPTY_QUOTED=""',
  ].join('\n');

  it('큰따옴표 값(뒤에 같은 이름으로 시작하는 다른 키가 있어도 정확한 이름만)', () => {
    expect(envValue(FILE, 'DATABASE_URL')).toBe('postgresql://user:pw-secret@ep-x.neon.tech/neondb?sslmode=require');
    expect(envValue(FILE, 'DATABASE_URL_UNPOOLED')).toBe('postgresql://other:x@h/db');
  });

  it('큰따옴표 안의 \\" · \\\\ · \\n은 풀고, 작은따옴표 안은 그대로', () => {
    expect(envValue(FILE, 'LIMIT_SALT')).toBe('a"b\\c\nd');
    expect(envValue(FILE, 'SINGLE')).toBe('x \\n y');
  });

  it('따옴표 없는 값: 첫 = 뒤 전부(= 포함), 앞뒤 공백·공백 뒤 # 주석은 뺀다. export 꼴도', () => {
    expect(envValue(FILE, 'PLAIN')).toBe('a=b=c');
    expect(envValue(FILE, 'SPACED')).toBe(' v ');
    expect(envValue(FILE, 'EXPORTED')).toBe('e');
    expect(envValue(FILE, 'COMMENTED')).toBe('v');
  });

  it('빈 값은 빈 문자열, 없는 키 · 주석 속 키는 undefined', () => {
    expect(envValue(FILE, 'EMPTY')).toBe('');
    expect(envValue(FILE, 'EMPTY_QUOTED')).toBe('');
    expect(envValue(FILE, 'NOPE')).toBeUndefined();
    expect(envValue('# DATABASE_URL="x"', 'DATABASE_URL')).toBeUndefined();
    expect(envValue('', 'DATABASE_URL')).toBeUndefined();
  });

  it('CRLF 줄 끝 · 같은 키가 두 번이면 뒤의 값(dotenv와 같다)', () => {
    expect(envValue('A="1"\r\nB=2\r\n', 'A')).toBe('1');
    expect(envValue('A="1"\r\nB=2\r\n', 'B')).toBe('2');
    expect(envValue('A=1\nA=2', 'A')).toBe('2');
  });

  it('닫히지 않은 큰따옴표는 값으로 치지 않는다', () => {
    expect(envValue('DATABASE_URL="postgresql://u:p@h/db', 'DATABASE_URL')).toBeUndefined();
  });
});
