import { afterEach, describe, expect, it, vi } from 'vitest';
import { MIN_SALT } from '../limits';
import { depsFromEnv } from './env';

/** 배포 준비물(환경 변수 → DB 접점·소금). 값이 모자라면 예외 대신 까닭을 돌려주고, 처리기는 500으로 답한다(handlers.test.ts). */

const URL = 'postgresql://user:pw-secret@ep-test-123456.ap-southeast-1.aws.neon.tech/neondb?sslmode=require';
const SALT = 'salt-0123456789abcdef';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('depsFromEnv', () => {
  it('DATABASE_URL과 16자 이상의 LIMIT_SALT가 있으면 Neon 접점과 소금', () => {
    const r = depsFromEnv({ DATABASE_URL: URL, LIMIT_SALT: SALT });
    expect('deps' in r).toBe(true);
    if (!('deps' in r)) return;
    expect(r.deps.ipSalt).toBe(SALT);
    expect(typeof r.deps.db.query).toBe('function');
  });

  it('배포는 쿠키에 늘 Secure(공개 주소는 https뿐 — 앞단의 x-forwarded-proto에 기대지 않는다)', () => {
    const r = depsFromEnv({ DATABASE_URL: URL, LIMIT_SALT: SALT });
    expect('deps' in r && r.deps.secureCookies).toBe(true);
  });

  it('ALLOWED_ORIGINS(쉼표로 나눈 출처 목록)는 출처 꼴로 정리해 넘긴다, 없거나 비었으면 목록 없음', () => {
    const of = (v: string | undefined) => {
      const r = depsFromEnv({ DATABASE_URL: URL, LIMIT_SALT: SALT, ALLOWED_ORIGINS: v });
      return 'deps' in r ? r.deps.allowedOrigins : r.problem;
    };
    expect(of(' https://all-out-gt.vercel.app , https://Example.com:443/ ,')).toEqual(['https://all-out-gt.vercel.app', 'https://example.com']);
    expect(of(undefined)).toBeUndefined();
    expect(of('')).toBeUndefined();
  });

  it.each([
    ['ALLOWED_ORIGINS에 주소가 아닌 값', { DATABASE_URL: URL, LIMIT_SALT: SALT, ALLOWED_ORIGINS: 'https://all-out-gt.vercel.app, nope' }],
    ['DATABASE_URL 없음', { LIMIT_SALT: SALT }],
    ['DATABASE_URL 빈 값', { DATABASE_URL: '', LIMIT_SALT: SALT }],
    ['DATABASE_URL 형식이 틀림', { DATABASE_URL: 'not a url', LIMIT_SALT: SALT }],
    // 드라이버는 이런 값을 첫 질의 때 오류로 내며 그 문장에 접속 문자열(비밀번호)을 싣는다 — 미리 거른다
    ['DATABASE_URL에 DB 이름 없음', { DATABASE_URL: 'postgresql://user:pw-secret@ep-test.neon.tech', LIMIT_SALT: SALT }],
    ['DATABASE_URL 비밀번호의 # 때문에 호스트가 잘림', { DATABASE_URL: 'postgresql://user:pw-secret#x@ep-test.neon.tech/neondb', LIMIT_SALT: SALT }],
    ['DATABASE_URL 다른 방식', { DATABASE_URL: 'mysql://user:pw-secret@ep-test.neon.tech/neondb', LIMIT_SALT: SALT }],
    ['LIMIT_SALT 없음', { DATABASE_URL: URL }],
    ['LIMIT_SALT가 15자', { DATABASE_URL: URL, LIMIT_SALT: '0123456789abcde' }],
  ])('%s → 까닭(접속 문자열·소금 값은 싣지 않는다)', (_, env) => {
    const r = depsFromEnv(env);
    expect('problem' in r).toBe(true);
    if (!('problem' in r)) return;
    expect(r.problem).not.toContain('pw-secret');
    expect(r.problem).not.toContain(SALT);
  });
});

describe('deploymentDeps', () => {
  /** 만든 준비물을 모듈이 기억하므로 시험마다 새로 불러온다(시험 순서와 상관없게). */
  const fresh = async () => {
    vi.resetModules();
    return (await import('./env')).deploymentDeps;
  };

  it('설정이 모자라면 undefined + 요청마다 로그 한 줄(가져올 때 예외를 내지 않는다)', async () => {
    vi.stubEnv('DATABASE_URL', URL);
    vi.stubEnv('LIMIT_SALT', '');
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const deploymentDeps = await fresh();
    expect(deploymentDeps()).toBeUndefined();
    expect(error).toHaveBeenCalledTimes(1);
    expect(String(error.mock.calls[0]![0])).toContain('LIMIT_SALT');
    expect(deploymentDeps()).toBeUndefined();
    expect(error).toHaveBeenCalledTimes(2);
  });

  it('설정이 맞으면 한 번만 만들어 다시 쓴다', async () => {
    vi.stubEnv('DATABASE_URL', URL);
    vi.stubEnv('LIMIT_SALT', SALT);
    const deploymentDeps = await fresh();
    const a = deploymentDeps();
    expect(a?.ipSalt).toBe(SALT);
    expect(deploymentDeps()).toBe(a);
  });

  it('LIMIT_SALT 최소 길이는 접속 주소 변환(ipSubject)과 같은 값', async () => {
    vi.stubEnv('DATABASE_URL', URL);
    vi.stubEnv('LIMIT_SALT', 'x'.repeat(MIN_SALT));
    expect((await fresh())()?.ipSalt).toHaveLength(MIN_SALT);
    vi.stubEnv('LIMIT_SALT', 'x'.repeat(MIN_SALT - 1));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect((await fresh())()).toBeUndefined();
  });
});
