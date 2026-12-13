// 배포 DB(Neon)에 스키마(server/db/schema.ts의 SCHEMA)를 적용한다 — 처음 올리기 전에 한 번(다시 돌려도 된다, 모두 IF NOT EXISTS).
// 실행(메인 체크아웃): vercel env pull .vercel/.env.schema --environment=production --yes && node scripts/db/apply-schema.mjs .vercel/.env.schema
//   받은 파일의 DATABASE_URL로 SCHEMA를 문장마다 하나씩 실행하고(Neon HTTP는 한 요청에 한 문장) 문장 수와 public 표 이름을 찍는다.
//   받은 파일은 성공·실패와 상관없이 지운다. 실패하면 까닭 한 줄과 함께 1로 끝난다 — 접속 문자열·비밀번호는 오류 문장에서도 가린다(server/db/url.ts).
// DATABASE_URL을 Vercel에서 Sensitive로 표시해 env pull로 못 받으면: node scripts/db/apply-schema.mjs --print → 출력을 Neon 콘솔 SQL Editor에 붙여 넣어 실행한다.
// .ts 모듈은 Node(24)가 타입만 지우고 바로 읽는다 — 그래서 확장자를 붙여 가져온다(가져오는 모듈도 값 import는 확장자 있는 것만).
import { readFile, unlink } from 'node:fs/promises';
import { applySchema, envValue, publicTables } from '../../server/db/applySchema.ts';
import { neonDb } from '../../server/db/db.ts';
import { SCHEMA } from '../../server/db/schema.ts';
import { redactDbUrl, validDbUrl } from '../../server/db/url.ts';

const USAGE = '사용법: node scripts/db/apply-schema.mjs <vercel env pull로 받은 파일> | --print';

/** 알고 있는 실패(까닭 한 줄로 알린다). */
class Failure extends Error {}

/** 화면에 낼 한 줄: 접속 문자열·비밀번호를 가리고 줄바꿈을 접는다. */
const oneLine = (message, url) => redactDbUrl(message, url).replace(/\s+/g, ' ').trim();

async function apply(file) {
  let url;
  try {
    const text = await readFile(file, 'utf8').catch((e) => {
      throw new Failure(`파일을 읽지 못했다: ${e.code ?? e.message}`);
    });
    url = envValue(text, 'DATABASE_URL');
    if (!url)
      throw new Failure(
        'DATABASE_URL이 파일에 없거나 비었다 — Vercel에서 Sensitive로 표시한 변수는 env pull로 받지 못한다: --print 출력을 Neon 콘솔 SQL Editor에 붙여 넣어 실행한다',
      );
    if (!validDbUrl(url)) throw new Failure('DATABASE_URL 형식이 틀렸다(postgresql://사용자:비밀번호@호스트/DB)');
    const db = neonDb(url);
    const count = await applySchema(db, SCHEMA);
    const tables = await publicTables(db);
    console.log(`스키마 적용: 문장 ${count}개`);
    console.log(`public 표: ${tables.join(', ') || '(없음)'}`);
  } catch (e) {
    const why = e instanceof Failure ? e.message : `스키마 적용 실패: ${e instanceof Error ? e.message : String(e)}`;
    console.error(oneLine(why, url));
    process.exitCode = 1;
  } finally {
    await unlink(file).catch((e) => {
      if (e.code === 'ENOENT') return;
      console.error(oneLine(`받은 파일을 지우지 못했다 — 직접 지운다: ${file} (${e.code ?? e.message})`, url));
      process.exitCode = 1;
    });
  }
}

const args = process.argv.slice(2);
if (args.length === 1 && args[0] === '--print') process.stdout.write(`${SCHEMA.trim()}\n`);
else if (args.length === 1 && !args[0].startsWith('-')) await apply(args[0]);
else {
  console.error(USAGE);
  process.exitCode = 1;
}
