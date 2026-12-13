import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { GAME_PARAMS } from './params';

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return sources(p);
    return p.endsWith('.ts') && !p.endsWith('.test.ts') ? [p] : [];
  });
}

describe('GAME_PARAMS', () => {
  it('게임 코드가 주소에서 읽는 키를 모두 담는다(빠지면 /?키=… 링크가 게임 대신 랜딩을 연다)', () => {
    const found = new Set<string>();
    for (const file of sources('src')) {
      const text = readFileSync(file, 'utf8');
      if (!/URLSearchParams/.test(text)) continue;
      for (const m of text.matchAll(/\b(?:q|params|search)\.(?:get|has)\('([a-z0-9_]+)'\)/g)) found.add(m[1]!);
      for (const m of text.matchAll(/\bflag\(q, '([a-z0-9_]+)'\)/g)) found.add(m[1]!);
      for (const m of text.matchAll(/new URLSearchParams\([^)]*\)\.(?:get|has)\('([a-z0-9_]+)'\)/g)) found.add(m[1]!);
    }
    expect(found.size).toBeGreaterThan(15);
    const missing = [...found].filter((k) => !(GAME_PARAMS as readonly string[]).includes(k));
    expect(missing).toEqual([]);
  });

  it('광고·검색 추적값은 게임 키가 아니다(그 주소는 랜딩에 남는다)', () => {
    for (const k of ['utm_source', 'gclid', 'fbclid', 'ref', 'q']) expect(GAME_PARAMS).not.toContain(k);
  });
});
