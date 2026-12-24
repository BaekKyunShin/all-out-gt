// Vercel 함수 묶기: `vercel build`가 만든 함수(.vercel/output/functions/api/<경로>.func)를 api/<경로>.ts의 한 파일 묶음(Vite SSR 빌드)으로 바꿔 끼운다.
// 실행: npm run build:vercel (= vercel build --prod --yes && node scripts/build/functions.mjs — CLAUDE.md 배포 절). 이 파일만 다시 돌려도 된다(같은 결과).
// 까닭: Vercel Node 빌더는 TS를 파일마다 JS로 옮기기만 하고 import를 묶지 않는다. 저장소는 "type": "module"이고 src·server는 확장자 없는 import와
//   JSON import(handlingMeta.json)를 써서, 그대로 올리면 Node ESM이 ERR_MODULE_NOT_FOUND로 함수를 띄우지 못한다(2026-12-12 확인).
// 모든 함수를 임시 폴더(.vercel/functions-staging-*)에 묶고, 함수마다 새 Node 프로세스로 불러 설정 없이(DATABASE_URL 없음) 500 server로 답하는지·
// PGlite(개발·시험 전용)가 없는지 본 뒤에야 한꺼번에 바꿔 끼운다. 하나라도 틀리면 아무것도 바꾸지 않고 0이 아닌 코드로 끝난다 — 그때는 올리지 않는다.
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const FUNCS = join(ROOT, '.vercel/output/functions/api');
/** 묶음 파일 이름 — .mjs라 함수 폴더에 package.json("type": "module")이 없어도 ESM으로 읽힌다. */
const ENTRY = 'index.mjs';
const PROBE_TIMEOUT_MS = 30_000;
/** 무료 요금제에서 CLI로 올리는 파일의 합계 상한(Vercel 문서 limits, 2026-12-24 확인 — 만든 결과물만 올릴 때도 같은지는 적혀 있지 않다). */
const UPLOAD_LIMIT_BYTES = 100_000_000;

/** 알고 있는 실패(까닭 한 줄로 알린다). */
class Failure extends Error {}

const names = async (dir, ext) =>
  (await readdir(dir).catch(() => []))
    .filter((f) => f.endsWith(ext))
    .map((f) => f.slice(0, -ext.length))
    .sort();

/** api/<경로>.ts → outDir/index.mjs(+ .map). 패키지(Neon 드라이버)까지 한 파일에 넣고 node: 모듈만 밖에 둔다. */
async function bundle(route, outDir) {
  await build({
    configFile: false,
    root: ROOT,
    publicDir: false,
    // .env 파일 값을 묶음에 굽지 않는다(배포 함수의 설정은 Vercel 환경 변수로만)
    envDir: false,
    logLevel: 'warn',
    build: {
      ssr: `api/${route}.ts`,
      outDir,
      emptyOutDir: true,
      target: 'node24',
      sourcemap: true,
      rolldownOptions: {
        output: {
          format: 'es',
          // 주석과 공백만 뺀다(이름·식은 그대로 — 서버가 브라우저와 비트까지 같은 랩을 내야 한다)
          minify: { compress: false, mangle: false, codegen: { removeWhitespace: true } },
          entryFileNames: ENTRY,
          codeSplitting: false,
          // 소스 맵의 파일 경로는 저장소 기준(이 컴퓨터의 절대 경로를 남기지 않는다)
          // 소스 본문은 싣지 않는다: 오류 자리는 파일 이름과 줄만으로 찾고, 함수마다 0.6MB씩 올리는 양이 준다
          sourcemapExcludeSources: true,
          sourcemapPathTransform: (source, mapPath) => relative(ROOT, resolve(dirname(mapPath), source)),
        },
      },
    },
    ssr: { target: 'node', noExternal: true },
  });
  const files = (await readdir(outDir)).sort();
  if (files.join() !== [ENTRY, `${ENTRY}.map`].join()) throw new Failure(`${route}: 묶음이 한 파일이 아니다(${files.join(', ')})`);
}

/**
 * 묶음에 PGlite가 들었는가 — 소스 맵의 원본 목록(묶인 모듈: 패키지 · server/db/memory.ts)과 코드의 표식(패키지 경로 — import나 묶인 모듈의
 * 구역 주석 · PGlite가 읽는 pglite.wasm/pglite.data)으로 본다. 우리 주석 속 낱말(「PGlite」)은 보지 않는다(2026-12-12: server/devEntry.ts를
 * 같은 설정으로 묶어 소스 맵 · 코드 표식 둘 다 잡히는 것을 확인했다).
 */
