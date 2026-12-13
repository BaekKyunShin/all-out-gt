import type { Db } from './db';

/**
 * 배포 DB(Neon)에 스키마 적용 — scripts/db/apply-schema.mjs가 쓴다. Node가 이 파일을 타입만 지우고 바로 읽으므로 값 import를 두지 않는다
 * (확장자 없는 상대 import는 Node ESM이 못 찾는다 — 타입 import는 지워져서 괜찮다). SCHEMA는 스크립트가 넘긴다.
 */

/**
 * SCHEMA를 문장으로 나눈다: `;`로 가르고 앞뒤 공백을 지우며 빈 것은 버린다. Neon HTTP는 한 요청에 한 문장만 받는다.
 * 따옴표 속 `;`는 모르므로 SCHEMA에 그런 문장을 두지 않는다(applySchema.test.ts가 문장마다 CREATE로 시작하는지 본다).
 */
export function schemaStatements(sql: string): string[] {
  return sql
    .split(';')
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

/** 문장을 순서대로 하나씩 실행하고(실패하면 그 오류로 멈춘다) 실행한 문장 수를 돌려준다. SCHEMA는 IF NOT EXISTS라 다시 돌려도 된다. */
export async function applySchema(db: Db, sql: string): Promise<number> {
  const statements = schemaStatements(sql);
  for (const s of statements) await db.query(s);
  return statements.length;
}

/** public 스키마의 표 이름(가나다순) — 적용 뒤 확인용. */
export async function publicTables(db: Db): Promise<string[]> {
  const rows = await db.query<{ table_name: string }>(
    `SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' ORDER BY table_name`,
  );
  return rows.map((r) => r.table_name);
}

/**
 * dotenv 파일(`vercel env pull`이 쓰는 `KEY="value"` 꼴)에서 key의 값. 없으면 undefined(같은 키가 여러 번이면 뒤의 값 — dotenv와 같다).
 * - 빈 줄 · `#` 주석 줄은 건너뛰고, 줄 앞의 `export `와 `=` 앞뒤 공백은 무시한다.
 * - 큰따옴표 값: `\n` `\r` `\t` `\"` `\\`를 푼다(그 밖의 `\x`는 그대로). 닫는 따옴표가 없으면 값으로 치지 않는다.
 * - 작은따옴표 값: 그대로. 따옴표 없는 값: 첫 `=` 뒤 전부(`=` 포함)에서 공백 뒤 `#` 주석을 빼고 앞뒤 공백을 지운다.
 */
export function envValue(text: string, key: string): string | undefined {
  let found: string | undefined;
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_.-]*)\s*=\s*(.*)$/.exec(line);
    if (!m || m[1] !== key) continue;
    found = parseValue(m[2]!);
  }
  return found;
}

const ESCAPES: Readonly<Record<string, string>> = { n: '\n', r: '\r', t: '\t', '"': '"', '\\': '\\' };

function parseValue(raw: string): string | undefined {
  if (raw.startsWith('"')) {
    let out = '';
    for (let i = 1; i < raw.length; i++) {
      const c = raw[i]!;
      if (c === '"') return out;
      if (c === '\\' && i + 1 < raw.length) {
        const next = raw[++i]!;
        out += ESCAPES[next] ?? `\\${next}`;
      } else out += c;
    }
    return undefined;
  }
  if (raw.startsWith("'")) {
    const end = raw.indexOf("'", 1);
    return end < 0 ? undefined : raw.slice(1, end);
  }
  return raw.replace(/\s+#.*$/, '').trim();
}
