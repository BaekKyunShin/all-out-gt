import { readFileSync, readdirSync } from 'node:fs';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { accountKey } from './accountKeys';

/** 계정별 사본의 저장 키(계획 「정한 것」 — 계정 번호로 나눈다). */

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** src 아래 .ts 파일 전부(경로). */
function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const path = join(dir, e.name);
    if (e.isDirectory()) return sources(path);
    return e.name.endsWith('.ts') ? [path] : [];
  });
}

describe('accountKey', () => {
  it('apex-overdrive:acct:<번호>:<사본> — 접두어는 옛 이름 그대로(저장 키 규칙)', () => {
    expect(accountKey(7, 'ghosts')).toBe('apex-overdrive:acct:7:ghosts');
    expect(accountKey(7, 'race')).toBe('apex-overdrive:acct:7:race');
  });

  it('계정마다 다른 키(같은 PC에서 남의 사본이 보이지 않게)', () => {
    expect(accountKey(1, 'ghosts')).not.toBe(accountKey(11, 'ghosts'));
    expect(accountKey(1, 'race')).not.toBe(accountKey(1, 'ghosts'));
  });

  it('키를 짓는 곳은 accountKeys.ts뿐 — src의 다른 파일(시험 제외)에는 글자 acct:가 없다', () => {
    const offenders = sources(SRC)
      .filter((f) => !f.endsWith('.test.ts') && basename(f) !== 'accountKeys.ts')
      .filter((f) => readFileSync(f, 'utf8').includes('acct:'))
      .map((f) => relative(SRC, f));
    expect(offenders).toEqual([]);
  });
});
