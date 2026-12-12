import { createHash } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { memoryDb, type MemoryDb } from './db/memory';
import { ipSubject, limited, LIMITS, type LimitKind, note } from './limits';

/** 횟수 제한(설계 3-5). PGlite 하나를 파일 전체가 같이 쓰니 시험마다 대상 이름을 다르게 둔다. */

let db: MemoryDb;
beforeAll(async () => {
  db = await memoryDb();
});
afterAll(() => db.close());

/** 지난 시각의 기록을 직접 넣는다(분 단위). */
const past = (kind: LimitKind, subject: string, minutesAgo: number, n = 1) =>
  db.query(`INSERT INTO limits (kind, subject, at) SELECT $1, $2, now() - make_interval(mins => $3) FROM generate_series(1, $4)`, [kind, subject, minutesAgo, n]);
const rows = async (subject: string) => (await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM limits WHERE subject = $1`, [subject]))[0]!.n;

describe('횟수 제한', () => {
  it('한도 바로 전까지는 거짓, 한도만큼 쌓이면 참(종류마다)', async () => {
    for (const kind of Object.keys(LIMITS) as LimitKind[]) {
      const subject = `한도-${kind}`;
      for (let i = 0; i < LIMITS[kind].max - 1; i++) await note(db, kind, subject);
      expect(await limited(db, kind, subject), kind).toBe(false);
      await note(db, kind, subject);
      expect(await limited(db, kind, subject), kind).toBe(true);
    }
  });

  it('설계 3-5의 한도: 로그인 실패 15분 10번 · 가입 1시간 5번 · 닉네임 확인 1시간 120번 · 올리기 1시간 60번', () => {
    expect(LIMITS).toEqual({
      loginFail: { max: 10, windowSec: 900 },
      signup: { max: 5, windowSec: 3600 },
      nickCheck: { max: 120, windowSec: 3600 },
      submit: { max: 60, windowSec: 3600 },
    });
  });

  it('대상·종류가 다르면 따로 센다', async () => {
    for (let i = 0; i < LIMITS.signup.max; i++) await note(db, 'signup', '따로-가');
    expect(await limited(db, 'signup', '따로-가')).toBe(true);
    expect(await limited(db, 'signup', '따로-나')).toBe(false);
    expect(await limited(db, 'nickCheck', '따로-가')).toBe(false);
  });

  it('창 밖의 기록은 세지 않는다(로그인 실패는 15분)', async () => {
    await past('loginFail', '창-가', 16, LIMITS.loginFail.max);
    expect(await limited(db, 'loginFail', '창-가')).toBe(false);
    await past('loginFail', '창-나', 14, LIMITS.loginFail.max);
    expect(await limited(db, 'loginFail', '창-나')).toBe(true);
  });

  it('한 시간 지난 기록은 지운다(접속 주소 변환 값도 한 시간만 남는다)', async () => {
    await past('signup', '지움-옛', 61, 3);
    await past('signup', '지움-새', 59, 3);
    await limited(db, 'submit', '아무나');
    expect(await rows('지움-옛')).toBe(0);
    expect(await rows('지움-새')).toBe(3);
  });

  it('모든 창이 한 시간 안이다(한 시간 지난 줄을 지워도 세는 데 모자라지 않다)', () => {
    for (const { windowSec } of Object.values(LIMITS)) expect(windowSec).toBeLessThanOrEqual(3600);
  });
});

describe('접속 주소 변환(ipSubject)', () => {
  const req = (headers: Record<string, string>) => new Request('https://all-out-gt.vercel.app/api/signup', { method: 'POST', headers });
  const sha = (s: string) => createHash('sha256').update(s).digest('hex');

  it('x-forwarded-for 첫 값에 소금을 섞은 SHA-256 — 원래 주소는 남지 않는다', () => {
    const v = ipSubject(req({ 'x-forwarded-for': '203.0.113.7' }), '소금');
    expect(v).toBe(sha('소금203.0.113.7'));
    expect(v).toMatch(/^[0-9a-f]{64}$/);
    expect(v).not.toContain('203.0.113.7');
  });

  it('같은 주소는 같은 값, 다른 주소·다른 소금은 다른 값', () => {
    const a = ipSubject(req({ 'x-forwarded-for': '203.0.113.7' }), 's1');
    expect(ipSubject(req({ 'x-forwarded-for': '203.0.113.7' }), 's1')).toBe(a);
    expect(ipSubject(req({ 'x-forwarded-for': '203.0.113.8' }), 's1')).not.toBe(a);
    expect(ipSubject(req({ 'x-forwarded-for': '203.0.113.7' }), 's2')).not.toBe(a);
  });

  it('여러 값이면 첫 값(앞뒤 공백 무시)', () => {
    expect(ipSubject(req({ 'x-forwarded-for': ' 203.0.113.7 , 10.0.0.1' }), 's')).toBe(ipSubject(req({ 'x-forwarded-for': '203.0.113.7' }), 's'));
  });

  it('x-forwarded-for가 없으면 x-real-ip, 둘 다 없으면 unknown 한 대상으로', () => {
    expect(ipSubject(req({ 'x-real-ip': '198.51.100.2' }), 's')).toBe(sha('s198.51.100.2'));
    expect(ipSubject(req({ 'x-forwarded-for': '', 'x-real-ip': '198.51.100.2' }), 's')).toBe(sha('s198.51.100.2'));
    expect(ipSubject(req({}), 's')).toBe(sha('sunknown'));
  });
});