function hasPGlite(code, map) {
  const sources = JSON.parse(map).sources;
  return (
    sources.some((s) => s.includes('electric-sql/pglite') || s.endsWith('server/db/memory.ts')) ||
    /electric-sql\/pglite|\bpglite\.(?:wasm|data)\b/.test(code)
  );
}

/** 새 프로세스(환경 변수는 PATH만)로 불러 설정 없이 500 server로 답하는가 — 모듈을 끝까지 불러 올 수 있다는 뜻이다. */
function probe(route, file) {
  const script = `
const mod = await import(process.argv[1]);
const res = await mod.default.fetch(new Request(process.argv[2]));
process.stdout.write(res.status + ' ' + (await res.text()));
`;
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', script, pathToFileURL(file).href, `https://all-out-gt.vercel.app/api/${route}`], {
    env: { PATH: process.env.PATH },
    encoding: 'utf8',
    timeout: PROBE_TIMEOUT_MS,
  });
  const answer = r.stdout?.trim() ?? '';
  if (r.error) throw new Failure(`${route}: 불러 부르기 실패 — ${r.error.message}`);
  if (r.status !== 0 || answer !== '500 {"error":"server"}') throw new Failure(`${route}: 불러 부르기 실패 — ${answer || r.stderr.trim().split('\n')[0]}`);
}

/** 폴더 안 모든 파일의 바이트 합. */
async function sizeOf(dir) {
  const files = (await readdir(dir, { recursive: true, withFileTypes: true })).filter((f) => f.isFile());
  const sizes = await Promise.all(files.map(async (f) => (await stat(join(f.parentPath, f.name))).size));
  return sizes.reduce((sum, n) => sum + n, 0);
}

async function main() {
  const routes = await names(join(ROOT, 'api'), '.ts');
  const built = await names(FUNCS, '.func');
  if (!routes.length) throw new Failure('api/에 함수가 없다');
  if (routes.join() !== built.join())
    throw new Failure(`api/(${routes.join(', ')})와 vercel build 결과(${built.join(', ') || '없음'})가 다르다 — npm run build:vercel로 처음부터`);

  // 바꿔 끼울 때 rename이 되도록 같은 디스크(.vercel/ 안, 올리는 .vercel/output 밖)에 둔다
  const staging = await mkdtemp(join(ROOT, '.vercel', 'functions-staging-'));
  try {
    for (const route of routes) {
      const out = join(staging, `${route}.build`);
      await bundle(route, out);
      const staged = join(staging, `${route}.func`);
      await mkdir(staged);
      await rename(join(out, ENTRY), join(staged, ENTRY));
      await rename(join(out, `${ENTRY}.map`), join(staged, `${ENTRY}.map`));
      // Vercel이 정한 실행 설정(런타임·아키텍처·launcher 등)은 그대로 두고 진입 파일만 바꾼다
      const config = JSON.parse(await readFile(join(FUNCS, `${route}.func`, '.vc-config.json'), 'utf8'));
      await writeFile(join(staged, '.vc-config.json'), `${JSON.stringify({ ...config, handler: ENTRY }, null, 2)}\n`);
      const code = await readFile(join(staged, ENTRY), 'utf8');
      if (hasPGlite(code, await readFile(join(staged, `${ENTRY}.map`), 'utf8'))) throw new Failure(`${route}: 묶음에 PGlite가 들어 있다`);
      probe(route, join(staged, ENTRY));
    }
    // 모두 통과한 뒤에야 바꿔 끼운다(함수 폴더 하나씩 rename — 쓰다 만 폴더가 남지 않는다)
    for (const route of routes) {
      const func = join(FUNCS, `${route}.func`);
      await rename(func, join(staging, `${route}.old`));
      await rename(join(staging, `${route}.func`), func);
    }
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
  for (const route of routes) {
    const kb = ((await stat(join(FUNCS, `${route}.func`, ENTRY))).size / 1024).toFixed(0);
    console.log(`[functions] api/${route} → ${ENTRY} ${kb} KB, 설정 없이 500 server ✓`);
  }
  const bytes = await sizeOf(join(ROOT, '.vercel/output'));
  console.log(`[functions] 올릴 결과물 ${(bytes / 1e6).toFixed(1)}MB (무료 요금제 상한 ${UPLOAD_LIMIT_BYTES / 1e6}MB)`);
  if (bytes > UPLOAD_LIMIT_BYTES) console.warn('[functions] 주의: 상한을 넘어 올리기가 실패할 수 있다 — 줄이거나, 미리보기 배포로 먼저 확인한다');
}

main().catch((e) => {
  console.error(`[functions] ${e instanceof Failure ? e.message : (e?.stack ?? e)}`);
  process.exitCode = 1;
});
