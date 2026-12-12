import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const SIM = join(SRC, 'sim');
/** 엔진마다 마지막 자리가 다를 수 있는 함수·연산(`**`는 Math.pow와 같다). `\b`가 있어 DMath.sin 등은 걸리지 않는다. */
const FORBIDDEN = /\bMath\.(sin|cos|tan|asin|acos|atan|atan2|sinh|cosh|tanh|asinh|acosh|atanh|exp|expm1|log|log1p|log2|log10|pow|hypot|cbrt)\b|[\w)\]]\s*\*\*\s*[\w(]/;

/** 주석을 지운다(블록 주석은 줄바꿈만 남겨 실패 문장의 줄 번호가 파일과 맞게). */
const stripComments = (s: string): string =>
  s.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, '')).replace(/(^|[^:])\/\/.*$/gm, '$1');

function walk(dir: string, out: string[]): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (p.endsWith('.ts') && !p.endsWith('.test.ts')) out.push(p);
  }
  return out;
}

/** 값으로 가져오는 상대 경로(import type·export type은 빼고). */
function valueImports(file: string, code: string): string[] {
  const out: string[] = [];
  for (const m of code.matchAll(/^\s*(?:import|export)\s+(?!type\b)[^'"]*?from\s+'(\.[^']+)'/gm)) {
    const base = resolve(dirname(file), m[1]!);
    for (const cand of [`${base}.ts`, join(base, 'index.ts')]) {
      try {
        if (statSync(cand).isFile()) {
          out.push(cand);
          break;
        }
      } catch {
        // 없는 후보
      }
    }
  }
  return out;
}

/** src/sim의 비시험 파일에서 값 import를 따라 닿는 파일 전부(src 기준 경로)와 걸린 줄. */
function scan(): { reached: string[]; bad: string[] } {
  const seen = new Set<string>();
  const queue = walk(SIM, []);
  const bad: string[] = [];
  while (queue.length) {
    const f = queue.pop()!;
    if (seen.has(f) || f.endsWith('detMath.ts')) continue;
    seen.add(f);
    const code = stripComments(readFileSync(f, 'utf8'));
    code.split('\n').forEach((line, k) => {
      if (FORBIDDEN.test(line)) bad.push(`${f.slice(SRC.length + 1)}:${k + 1}  ${line.trim()}`);
    });
    if (/from\s+'three'/.test(code)) bad.push(`${f.slice(SRC.length + 1)}: three 가져옴`);
    queue.push(...valueImports(f, code));
  }
  return { reached: [...seen].map((f) => f.slice(SRC.length + 1)), bad };
}

describe('시뮬레이션 결정론 지킴', () => {
  it('src/sim과 그것이 부르는 코드에 엔진마다 다른 수학·three가 없다(DMath를 쓴다)', () => {
    const { bad } = scan();
    expect(bad, `DMath(src/sim/math/detMath.ts)로 바꾼다:\n${bad.join('\n')}`).toEqual([]);
  });

  it('지킴 자체가 헛돌지 않는다: 금지 패턴을 잡고 src/sim 밖으로 import를 따라간다', () => {
    expect(FORBIDDEN.test('const a = Math.sin(x);')).toBe(true);
    expect(FORBIDDEN.test('const a = Math.hypot(x, y);')).toBe(true);
    expect(FORBIDDEN.test('const a = (x + 1) ** 2;')).toBe(true);
    expect(FORBIDDEN.test('const a = DMath.sin(x) + Math.sqrt(y) * Math.PI;')).toBe(false);
    expect(FORBIDDEN.test(stripComments('const a = 1; // Math.sin(x)'))).toBe(false);
    const { reached } = scan();
    expect(reached).toContain('core/math.ts');
    expect(reached).toContain('input/steeringFilter.ts');
  });
});
