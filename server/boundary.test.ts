import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

/**
 * 서버 코드(server/ · api/)는 브라우저 번들에 들어가면 안 된다: 서버 전용 모듈(node:crypto · DB 드라이버)과 비밀을 다룬다.
 * 브라우저 쪽(src · lab · site)의 타입 검사는 node 타입 없이 돌아(tsconfig.json) 서버 코드를 가져와도 잡히지 않을 수 있으니 import 경로로 막는다.
 * 거꾸로 서버는 src의 공용 규칙(닉네임·조작 기록 검사·시뮬레이션)을 가져다 쓴다.
 * 배포 함수(api/)는 Neon 드라이버로만 DB에 닿는다 — 개발·시험용 PGlite(server/db/memory.ts)는 묶음(scripts/build/functions.mjs)에 끼면 안 된다.
 * 개발용 방 서버(server/devRoom.ts)와 그 소켓 패키지 ws도 마찬가지다: 배포에서는 Cloudflare 방 서버가 하고, 브라우저에는 WebSocket이 있다.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** 개발·시험에서만 쓰는 서버 파일(개발 전용 소금 · 비밀값도 여기 있다). */
const DEV_ONLY = ['db/memory.ts', 'devApi.ts', 'devEntry.ts', 'devRoom.ts', 'roomBots.ts'].map((f) => join('server', ...f.split('/')));

/** 방 규칙(src/online/room)이 기대는 그 밖의 파일: 글자 · 바이트 · 셈뿐이다. 여기 없는 것이 끼면 게임 코드가 방 서버에 딸려 간다. */
const ROOM_HELPERS = ['core/base64.ts', 'core/math.ts', 'online/bannedWords.ts', 'online/json.ts', 'online/nickname.ts', 'sim/math/detMath.ts', 'sim/race/ghostCodec.ts']
  .map((f) => join('src', ...f.split('/')));

/** 소켓 패키지 ws(ws/wrapper.mjs 같은 하위 경로 포함). */
const isWs = (name: string): boolean => name === 'ws' || name.startsWith('ws/');

/** dir 아래(하위 폴더까지) 소스 파일 전부 — 시험 파일 포함. */
const sources = (dir: string): string[] =>
  readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile() && /\.(ts|tsx|js|mjs)$/.test(e.name))
    .map((e) => join(e.parentPath, e.name));

/** 상대 경로 import를 파일로 푼다(확장자 없는 꼴 · 폴더의 index). 못 풀면 undefined. */
function resolveLocal(from: string, spec: string): string | undefined {
  const base = resolve(dirname(from), spec);
  for (const p of [base, `${base}.ts`, `${base}.tsx`, join(base, 'index.ts')]) if (existsSync(p) && statSync(p).isFile()) return p;
  return undefined;
}

const asIs = (file: string): string => readFileSync(file, 'utf8');
/** 타입과 주석을 뺀 소스 = 묶음에 들어가는 것. */
const withoutTypes = (file: string): string =>
  ts.transpileModule(asIs(file), { compilerOptions: { target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext, verbatimModuleSyntax: true, removeComments: true } }).outputText;

/** 진입 파일들에서 상대 import를 따라가 닿는 모든 파일과 가져오는 패키지(동적 import 포함). 타입만 가져온 것도 센다 — 빼려면 read에 withoutTypes. */
function reach(entries: readonly string[], read = asIs): { files: Set<string>; packages: Set<string>; unresolved: string[] } {
  const files = new Set<string>();
  const packages = new Set<string>();
  const unresolved: string[] = [];
  const todo = [...entries];
  for (let file = todo.pop(); file !== undefined; file = todo.pop()) {
    if (files.has(file)) continue;
    files.add(file);
    if (!/\.(ts|tsx|js|mjs)$/.test(file)) continue; // JSON 등은 따라가지 않는다
    for (const { fileName } of ts.preProcessFile(read(file), true, true).importedFiles) {
      if (!fileName.startsWith('.')) {
        packages.add(fileName);
        continue;
      }
      const next = resolveLocal(file, fileName);
      if (next) todo.push(next);
      else unresolved.push(`${relative(ROOT, file)} → ${fileName}`);
    }
  }
  return { files, packages, unresolved };
}

