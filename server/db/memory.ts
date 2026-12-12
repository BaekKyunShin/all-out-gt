import { PGlite } from '@electric-sql/pglite';
import type { Db } from './db';
import { SCHEMA } from './schema';

/** 개발·시험 전용 PGlite 접점 — 배포 함수는 가져오지 않는다. */
export interface MemoryDb extends Db {
  close(): Promise<void>;
}

/** 폴더를 주면 그 폴더에 남기고(개발 서버 — 다시 켜도 계정 유지), 없으면 메모리에만(시험·미리보기). 열 때마다 표를 만든다(있으면 그대로). */
export async function memoryDb(dataDir?: string): Promise<MemoryDb> {
  const pg = new PGlite(dataDir);
  await pg.exec(SCHEMA);
  return {
    query: async <T>(text: string, params: readonly unknown[] = []) => (await pg.query<T>(text, [...params])).rows,
    close: () => pg.close(),
  };
}
