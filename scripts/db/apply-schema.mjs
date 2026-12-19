// 배포 DB(Neon)에 스키마(server/db/schema.ts의 SCHEMA)를 적용한다 — 처음 올리기 전에 한 번(다시 돌려도 된다, 모두 IF NOT EXISTS).
// 이미 있는 표의 모양은 바꾸지 않는다 — 열을 바꾸면 ALTER를 따로 실행한다.
// 실행(메인 체크아웃): vercel env pull .vercel/.env.schema --environment=production --yes && node scripts/db/apply-schema.mjs .vercel/.env.schema
//   받는 파일은 이름이 .env.schema인 것뿐이다(다른 이름은 읽지도 지우지도 않는다 — .env.local 같은 파일을 잘못 넘겨도 지우지 않게).
//   읽자마자 지운다(그 뒤에 무엇이 실패하거나 Ctrl+C로 멈춰도 남지 않게). 그다음 DATABASE_URL로 SCHEMA를 문장마다 하나씩 실행하고
//   (Neon HTTP는 한 요청에 한 문장) 문장 수와 public 표 이름을 찍는다. 실패하면 까닭 한 줄과 함께 1로 끝난다 — 접속 문자열·비밀번호는
//   오류 문장에서도 가린다(server/db/url.ts).
// DATABASE_URL을 Vercel에서 Sensitive로 표시해 env pull로 못 받으면: node scripts/db/apply-schema.mjs --print → 출력을 Neon 콘솔 SQL Editor에 붙여 넣어 실행한다.
// 위에서 가져오는 것은 node: 모듈뿐이다. 서버 .ts 모듈은 파일을 지운 뒤에 불러온다(Node 24가 타입만 지우고 바로 읽는다 — 확장자를 붙인다).
import { readFileSync, unlinkSync } from 'node:fs';
import { basename } from 'node:path';

const FILE_NAME = '.env.schema';
const USAGE = `사용법: node scripts/db/apply-schema.mjs <vercel env pull로 받은 ${FILE_NAME}> | --print`;

/** 알고 있는 실패(까닭 한 줄로 알린다). */
class Failure extends Error {}

/** 받은 파일을 읽고 곧바로 지운다. 이름이 .env.schema가 아니면 읽지도 지우지도 않는다. */
function takeEnvFile(file) {
  if (basename(file) !== FILE_NAME) throw new Failure(`받을 파일 이름은 ${FILE_NAME}뿐이다(다른 파일은 읽지도 지우지도 않는다): ${file}`);
  try {
    return readFileSync(file, 'utf8');
  } catch (e) {
    throw new Failure(`파일을 읽지 못했다: ${e.code ?? e.message}`);
  } finally {
    try {
      unlinkSync(file);
    } catch (e) {
      // 읽기에 실패해도 지우기는 해 본다. 없으면(ENOENT) 그만이고, 남았으면 이 까닭이 앞의 것보다 먼저다(사람이 지워야 한다)
      if (e.code !== 'ENOENT') throw new Failure(`받은 파일을 지우지 못했다 — 직접 지운다: ${file} (${e.code ?? e.message})`);
    }
  }
}

async function apply(file) {
  let url;
  let redact = (message) => message;
  try {
    const text = takeEnvFile(file);
    const { redactDbUrl, validDbUrl } = await import('../../server/db/url.ts');
    redact = redactDbUrl;
    const { envValue, applySchema, publicTables } = await import('../../server/db/applySchema.ts');
    url = envValue(text, 'DATABASE_URL');
    if (!url)
      throw new Failure(
        'DATABASE_URL이 파일에 없거나 비었다 — Vercel에서 붙은 변수 이름이 정확히 DATABASE_URL인지 본다(통합이 접두사를 붙이기도 한다). Sensitive로 표시한 변수는 env pull로 받지 못한다: --print 출력을 Neon 콘솔 SQL Editor에 붙여 넣어 실행한다',
      );
    if (!validDbUrl(url)) throw new Failure('DATABASE_URL 형식이 틀렸다(postgresql://사용자:비밀번호@호스트/DB)');
    const { neonDb } = await import('../../server/db/db.ts');
    const { SCHEMA } = await import('../../server/db/schema.ts');
    const db = neonDb(url);
    const count = await applySchema(db, SCHEMA);
    const tables = await publicTables(db);
    console.log(`스키마 적용: 문장 ${count}개`);
    console.log(`public 표: ${tables.join(', ') || '(없음)'}`);
  } catch (e) {
    const why = e instanceof Failure ? e.message : `스키마 적용 실패: ${e instanceof Error ? e.message : String(e)}`;
    // 가리기 모듈을 불러오기 전의 실패에는 접속 문자열이 아직 없다(파일 내용을 읽기만 했다)
    console.error(redact(why, url).replace(/\s+/g, ' ').trim());
    process.exitCode = 1;
  }
}

const args = process.argv.slice(2);
if (args.length === 1 && args[0] === '--print') {
  const { SCHEMA } = await import('../../server/db/schema.ts');
  process.stdout.write(`${SCHEMA.trim()}\n`);
} else if (args.length === 1 && !args[0].startsWith('-')) await apply(args[0]);
else {
  console.error(USAGE);
  process.exitCode = 1;
}