describe('서버 경계', () => {
  it('Vercel 함수(api/)는 개발·시험 전용 PGlite와 방 서버(ws)에 닿지 않는다 — 함수 묶음에 PGlite(수 MB)가 실리지 않게', () => {
    const entries = [...sources(join(ROOT, 'api'))];
    expect(entries.length).toBeGreaterThan(0);
    const { files, packages, unresolved } = reach(entries);
    expect(unresolved).toEqual([]);
    for (const f of DEV_ONLY) expect(existsSync(join(ROOT, f)), f).toBe(true); // 이름을 바꾸면 여기도 고친다
    expect([...files].map((f) => relative(ROOT, f)).filter((f) => DEV_ONLY.includes(f))).toEqual([]);
    expect([...packages].filter((p) => p.startsWith('@electric-sql/') || isWs(p))).toEqual([]);
    // 함수가 쓰는 패키지는 Neon 드라이버와 Node 기본 모듈뿐이다(그 밖의 것이 끼면 묶음이 커지거나 브라우저 전용 코드를 부른다)
    expect([...packages].filter((p) => p !== '@neondatabase/serverless' && !p.startsWith('node:')).sort()).toEqual([]);
  });

  it('서버 코드(개발 진입점·api/에서 닿는 파일)에는 동적 import()가 없다 — 개발 서버의 runnerImport는 불러온 뒤 실행기를 닫는다', () => {
    // 닫힌 뒤 부르는 import()는 'Vite module runner has been closed'로 실패한다(server/devEntry.ts). 배포 묶음도 한 파일이라 나눌 것이 없다.
    const { files, unresolved } = reach([join(ROOT, 'server', 'devEntry.ts'), ...sources(join(ROOT, 'api'))]);
    expect(unresolved).toEqual([]);
    const bad: string[] = [];
    for (const file of files) {
      if (!/\.(ts|tsx|js|mjs)$/.test(file)) continue;
      const visit = (node: ts.Node): void => {
        if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) bad.push(relative(ROOT, file));
        ts.forEachChild(node, visit);
      };
      visit(ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true));
    }
    expect(bad).toEqual([]);
  });

  it('브라우저 코드(src·lab·site)는 server/·api/를 가져오지 않는다(동적 import 포함)', () => {
    const bad: string[] = [];
    for (const dir of ['src', 'lab', 'site'])
      for (const file of sources(join(ROOT, dir)))
        for (const { fileName } of ts.preProcessFile(readFileSync(file, 'utf8'), true, true).importedFiles) {
          if (!fileName.startsWith('.')) continue;
          const top = relative(ROOT, resolve(dirname(file), fileName)).split(sep)[0];
          if (top === 'server' || top === 'api') bad.push(`${relative(ROOT, file)} → ${fileName}`);
        }
    expect(bad).toEqual([]);
  });

  it('방의 게임 버전은 물리 버전 하나만 가져온다 — 방 규칙은 Cloudflare 방 서버의 묶음에도 들어가므로 게임 코드가 딸려 오지 않게', () => {
    const { files, packages } = reach([join(ROOT, 'src', 'online', 'room', 'version.ts')]);
    expect([...files].map((f) => relative(ROOT, f)).sort()).toEqual([join('src', 'online', 'room', 'version.ts'), join('src', 'sim', 'version.ts')]);
    expect([...packages]).toEqual([]);
  });

  it('Cloudflare 방 서버(worker/src)의 묶음에는 방 규칙과 그것이 기대는 순수 파일만 들어간다 — 게임을 배포해도 방 서버를 다시 올리지 않게', () => {
    const { files, packages, unresolved } = reach(sources(join(ROOT, 'worker', 'src')), withoutTypes);
    expect(unresolved).toEqual([]);
    expect([...packages]).toEqual(['cloudflare:workers']);
    const homes = [join('worker', 'src'), join('src', 'online', 'room')];
    const outside = [...files].map((f) => relative(ROOT, f)).filter((f) => !homes.includes(dirname(f)));
    expect(outside.sort()).toEqual(ROOM_HELPERS);
    // 브라우저에만 있는 것(worker의 타입 검사에도 걸리지만, 그것은 worker/에서 따로 돌린다)
    for (const f of files) expect(withoutTypes(f), relative(ROOT, f)).not.toMatch(/\b(window|document|navigator|localStorage|sessionStorage)\b/);
  });

  it('브라우저 코드(src·lab·site)는 ws를 가져오지 않는다', () => {
    const { packages } = reach(['src', 'lab', 'site'].flatMap((dir) => sources(join(ROOT, dir))));
    expect(packages.has('three')).toBe(true);
    expect([...packages].filter(isWs)).toEqual([]);
  });
});
