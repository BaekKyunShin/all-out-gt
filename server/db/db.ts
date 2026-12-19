import { neon } from '@neondatabase/serverless';

/**
 * DB 접점 하나: 배포는 Neon(HTTP), 개발·시험은 PGlite(memory.ts — 배포 함수는 가져오지 않는다).
 * - 한 문장 = 한 원자 작업. Neon HTTP에는 대화형 트랜잭션이 없으니 여러 단계는 CTE 한 문장으로 쓴다.
 * - 값은 늘 `$1`·`$2` 매개변수로만 넘긴다(문장에 이어 붙이지 않는다).
 * - 돌아오는 값(두 드라이버 공통): INT·SERIAL·SMALLINT·DOUBLE PRECISION → number, TIMESTAMPTZ → Date, TEXT → string.
 *   BIGINT만 갈린다(Neon은 글자, PGlite는 number) → `count(*)`처럼 BIGINT가 나오는 값은 `::int`로 바꿔 받는다.
 *   Neon은 형 변환을 따로 설정하지 않았다(드라이버 기본값이 위와 같다 — db.test.ts).
 */
export interface Db {
  query<T = Record<string, unknown>>(text: string, params?: readonly unknown[]): Promise<T[]>;
}

export function neonDb(url: string): Db {
  const sql = neon(url);
  return { query: async <T>(text: string, params: readonly unknown[] = []) => (await sql.query(text, [...params])) as T[] };
}

/** 고유 키 위반(같은 닉네임 등). 두 드라이버 다 Postgres 오류 코드를 오류의 `code`에 싣는다. */
export const isUniqueViolation = (e: unknown): boolean => typeof e === 'object' && e !== null && (e as { code?: unknown }).code === '23505';
