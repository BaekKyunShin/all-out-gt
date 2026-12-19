import { describe, expect, it } from 'vitest';
import { redactDbUrl, validDbUrl } from './url';

/** DB 접속 문자열 미리 보기·가리기 — 배포 함수(server/http)와 스키마 적용 스크립트(scripts/db/apply-schema.mjs)가 같이 쓴다. */

const URL = 'postgresql://user:pw-secret@ep-test-123456.ap-southeast-1.aws.neon.tech/neondb?sslmode=require';

describe('validDbUrl — Neon 드라이버와 같은 규칙(틀린 값은 드라이버가 오류 문장에 접속 문자열을 싣는다)', () => {
  it('postgres(ql):// + 사용자 · 호스트 · DB 이름이면 받는다', () => {
    expect(validDbUrl(URL)).toBe(true);
    expect(validDbUrl('postgres://user:pw@host.tld/db')).toBe(true);
  });

  it.each([
    ['빈 값', ''],
    ['주소가 아님', 'not a url'],
    ['DB 이름 없음', 'postgresql://user:pw-secret@ep-test.neon.tech'],
    ['DB 이름 자리가 /뿐', 'postgresql://user:pw-secret@ep-test.neon.tech/'],
    ['사용자 없음', 'postgresql://ep-test.neon.tech/neondb'],
    ['비밀번호의 # 때문에 호스트가 잘림', 'postgresql://user:pw-secret#x@ep-test.neon.tech/neondb'],
    ['다른 방식', 'mysql://user:pw-secret@ep-test.neon.tech/neondb'],
  ])('%s → 받지 않는다', (_, url) => {
    expect(validDbUrl(url)).toBe(false);
  });
});

describe('redactDbUrl — 오류 문장에서 접속 문자열을 가린다', () => {
  it('postgres:// · postgresql:// 주소를 모두 가리고 나머지 문장은 둔다', () => {
    const line = redactDbUrl('not a valid URL (connection string: postgresql://user:pw-secret@ep-x.neon.tech/db) and POSTGRES://a:b@c/d');
    expect(line).not.toContain('pw-secret');
    expect(line).not.toContain('a:b@c');
    expect(line).toContain('not a valid URL');
    expect(line).toContain('postgres://…');
  });

  it('주소가 없으면 그대로', () => {
    expect(redactDbUrl('연결 끊김')).toBe('연결 끊김');
  });

  it('접속 문자열을 주면 주소 꼴이 아닌 자리의 그 비밀번호도 가린다(그대로 · %-풀린 꼴)', () => {
    const url = 'postgresql://user:p%40ss-word-9@ep-x.neon.tech/db';
    const line = redactDbUrl(`auth p%40ss-word-9 / p@ss-word-9 / ${url}`, url);
    expect(line).not.toContain('p%40ss-word-9');
    expect(line).not.toContain('p@ss-word-9');
    expect(line).toContain('auth');
  });

  it('형식이 틀린 접속 문자열을 주어도 던지지 않는다(그 문자열 자체는 가린다)', () => {
    const bad = 'postgresql://user:pw-secret#x@ep-test.neon.tech/neondb';
    expect(redactDbUrl(`oops ${bad.slice('postgresql://'.length)}`, bad)).not.toContain('pw-secret');
  });
});
