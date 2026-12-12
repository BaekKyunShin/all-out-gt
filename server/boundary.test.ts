import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

/**
 * 서버 코드(server/ · api/)는 브라우저 번들에 들어가면 안 된다: 서버 전용 모듈(node:crypto · DB 드라이버)과 비밀을 다룬다.
 * 브라우저 쪽(src · lab)의 타입 검사는 node 타입 없이 돌아(tsconfig.json) 서버 코드를 가져와도 잡히지 않을 수 있으니 import 경로로 막는다.
 * 거꾸로 서버는 src의 공용 규칙(닉네임·조작 기록 검사·시뮬레이션)을 가져다 쓴다.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

function* sources(dir: string): Generator<string> {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) yield* sources(p);
    else if (/\.(ts|tsx|js|mjs)$/.test(e.name)) yield p;
  }
}

describe('서버 경계', () => {
  it('src·lab은 server/·api/를 가져오지 않는다(동적 import 포함)', () => {
    const bad: string[] = [];
    for (const dir of ['src', 'lab'])
      for (const file of sources(join(ROOT, dir)))
        for (const { fileName } of ts.preProcessFile(readFileSync(file, 'utf8'), true, true).importedFiles) {
          if (!fileName.startsWith('.')) continue;
          const top = relative(ROOT, resolve(dirname(file), fileName)).split(sep)[0];
          if (top === 'server' || top === 'api') bad.push(`${relative(ROOT, file)} → ${fileName}`);
        }
    expect(bad).toEqual([]);
  });
});
