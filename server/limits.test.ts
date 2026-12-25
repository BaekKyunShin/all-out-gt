import { createHash } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CARS } from '../src/data/cars';
import { SURFACES } from '../src/data/challenge';
import { isChallengeTrack, TRACKS } from '../src/data/tracks';
import { memoryDb, type MemoryDb } from './db/memory';
import { deviceSubject, firstBlocked, hit, ipSubject, LIMITS, nickSubject, type LimitKind } from './limits';

/** 횟수 제한(설계 3-5). PGlite 하나를 파일 전체가 같이 쓰니 시험마다 대상 이름을 다르게 둔다. */

let db: MemoryDb;
beforeAll(async () => {
  db = await memoryDb();
});
afterAll(() => db.close());

/** 지난 시각의 기록을 직접 넣는다(분 단위). */
const past = (kind: LimitKind, subject: string, minutesAgo: number, n = 1) =>
  db.query(`INSERT INTO limits (kind, subject, at) SELECT $1, $2, now() - make_interval(mins => $3) FROM generate_series(1, $4)`, [kind, subject, minutesAgo, n]);
const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const rows = async (subject: string) => (await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM limits WHERE subject = $1`, [subject]))[0]!.n;

describe('횟수 제한(hit — 먼저 적고 센다)', () => {
  it('한도만큼은 통과, 그다음부터 막힌다(종류마다)', async () => {
    for (const kind of Object.keys(LIMITS) as LimitKind[]) {
      const subject = `한도-${kind}`;
      for (let i = 0; i < LIMITS[kind].max; i++) expect(await hit(db, kind, subject), `${kind} ${i + 1}번째`).toBe(false);
      expect(await hit(db, kind, subject), kind).toBe(true);
      expect(await hit(db, kind, subject), kind).toBe(true);
    }
  });

  it('설계 3-5의 한도', () => {
    expect(LIMITS).toEqual({
      loginIp: { max: 100, windowSec: 900 },
      login: { max: 10, windowSec: 900 },
      loginNick: { max: 50, windowSec: 900 },
      signupDevice: { max: 5, windowSec: 3600 },
      signupIp: { max: 30, windowSec: 3600 },
      nickCheck: { max: 120, windowSec: 3600 },
      submit: { max: 200, windowSec: 3600 },
      submitIp: { max: 600, windowSec: 3600 },
      race: { max: 100, windowSec: 3600 },
      raceIp: { max: 300, windowSec: 3600 },
      myRecords: { max: 60, windowSec: 3600 },
      myRecordsIp: { max: 600, windowSec: 3600 },
      myInputs: { max: 60, windowSec: 3600 },
      rival: { max: 60, windowSec: 3600 },
      inputsIp: { max: 600, windowSec: 3600 },
      roomFind: { max: 120, windowSec: 3600 },
      roomIp: { max: 120, windowSec: 3600 },
      room: { max: 30, windowSec: 600 },
      roomCreate: { max: 10, windowSec: 3600 },
    });
  });

  it('기록 올리기는 한 사람이 모든 코스 × 노면 × 차의 최고를 한꺼번에 올릴 만큼, 주소 몫은 그런 사람 넷이 같이 쓸 만큼(트랙을 더하면 같이 올린다)', () => {
    const full = TRACKS.filter(isChallengeTrack).length * SURFACES.length * CARS.length;
    expect(LIMITS.submit.max).toBeGreaterThan(full);
    expect(LIMITS.submitIp.max).toBeGreaterThanOrEqual(4 * full);
  });

  it('firstBlocked: 차례로 세어 처음 막힌 종류를 답하고, 그 뒤는 세지 않는다(모두 통과면 undefined)', async () => {
    expect(await firstBlocked(db, [['signupDevice', '차례-가'], ['nickCheck', '차례-가']])).toBeUndefined();
    expect(await rows('차례-가')).toBe(2);
    await past('signupDevice', '차례-나', 1, LIMITS.signupDevice.max);
    expect(await firstBlocked(db, [['nickCheck', '차례-다'], ['signupDevice', '차례-나'], ['nickCheck', '차례-라']])).toBe('signupDevice');
    expect(await rows('차례-다')).toBe(1);
    expect(await rows('차례-라')).toBe(0);
  });

  it('동시에 몰려도 한도보다 많이 통과하지 않는다(세고 나서 적으면 다 같이 0을 보고 통과한다)', async () => {
    const results = await Promise.all(Array.from({ length: 25 }, () => hit(db, 'login', '동시')));
    expect(results.filter((over) => !over).length).toBeLessThanOrEqual(LIMITS.login.max);
    expect(await rows('동시')).toBe(25);
  });

  it('대상·종류가 다르면 따로 센다', async () => {
    for (let i = 0; i < LIMITS.signupDevice.max; i++) await hit(db, 'signupDevice', '따로-가');
    expect(await hit(db, 'signupDevice', '따로-가')).toBe(true);
    expect(await hit(db, 'signupDevice', '따로-나')).toBe(false);
    expect(await hit(db, 'nickCheck', '따로-가')).toBe(false);
  });

  it('창 밖의 기록은 세지 않는다(로그인은 15분)', async () => {
    await past('login', '창-가', 16, LIMITS.login.max);
    expect(await hit(db, 'login', '창-가')).toBe(false);
    await past('login', '창-나', 14, LIMITS.login.max);
    expect(await hit(db, 'login', '창-나')).toBe(true);
  });

  it('한 시간 지난 기록은 다음 요청 때 지운다(접속 주소 변환 값도 한 시간만 남는다)', async () => {
    await past('signupIp', '지움-옛', 61, 3);
    await past('signupIp', '지움-새', 59, 3);
    await hit(db, 'submit', '아무나');
    expect(await rows('지움-옛')).toBe(0);
    expect(await rows('지움-새')).toBe(3);
  });

  it('모든 창이 한 시간 안이다(한 시간 지난 줄을 지워도 세는 데 모자라지 않다)', () => {
    for (const { windowSec } of Object.values(LIMITS)) expect(windowSec).toBeLessThanOrEqual(3600);
  });
});

describe('접속 주소 변환(ipSubject)', () => {
  const SALT = '소금-0123456789abcdef';
  const req = (headers: Record<string, string>) => new Request('https://all-out-gt.vercel.app/api/signup', { method: 'POST', headers });
  const of = (ip: string, salt = SALT) => ipSubject(req({ 'x-forwarded-for': ip }), salt);

  it('x-forwarded-for 첫 값에 소금을 섞은 SHA-256 — 원래 주소는 남지 않는다', () => {
    const v = of('203.0.113.7');
    expect(v).toBe(sha(`${SALT}203.0.113.7`));
    expect(v).toMatch(/^[0-9a-f]{64}$/);
    expect(v).not.toContain('203.0.113.7');
  });

  it('같은 주소는 같은 값, 다른 주소·다른 소금은 다른 값', () => {
    expect(of('203.0.113.7')).toBe(of('203.0.113.7'));
    expect(of('203.0.113.8')).not.toBe(of('203.0.113.7'));
    expect(of('203.0.113.7', '다른-소금-0123456789')).not.toBe(of('203.0.113.7'));
  });

  it('여러 값이면 첫 값(앞뒤 공백 무시)', () => {
    expect(of(' 203.0.113.7 , 10.0.0.1')).toBe(of('203.0.113.7'));
  });

  it('x-forwarded-for가 없으면 x-real-ip, 둘 다 없으면 unknown 한 대상으로', () => {
    expect(ipSubject(req({ 'x-real-ip': '198.51.100.2' }), SALT)).toBe(sha(`${SALT}198.51.100.2`));
    expect(ipSubject(req({ 'x-forwarded-for': '', 'x-real-ip': '198.51.100.2' }), SALT)).toBe(sha(`${SALT}198.51.100.2`));
    expect(ipSubject(req({}), SALT)).toBe(sha(`${SALT}unknown`));
  });

  it('IPv6는 앞 56비트만 본다(회선 하나가 /56을 받으면 그 안의 /64 256개를 마음대로 바꿔 쓸 수 있다)', () => {
    const home = of('2001:db8:1:200::1');
    expect(of('2001:db8:1:2aa:bbbb:cccc:dddd:eeee')).toBe(home);
    expect(of('2001:0DB8:0001:02ff:0000:0000:0000:0009')).toBe(home);
    expect(of('[2001:db8:1:2ff::5]')).toBe(home);
    expect(of('2001:db8:1:300::1')).not.toBe(home);
    expect(of('2001:db8:2:200::1')).not.toBe(home);
    expect(of('::1')).toBe(of('::ff:0:0:0:1'));
    expect(of('::1')).not.toBe(of('0:0:0:100::1'));
  });

  it('IPv4를 담은 IPv6(::ffff:a.b.c.d)는 IPv4로 본다', () => {
    expect(of('::ffff:203.0.113.7')).toBe(of('203.0.113.7'));
    expect(of('::FFFF:cb00:7107')).toBe(of('203.0.113.7'));
    expect(of('::ffff:203.0.113.8')).not.toBe(of('203.0.113.7'));
  });

  it('소금이 16자보다 짧으면 예외(비밀값 설정 실수를 바로 드러낸다)', () => {
    expect(() => of('203.0.113.7', '')).toThrow();
    expect(() => of('203.0.113.7', '0123456789abcde')).toThrow();
    expect(() => of('203.0.113.7', '0123456789abcdef')).not.toThrow();
  });
});

describe('가입 브라우저 쿠키 변환(deviceSubject — 가입 한도의 브라우저 쪽 대상)', () => {
  const SALT = '소금-0123456789abcdef';

  it('소금 + "device:" + 쿠키 값의 SHA-256 — 쿠키 값은 한도 기록에 남지 않고, 같은 글자의 주소·닉네임 대상과 겹치지 않는다', () => {
    const v = deviceSubject('AAAAAAAAAAAAAAAAAAAAAA', SALT);
    expect(v).toBe(sha(`${SALT}device:AAAAAAAAAAAAAAAAAAAAAA`));
    expect(v).not.toBe(nickSubject('AAAAAAAAAAAAAAAAAAAAAA', SALT));
  });

  it('소금이 16자보다 짧으면 예외', () => {
    expect(() => deviceSubject('AAAAAAAAAAAAAAAAAAAAAA', '0123456789abcde')).toThrow();
  });
});

describe('닉네임 키 변환(nickSubject — 로그인 한도의 대상)', () => {
  const SALT = '소금-0123456789abcdef';

  it('소금 + "nick:" + 닉네임 키의 SHA-256 — 친 닉네임은 한도 기록에 남지 않는다(설계 1절: 받는 정보는 닉네임·비밀번호뿐)', () => {
    const v = nickSubject('speed_kim', SALT);
    expect(v).toBe(sha(`${SALT}nick:speed_kim`));
    expect(v).toMatch(/^[0-9a-f]{64}$/);
  });

  it('같은 키는 같은 값, 다른 키·다른 소금은 다른 값', () => {
    expect(nickSubject('kim', SALT)).toBe(nickSubject('kim', SALT));
    expect(nickSubject('lee', SALT)).not.toBe(nickSubject('kim', SALT));
    expect(nickSubject('kim', '다른-소금-0123456789')).not.toBe(nickSubject('kim', SALT));
  });

  it('소금이 16자보다 짧으면 예외', () => {
    expect(() => nickSubject('kim', '0123456789abcde')).toThrow();
    expect(() => nickSubject('kim', '0123456789abcdef')).not.toThrow();
  });
});
