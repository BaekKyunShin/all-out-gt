// Vercel 함수 묶기: `vercel build`가 만든 함수(.vercel/output/functions/api/<경로>.func)를 api/<경로>.ts의 한 파일 묶음(Vite SSR 빌드)으로 바꿔 끼운다.
// 실행(CLAUDE.md 배포 절 — vercel build와 vercel deploy 사이): node scripts/build/functions.mjs
// 까닭: Vercel Node 빌더는 TS를 파일마다 JS로 옮기기만 하고 import를 묶지 않는다. 저장소는 "type": "module"이고 src·server는 확장자 없는 import와
//   JSON import(handlingMeta.json)를 써서, 그대로 올리면 Node ESM이 ERR_MODULE_NOT_FOUND로 함수를 띄우지 못한다(2026-12-12 확인).
// 묶은 뒤 함수마다 새 Node 프로세스로 불러 설정 없이(DATABASE_URL 없음) 500 server로 답하는지 보고, PGlite(개발·시험 전용)가 끼지 않았는지 본다.
// 하나라도 틀리면 0이 아닌 코드로 끝난다 — 그때는 올리지 않는다.
import { spawnSync } from 'node:child_process';
import { cp, mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const FUNCS = join(ROOT, '.vercel/output/functions/api');
/** 묶음 파일 이름 — .mjs라 함수 폴더에 package.json("type": "module")이 없어도 ESM으로 읽힌다. */
const ENTRY = 'index.mjs';

function fail(message) {
  console.error(`[functions] ${message}`);
  process.exit(1);
}

const names = async (dir, ext) =>
  (await readdir(dir).catch(() => []))
    .filter((f) => f.endsWith(ext))
    .map((f) => f.slice(0, -ext.length))
    .sort();

const routes = await names(join(ROOT, 'api'), '.ts');
const built = await names(FUNCS, '.func');
if (!routes.length) fail('api/에 함수가 없다');
if (routes.join() !== built.join())
  fail(`api/(${routes.join(', ')})와 vercel build 결과(${built.join(', ') || '없음'})가 다르다 — 먼저 vercel build --prod --yes`);

const tmp = await mkdtemp(join(tmpdir(), 'aog-functions-'));
try {
  for (const route of routes) {
    const out = join(tmp, route);
    await build({
      configFile: false,
      root: ROOT,
      publicDir: false,
      logLevel: 'warn',
      build: {
        ssr: `api/${route}.ts`,
        outDir: out,
        emptyOutDir: true,
        target: 'node24',
        minify: false,
        sourcemap: true,
        rolldownOptions: {
          output: {
            format: 'es',
            entryFileNames: ENTRY,
            codeSplitting: false,
            // 소스 맵의 파일 경로는 저장소 기준(임시 폴더 밖으로 올라가는 이 컴퓨터의 절대 경로를 남기지 않는다)
            sourcemapPathTransform: (source, mapPath) => relative(ROOT, resolve(dirname(mapPath), source)),
          },
        },
      },
      // 패키지(Neon 드라이버)까지 한 파일에 넣는다. Node 기본 모듈(node:crypto 등)만 밖에 둔다.
      ssr: { target: 'node', noExternal: true },
    });
    const files = (await readdir(out)).sort();
    if (files.join() !== [ENTRY, `${ENTRY}.map`].join()) fail(`${route}: 묶음이 한 파일이 아니다(${files.join(', ')})`);
    // Vercel이 정한 실행 설정(런타임·아키텍처·launcher 등)은 그대로 두고 진입 파일만 바꾼다
    const func = join(FUNCS, `${route}.func`);
    const config = JSON.parse(await readFile(join(func, '.vc-config.json'), 'utf8'));
    await rm(func, { recursive: true, force: true });
    await mkdir(func);
    await cp(out, func, { recursive: true });
    await writeFile(join(func, '.vc-config.json'), `${JSON.stringify({ ...config, handler: ENTRY }, null, 2)}\n`);
  }
} finally {
  await rm(tmp, { recursive: true, force: true });
}

// 확인: 새 프로세스(환경 변수는 PATH만)로 불러 설정 없이 500 server로 답하는가 — 모듈을 끝까지 불러 올 수 있다는 뜻이다
const probe = `
const mod = await import(process.argv[1]);
const res = await mod.default.fetch(new Request(process.argv[2]));
process.stdout.write(res.status + ' ' + (await res.text()));
`;
for (const route of routes) {
  const file = join(FUNCS, `${route}.func`, ENTRY);
  const code = await readFile(file, 'utf8');
  if (/pglite/i.test(code)) fail(`${route}: 묶음에 PGlite가 들어 있다`);
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', probe, pathToFileURL(file).href, `https://all-out-gt.vercel.app/api/${route}`], {
    env: { PATH: process.env.PATH },
    encoding: 'utf8',
  });
  const answer = r.stdout.trim();
  if (r.status !== 0 || answer !== '500 {"error":"server"}') fail(`${route}: 불러 부르기 실패 — ${answer || r.stderr.trim().split('\n')[0]}`);
  const kb = ((await stat(file)).size / 1024).toFixed(0);
  console.log(`[functions] api/${route} → ${ENTRY} ${kb} KB, 설정 없이 500 server ✓`);
}
