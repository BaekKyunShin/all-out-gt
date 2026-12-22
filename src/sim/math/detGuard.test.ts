import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

/**
 * 결정론 지킴: src/sim(시험 제외)과 그것이 값으로 가져오는 파일 전부를 TypeScript 구문 트리로 읽어
 * 엔진마다 마지막 자리가 다를 수 있는 Math 함수·`**`와 패키지 import(three 등)를 찾는다 — 서버가 같은 조작 기록으로
 * 비트까지 같은 주행을 다시 내려면 시뮬레이션이 부르는 코드 전부가 DMath(src/sim/math/detMath.ts)만 써야 한다.
 * 구문 트리라 주석·문자열 속 글자는 저절로 빠진다. 예외 목록은 두지 않는다.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const SRC = join(ROOT, 'src');
const SIM = join(SRC, 'sim');

/** 엔진마다 결과가 다를 수 있는 Math 함수 + 판마다 다른 Math.random(`**`·`**=`는 Math.pow와 같아 따로 잡는다). */
const FORBIDDEN_MATH = new Set([
  'sin', 'cos', 'tan', 'asin', 'acos', 'atan', 'atan2', 'sinh', 'cosh', 'tanh', 'asinh', 'acosh', 'atanh',
  'exp', 'expm1', 'log', 'log1p', 'log2', 'log10', 'pow', 'hypot', 'cbrt', 'random',
]);

/** 저장소 tsconfig의 모듈 해석 옵션(bundler — `.js` → `.ts`, 폴더 → index.ts, JSON). */
const OPTIONS: ts.CompilerOptions = (() => {
  const { config, error } = ts.readConfigFile(join(ROOT, 'tsconfig.json'), ts.sys.readFile);
  if (error) throw new Error(ts.flattenDiagnosticMessageText(error.messageText, '\n'));
  return ts.convertCompilerOptionsFromJson(config.compilerOptions, ROOT).options;
})();

/** 괄호·`!`·as·satisfies를 벗긴 식이 Math(또는 globalThis.Math 등)인가. */
function isMath(e: ts.Expression): boolean {
  while (ts.isParenthesizedExpression(e) || ts.isNonNullExpression(e) || ts.isAsExpression(e) || ts.isSatisfiesExpression(e)) e = e.expression;
  return (ts.isIdentifier(e) && e.text === 'Math') || (ts.isPropertyAccessExpression(e) && e.name.text === 'Math');
}

/** `const … = Math`의 왼쪽에서 금지 함수(또는 알 수 없는 꺼냄)를 고른다. 별칭(`const M = Math`)도 걸린다. */
function takenFromMath(name: ts.BindingName): string[] {
  if (!ts.isObjectBindingPattern(name)) return ['Math 별칭(지킴을 비켜 간다)'];
  const out: string[] = [];
  for (const el of name.elements) {
    if (el.dotDotDotToken) out.push('Math에서 나머지 꺼냄(...)');
    else {
      const key = el.propertyName ?? el.name;
      if (ts.isIdentifier(key) || ts.isStringLiteralLike(key)) {
        if (FORBIDDEN_MATH.has(key.text)) out.push(`Math에서 꺼냄: ${key.text}`);
      } else out.push('Math에서 이름을 알 수 없게 꺼냄');
    }
  }
  return out;
}

const isTypeOnlyImport = (n: ts.ImportDeclaration): boolean => {
  const c = n.importClause;
  if (!c) return false; // 부수 효과 import
  if (c.phaseModifier === ts.SyntaxKind.TypeKeyword) return true;
  if (c.name) return false;
  const b = c.namedBindings;
  return !!b && ts.isNamedImports(b) && b.elements.length > 0 && b.elements.every((e) => e.isTypeOnly);
};

const isTypeOnlyExport = (n: ts.ExportDeclaration): boolean => {
  if (n.isTypeOnly) return true;
  const c = n.exportClause;
  return !!c && ts.isNamedExports(c) && c.elements.length > 0 && c.elements.every((e) => e.isTypeOnly);
};

interface Inspection {
  /** 값으로 가져오는 경로(소스 순서)와 그 자리. */
  imports: { spec: string; at: string }[];
  /** 걸린 자리: `파일:줄:칸  무엇`. */
  forbidden: string[];
}

