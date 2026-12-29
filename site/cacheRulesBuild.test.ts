import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { publicPrints } from './assetPrints';

/**
 * scripts/build/cacheRules.mjs를 실제 Node로 띄운다(배포 빌드의 끝): 1년 캐시 규칙이 그 배포에 실린 파일의 지문에만 걸리게 좁힌다.
 */
describe('scripts/build/cacheRules.mjs', () => {
  const dir = mkdtempSync(join(tmpdir(), 'cache-rules-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  type Route = { src?: string; has?: { type: string; key: string; value?: unknown }[] };
  const year: Route = { src: '^(?:/(assets|site))(?:/(.*))$', has: [{ type: 'query', key: 'v' }] };
  const moved: Route = { src: '^(?:/(.*))$', has: [{ type: 'host', key: 'host', value: 'old' }] };
  /** vercel build가 만든 것처럼 놓는다: public의 파일 몇 개 + 빌드가 만든 묶음. */
  function output(routes: Route[], files: string[]): string {
    const out = mkdtempSync(join(dir, 'out-'));
    for (const f of files) cpSync(join('public', f), join(out, 'static', f));
    mkdirSync(join(out, 'static/assets'), { recursive: true });
    writeFileSync(join(out, 'static/assets/game-AbCd1234.js'), 'game');
    mkdirSync(dirname(join(out, 'config.json')), { recursive: true });
    writeFileSync(join(out, 'config.json'), JSON.stringify({ version: 3, routes, crons: [] }));
    return out;
  }
  const run = (out: string) => spawnSync(process.execPath, ['scripts/build/cacheRules.mjs', out], { encoding: 'utf8', env: { PATH: process.env.PATH }, timeout: 30_000 });
  const read = (out: string) => JSON.parse(readFileSync(join(out, 'config.json'), 'utf8')) as { version: number; routes: Route[]; crons: unknown[] };

  it('실린 파일의 지문만 적는다: 빠진 파일이나 옛 지문은 1년 남지 않고 늘 되묻는다. 다른 규칙은 그대로', () => {
    const files = ['assets/signs/grime.jpg', 'assets/signs/sheet.jpg', 'site/invite-1280.webp'];
    const out = output([moved, year, { src: '^/api$' }], files);
    const r = run(out);
    expect([r.status, r.stderr.replace(/.*(ExperimentalWarning|--trace-warnings).*\n/g, '')]).toEqual([0, '']);
    const prints = publicPrints('public');
    expect(read(out)).toEqual({ version: 3, crons: [], routes: [moved, { ...year, has: [{ type: 'query', key: 'v', value: { inc: files.map((f) => prints.get(f)).sort() } }] }, { src: '^/api$' }] });
    // 다시 돌려도 같다.
    const once = readFileSync(join(out, 'config.json'), 'utf8');
    expect(run(out).status).toBe(0);
    expect(readFileSync(join(out, 'config.json'), 'utf8')).toBe(once);
  });

  it('규칙이나 자료가 없으면 멈춘다(0이 아닌 코드 — 올리지 않는다)', () => {
    for (const out of [output([moved], ['assets/signs/grime.jpg']), output([year], [])]) {
      const before = readFileSync(join(out, 'config.json'), 'utf8');
      expect(run(out).status).not.toBe(0);
      expect(readFileSync(join(out, 'config.json'), 'utf8')).toBe(before);
    }
  });
});
