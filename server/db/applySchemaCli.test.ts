import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { SCHEMA } from './schema';

/**
 * scripts/db/apply-schema.mjs를 실제 Node로 띄운다(.ts 모듈을 Node가 타입만 지우고 바로 읽는지까지). 어느 경우도 DB에 닿기 전에 끝난다 —
 * 네트워크를 쓰지 않는다. 받는 파일은 이름이 .env.schema인 것뿐이고(다른 파일은 읽지도 지우지도 않는다), 그 파일은 읽자마자 지운다 —
 * 그 뒤의 실패(모듈 불러오기 포함)에도 남지 않는다. 접속 문자열·비밀번호는 어디에도 찍지 않는다.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const SCRIPT = join(ROOT, 'scripts', 'db', 'apply-schema.mjs');
const dir = mkdtempSync(join(tmpdir(), 'apply-schema-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

function run(args: string[], nodeFlags: string[] = []) {
  const r = spawnSync(process.execPath, [...nodeFlags, SCRIPT, ...args], { cwd: ROOT, env: { PATH: process.env.PATH }, encoding: 'utf8', timeout: 30_000 });
  // Node 버전에 따라 .ts를 읽을 때 ExperimentalWarning 한 줄(과 그 안내 줄)이 붙을 수 있다 — 스크립트가 낸 말만 본다
  const stderr = r.stderr
    .split('\n')
    .filter((l) => !/ExperimentalWarning|--trace-warnings/.test(l))
    .join('\n')
    .trim();
  return { status: r.status, stdout: r.stdout, stderr };
}

/** 새 하위 폴더에 이름 name(기본 .env.schema)으로 쓴다(시험마다 따로). */
function envFile(text: string, name = '.env.schema'): string {
  const file = join(mkdtempSync(join(dir, 'case-')), name);
  writeFileSync(file, text);
  return file;
}

const BAD_URL = 'DATABASE_URL="postgresql://user:pw-very-secret-42#x@ep-test.neon.tech/neondb?sslmode=require"\n';

describe('scripts/db/apply-schema.mjs', () => {
  it('인수가 없으면 사용법 한 줄과 함께 1로 끝난다', () => {
    const r = run([]);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('사용법');
    expect(r.stderr.split('\n')).toHaveLength(1);
  });

  it('--print는 SCHEMA를 그대로 찍는다(Neon 콘솔 SQL Editor에 붙여 넣는 길)', () => {
    const r = run(['--print']);
    expect(r.status).toBe(0);
    expect(r.stdout.trim()).toBe(SCHEMA.trim());
    expect(r.stderr).toBe('');
  });

  it.each(['.env.local', '.env.production.local', 'env.schema', '.env.schema.bak'])('이름이 .env.schema가 아닌 파일(%s)은 읽지도 지우지도 않고 1로 끝난다', (name) => {
    const file = envFile(BAD_URL, name);
    const r = run([file]);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('.env.schema');
    expect(r.stderr.split('\n')).toHaveLength(1);
    expect(r.stdout + r.stderr).not.toContain('pw-very-secret-42');
    expect(readFileSync(file, 'utf8')).toBe(BAD_URL);
  });

  it('파일에 DATABASE_URL이 없으면 1 + 변수 이름 · --print 안내, 파일은 지운다', () => {
    const file = envFile('# Created by Vercel CLI\nLIMIT_SALT="salt-0123456789abcdef"\nDATABASE_URL=""\n');
    const r = run([file]);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('DATABASE_URL');
    expect(r.stderr).toContain('접두사');
    expect(r.stderr).toContain('--print');
    expect(r.stderr.split('\n')).toHaveLength(1);
    expect(r.stdout + r.stderr).not.toContain('salt-0123456789abcdef');
    expect(existsSync(file)).toBe(false);
  });

  it('DATABASE_URL 형식이 틀리면 1, 비밀번호는 찍지 않고 파일은 지운다', () => {
    const file = envFile(BAD_URL);
    const r = run([file]);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('DATABASE_URL');
    expect(r.stderr.split('\n')).toHaveLength(1);
    expect(r.stdout + r.stderr).not.toContain('pw-very-secret-42');
    expect(r.stdout + r.stderr).not.toContain('ep-test.neon.tech');
    expect(existsSync(file)).toBe(false);
  });

  it('읽은 뒤 서버 모듈을 불러오지 못해도(.ts 읽기를 끈 Node) 파일은 이미 지워져 있다', () => {
    const file = envFile(BAD_URL);
    const r = run([file], ['--no-experimental-strip-types']);
    expect(r.status).not.toBe(0);
    expect(r.stdout + r.stderr).not.toContain('pw-very-secret-42');
    expect(existsSync(file)).toBe(false);
  });

  it('파일이 없으면 1 + 까닭 한 줄', () => {
    const r = run([join(dir, 'missing', '.env.schema')]);
    expect(r.status).toBe(1);
    expect(r.stderr.split('\n')).toHaveLength(1);
  });
});