/** 소스 하나를 구문 트리로 읽어 값 import와 금지 수학을 모은다. */
function inspect(code: string, file: string): Inspection {
  const sf = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const at = (n: ts.Node): string => {
    const { line, character } = sf.getLineAndCharacterOfPosition(n.getStart(sf));
    return `${file}:${line + 1}:${character + 1}`;
  };
  const imports: Inspection['imports'] = [];
  const forbidden: string[] = [];
  const flag = (n: ts.Node, what: string): void => {
    forbidden.push(`${at(n)}  ${what}`);
  };
  const visit = (n: ts.Node): void => {
    if (ts.isImportDeclaration(n)) {
      if (!isTypeOnlyImport(n) && ts.isStringLiteralLike(n.moduleSpecifier)) imports.push({ spec: n.moduleSpecifier.text, at: at(n) });
    } else if (ts.isExportDeclaration(n)) {
      if (n.moduleSpecifier && !isTypeOnlyExport(n) && ts.isStringLiteralLike(n.moduleSpecifier)) imports.push({ spec: n.moduleSpecifier.text, at: at(n) });
    } else if (ts.isCallExpression(n) && n.expression.kind === ts.SyntaxKind.ImportKeyword) {
      const arg = n.arguments[0];
      if (arg && ts.isStringLiteralLike(arg)) imports.push({ spec: arg.text, at: at(n) });
      else flag(n, '경로를 알 수 없는 동적 import');
    } else if (ts.isPropertyAccessExpression(n)) {
      if (isMath(n.expression) && FORBIDDEN_MATH.has(n.name.text)) flag(n, `Math.${n.name.text}`);
    } else if (ts.isElementAccessExpression(n)) {
      if (isMath(n.expression)) {
        const k = n.argumentExpression;
        if (!ts.isStringLiteralLike(k)) flag(n, 'Math[…](이름을 알 수 없다)');
        else if (FORBIDDEN_MATH.has(k.text)) flag(n, `Math.${k.text}`);
      }
    } else if (ts.isVariableDeclaration(n)) {
      if (n.initializer && isMath(n.initializer)) for (const what of takenFromMath(n.name)) flag(n, what);
    } else if (ts.isBinaryExpression(n)) {
      const op = n.operatorToken.kind;
      if (op === ts.SyntaxKind.AsteriskAsteriskToken || op === ts.SyntaxKind.AsteriskAsteriskEqualsToken) {
        flag(n, `${ts.tokenToString(op)}(Math.pow와 같다)`);
      } else if (op === ts.SyntaxKind.EqualsToken && isMath(n.right)) flag(n, 'Math를 통째로 담음(지킴을 비켜 간다)');
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return { imports, forbidden };
}

const forbiddenIn = (code: string, file = 'x.ts'): string[] => inspect(code, file).forbidden;
const valueImportSpecs = (code: string): string[] => inspect(code, 'x.ts').imports.map((i) => i.spec);

type Resolved = { kind: 'file' | 'json'; path: string } | { kind: 'package' | 'unresolved' };

/** import 경로를 tsconfig대로 푼다. 상대 경로가 아니면 패키지(허용 목록 없음). */
function resolveImport(spec: string, from: string): Resolved {
  if (!/^\.{1,2}\//.test(spec)) return { kind: 'package' };
  const r = ts.resolveModuleName(spec, from, OPTIONS, ts.sys).resolvedModule;
  if (!r) return { kind: 'unresolved' };
  if (r.extension === ts.Extension.Json) return { kind: 'json', path: r.resolvedFileName };
  if (r.extension === ts.Extension.Ts || r.extension === ts.Extension.Tsx) return { kind: 'file', path: r.resolvedFileName };
  return { kind: 'unresolved' };
}

function walk(dir: string, out: string[]): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (p.endsWith('.ts') && !p.endsWith('.test.ts')) out.push(p);
  }
  return out;
}

/** src/sim의 비시험 파일에서 값 import를 따라 닿는 파일 전부(저장소 기준 경로)와 걸린 자리. */
function scan(): { reached: string[]; bad: string[] } {
  const seen = new Set<string>();
  const queue = walk(SIM, []);
  const bad: string[] = [];
  while (queue.length) {
    const f = queue.pop()!;
    if (seen.has(f)) continue;
    seen.add(f);
    const { imports, forbidden } = inspect(readFileSync(f, 'utf8'), relative(ROOT, f));
    bad.push(...forbidden);
    for (const { spec, at } of imports) {
      const r = resolveImport(spec, f);
      if (r.kind === 'file') queue.push(r.path);
      else if (r.kind === 'package') bad.push(`${at}  패키지 import: ${spec}(시뮬레이션은 자체 코드만 쓴다)`);
      else if (r.kind === 'unresolved') bad.push(`${at}  풀 수 없는 import: ${spec}`);
    }
  }
  return { reached: [...seen].map((f) => relative(ROOT, f)), bad };
}

describe('시뮬레이션 결정론 지킴', () => {
  it('src/sim과 그것이 부르는 코드에 엔진마다 다른 수학·패키지 import가 없다(DMath를 쓴다)', () => {
    const { bad } = scan();
    expect(bad, `DMath(src/sim/math/detMath.ts)로 바꾸거나 import를 고친다:\n${bad.join('\n')}`).toEqual([]);
  });

  it('src/sim 밖으로 import를 따라간다', () => {
    const { reached } = scan();
    expect(reached).toContain('src/core/math.ts');
    expect(reached).toContain('src/input/steeringFilter.ts');
    expect(reached).toContain('src/sim/math/detMath.ts');
  });
});

/**
 * 시뮬레이션 밖이지만 저마다의 PC가 똑같이 내야 하는 것: 친구 방의 AI(드라이버 · 차 · 색).
 * 화면 코드(간판의 팀 목록 → three)를 가져오므로 import는 따라가지 않고 그 파일만 본다.
 */
const SAME_EVERYWHERE = ['src/app/room/roomAi.ts', 'src/app/lineup.ts', 'src/data/drivers.ts'];

it.each(SAME_EVERYWHERE)('모든 PC에서 같아야 하는 %s에도 엔진마다 다른 수학이 없다', (file) => {
  const bad = forbiddenIn(readFileSync(join(ROOT, file), 'utf8'), file);
  expect(bad, `DMath(src/sim/math/detMath.ts)로 바꾼다:\n${bad.join('\n')}`).toEqual([]);
});

describe('지킴 자체 점검', () => {
  const caught = [
    'const y = Math.sin(x);',
    "const y = Math['pow'](a, b);",
    'const { exp } = Math;',
    'const y = a[i]! ** 2;',
    'const y = x ** -1;',
    'const y = x ** .5;',
    'a **= 2;',
    'const M = Math;',
    // 줄 주석 속 `/*`는 블록 주석을 열지 않는다 — 가운데 줄은 진짜 코드다
    '// 열기 /*\nconst y = Math.sin(x);\n// 닫기 */',
  ];
  for (const code of caught) it(`잡는다: ${JSON.stringify(code)}`, () => expect(forbiddenIn(code)).not.toEqual([]));

  const allowed = [
    'const y = DMath.sin(x);',
    'const y = Math.sqrt(x) + Math.floor(x) + Math.PI;',
    '// Math.sin(x)',
    '/* Math.pow(a, b) */ const y = 1;',
    'const y = 1; // a /* Math.sin(x) */',
    "const s = 'Math.pow(a, b)';",
    'const s = `x ** 2 = ${Math.abs(x)}`;',
  ];
  for (const code of allowed) it(`넘긴다: ${JSON.stringify(code)}`, () => expect(forbiddenIn(code)).toEqual([]));

  it('걸린 자리를 파일:줄:칸으로 알린다', () => {
    expect(forbiddenIn('const a = 1;\n  const y = Math.cos(x);', 'f.ts')).toEqual(['f.ts:2:13  Math.cos']);
  });

  it('값 import만 고른다(여러 줄·큰따옴표·부수 효과·동적 포함, 타입 전용 제외)', () => {
    const code = [
      'import { a } from "./dq";',
      "import './side';",
      "import type { T } from './typeOnly';",
      "import { type U, type W } from './allType';",
      "export type { V } from './exportType';",
      "export { w } from './reexport';",
      "export * from './star';",
      'import {',
      '  b,',
      '  c,',
      "} from './multi';",
      "import d, { type E } from './mixed';",
      "import * as ns from './ns';",
      "export async function f() { return import('./dyn'); }",
      "type X = typeof import('./typeQuery');",
    ].join('\n');
    expect(valueImportSpecs(code)).toEqual(['./dq', './side', './reexport', './star', './multi', './mixed', './ns', './dyn']);
  });

  it('경로를 알 수 없는 동적 import는 걸린다', () => {
    expect(forbiddenIn('export const f = (p: string) => import(p);')).not.toEqual([]);
  });

  it('import를 tsconfig대로 풀고, 못 풀거나 패키지면 그렇게 알린다', () => {
    const from = join(SIM, 'vehicle', 'x.ts');
    const track = { kind: 'file', path: join(SIM, 'track', 'track.ts') };
    expect(resolveImport('../track/track', from)).toEqual(track);
    expect(resolveImport('../track/track.js', from)).toEqual(track);
    expect(resolveImport('../../data/tracks', from)).toEqual({ kind: 'file', path: join(SRC, 'data', 'tracks', 'index.ts') });
    expect(resolveImport('../../data/handlingMeta.json', from).kind).toBe('json');
    expect(resolveImport('./없는파일', from).kind).toBe('unresolved');
    expect(resolveImport('../../data/없는.json', from).kind).toBe('unresolved');
    expect(resolveImport('three', from).kind).toBe('package');
    expect(resolveImport('three/src/math/MathUtils.js', from).kind).toBe('package');
    expect(resolveImport('node:fs', from).kind).toBe('package');
  });
});
