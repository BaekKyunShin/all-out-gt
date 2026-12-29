import { describe, expect, it, vi } from 'vitest';
import { nickKey } from '../src/online/nickname';
import { hashPassword, verifyPassword } from './auth/password';
import { tokenHash } from './auth/token';
import { DUMMY_HASH, deleteAccount, login, logout, me, nickAvailable, signup } from './accounts';
import { LIMITS, nickSubject } from './limits';
import { useMemoryDb } from './testKit';

/** 계정(설계 2-1 · 3-2 · 3-5). PGlite 하나를 파일 전체가 같이 쓰고 시험마다 표를 비운다. */

// 비밀번호 비교는 진짜 그대로 돌리되, 무엇과 비교했는지 본다(없는 닉네임도 가짜 변환 값과 비교하는지)
vi.mock('./auth/password', async (importOriginal) => {
  const real = await importOriginal<typeof import('./auth/password')>();
  return { ...real, verifyPassword: vi.fn(real.verifyPassword) };
});

const { db, fill, count } = useMemoryDb();

/** 접속 주소 변환 값(ipSubject가 내는 값 자리 — 여기서는 아무 글자). */
const IP_A = 'ip-가';
const IP_B = 'ip-나';
/** 가입 브라우저 쿠키 변환 값(deviceSubject가 내는 값 자리). */
const DEVICE_A = 'device-가';
const DEVICE_B = 'device-나';
/** 한도 대상 변환 소금(배포는 LIMIT_SALT). */
const SALT = 'test-salt-0123456789';
/** 로그인 한도의 닉네임 대상(소금을 섞은 변환 값). */
const nick = (name: string) => nickSubject(nickKey(name), SALT);
const PW = '비밀번호-12345';
/** 몸통 상한(handlers.ts의 MAX_BODY)에 가까운 길이 — 처리기가 받을 수 있는 가장 긴 비밀번호 자리. */
const MAX_BODY_LIKE = 120_000;

/** 가입하고 열쇠를 돌려준다(실패하면 시험 실패). */
async function join(nick: string, pw = PW, ip = IP_A): Promise<string> {
  const r = await signup(db, nick, pw, ip, DEVICE_A);
  if (!r.ok) throw new Error(`가입 실패: ${r.error}`);
  return r.value.token;
}

describe('가입(signup)', () => {
  it('닉네임은 보이는 그대로(NFC·앞뒤 공백 제거) 저장, 비밀번호는 변환 값만, 로그인 열쇠는 SHA-256 값만', async () => {
    const r = await signup(db, '  Speed_Kim ', PW, IP_A, DEVICE_A);
    expect(r).toMatchObject({ ok: true, value: { nickname: 'Speed_Kim' } });
    if (!r.ok) return;
    expect(r.value.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const [p] = await db.query<{ id: number; nickname: string; nickname_key: string; pass_hash: string }>(`SELECT id, nickname, nickname_key, pass_hash FROM players`);
    expect(p).toMatchObject({ id: r.value.playerId, nickname: 'Speed_Kim', nickname_key: nickKey('Speed_Kim') });
    expect(p!.pass_hash).toMatch(/^scrypt\$/);
    expect(p!.pass_hash).not.toContain(PW);
    expect(await count(`SELECT count(*)::int AS n FROM sessions WHERE token_hash = $1`, [tokenHash(r.value.token)])).toBe(1);
  });

  it('풀어 쓴 한글도 완성형으로 저장', async () => {
    const r = await signup(db, '김선수'.normalize('NFD'), PW, IP_A, DEVICE_A);
    expect(r).toMatchObject({ ok: true, value: { nickname: '김선수' } });
  });

  it('대소문자만 다르거나 닮은 글자(l·1 → i, 0 → o)만 다른 이름 → taken', async () => {
    await join('Ian_Bob');
    expect(await signup(db, 'ian_bob', PW, IP_A, DEVICE_A)).toEqual({ ok: false, error: 'taken' });
    expect(await signup(db, 'lan_B0B', PW, IP_A, DEVICE_A)).toEqual({ ok: false, error: 'taken' });
    expect(await count(`SELECT count(*)::int AS n FROM players`)).toBe(1);
  });

  it('닉네임 규칙 위반 → nick + 첫 문제, 비밀번호 길이 → password + 문제(둘 다 한도를 쓰지 않는다)', async () => {
    expect(await signup(db, 'a', PW, IP_A, DEVICE_A)).toEqual({ ok: false, error: 'nick', detail: 'short' });
    expect(await signup(db, '-kim', PW, IP_A, DEVICE_A)).toEqual({ ok: false, error: 'nick', detail: 'edge' });
    expect(await signup(db, 'admin', PW, IP_A, DEVICE_A)).toEqual({ ok: false, error: 'nick', detail: 'banned' });
    expect(await signup(db, 'kim', '1234567', IP_A, DEVICE_A)).toEqual({ ok: false, error: 'password', detail: 'short' });
    expect(await signup(db, 'kim', 'x'.repeat(65), IP_A, DEVICE_A)).toEqual({ ok: false, error: 'password', detail: 'long' });
    expect(await count(`SELECT count(*)::int AS n FROM limits`)).toBe(0);
  });

  it('아주 흔하거나 닉네임과 같은 비밀번호로는 만들지 않는다 — 화면이 먼저 막으니 여기 오는 것은 규칙을 모르는 옛 탭이다: 새로 고치라고(version) 답한다', async () => {
    // 옛 탭은 password 답을 「8자 이상 입력해 주세요」로 읽는다(여덟 자를 넘긴 사람에게 틀린 말). version은 옛 탭도 「새로 고침한 뒤 다시」로 읽는다
    expect(await signup(db, 'kim', '12345678', IP_A, DEVICE_A)).toEqual({ ok: false, error: 'version', detail: 'common' });
    expect(await signup(db, 'Speed_Kim', 'speed_kim', IP_A, DEVICE_A)).toEqual({ ok: false, error: 'version', detail: 'nick' });
    expect(await count(`SELECT count(*)::int AS n FROM players`)).toBe(0);
    expect(await count(`SELECT count(*)::int AS n FROM limits`)).toBe(0);
  });

  it('접속 주소당 한 시간에 30번 — 31번째는 limited(다른 주소는 따로)', async () => {
    await fill('signupIp', IP_A, LIMITS.signupIp.max);
    expect(await signup(db, 'kim', PW, IP_A, DEVICE_A)).toEqual({ ok: false, error: 'limited', retryAfterSec: LIMITS.signupIp.windowSec });
    expect(await count(`SELECT count(*)::int AS n FROM players`)).toBe(0);
    expect((await signup(db, 'kim', PW, IP_B, DEVICE_A)).ok).toBe(true);
  });

  it('브라우저 쿠키 대상당 5번을 주소보다 먼저 센다 — 여섯째는 limited, 그 요청은 주소 몫을 쓰지 않는다', async () => {
    await fill('signupDevice', DEVICE_A, LIMITS.signupDevice.max);
    expect(await signup(db, 'kim', PW, IP_A, DEVICE_A)).toEqual({ ok: false, error: 'limited', retryAfterSec: LIMITS.signupDevice.windowSec });
    expect(await count(`SELECT count(*)::int AS n FROM limits WHERE kind = 'signupIp'`)).toBe(0);
    expect((await signup(db, 'kim', PW, IP_A, DEVICE_B)).ok).toBe(true);
  });

  it('브라우저 한도가 남아도 주소가 막히면 limited(주소 한도)', async () => {
    await fill('signupIp', IP_A, LIMITS.signupIp.max);
    expect(await signup(db, 'kim', PW, IP_A, DEVICE_A)).toEqual({ ok: false, error: 'limited', retryAfterSec: LIMITS.signupIp.windowSec });
  });

  it('브라우저 → 주소 둘 다 센다', async () => {
    await join('kim');
    expect(await db.query(`SELECT kind, subject FROM limits ORDER BY kind`)).toEqual([
      { kind: 'signupDevice', subject: DEVICE_A },
      { kind: 'signupIp', subject: IP_A },
    ]);
  });
});

describe('로그인(login)', () => {
  it('맞는 비밀번호 → 새 열쇠(기기마다 따로 — 앞 열쇠도 그대로 쓴다), 닉네임은 대소문자를 달리 쳐도 된다', async () => {
    const first = await join('Speed_Kim');
    const r = await login(db, 'speed_kim', PW, IP_A, SALT);
    expect(r).toMatchObject({ ok: true, value: { playerId: (await me(db, first))!.playerId, nickname: 'Speed_Kim' } });
    if (!r.ok) return;
    expect(r.value.token).not.toBe(first);
    expect(await me(db, first)).toMatchObject({ nickname: 'Speed_Kim' });
    expect(await me(db, r.value.token)).toMatchObject({ nickname: 'Speed_Kim' });
  });

  it('비밀번호를 풀어 쓴 한글로 쳐도 같은 비밀번호', async () => {
    await join('kim', '한글비밀번호입니다');
    expect((await login(db, 'kim', '한글비밀번호입니다'.normalize('NFD'), IP_A, SALT)).ok).toBe(true);
  });

  it('틀린 비밀번호와 없는 닉네임은 같은 auth(무엇이 틀렸는지 알려 주지 않는다)', async () => {
    await join('kim');
    expect(await login(db, 'kim', '틀린-비밀번호', IP_A, SALT)).toEqual({ ok: false, error: 'auth' });
    expect(await login(db, 'nobody', PW, IP_A, SALT)).toEqual({ ok: false, error: 'auth' });
    expect(await login(db, 'x'.repeat(13), PW, IP_A, SALT)).toEqual({ ok: false, error: 'auth' });
    expect(await login(db, '', PW, IP_A, SALT)).toEqual({ ok: false, error: 'auth' });
  });

  it('가입한 뒤에 금칙어가 된 이름(방장)도 그대로 들어온다', async () => {
    await db.query(`INSERT INTO players (nickname, nickname_key, pass_hash) VALUES ('방장', $1, $2)`, [nickKey('방장'), await hashPassword(PW)]);
    expect(await login(db, '방장', PW, IP_A, SALT)).toMatchObject({ ok: true, value: { nickname: '방장' } });
    expect(await signup(db, '방장1', PW, IP_A, DEVICE_A)).toEqual({ ok: false, error: 'nick', detail: 'banned' });
  });

  it('글자 종류·길이 규칙상 있을 수 없는 이름(NUL · 홑자모 · 공백 · 13자)은 DB에 묻지 않고 auth — 한도 기록도 남기지 않는다', async () => {
    for (const nick of ['kim\u0000', 'ㅋㅋ', 'kim lee', 'x'.repeat(13), '', ' ']) {
      expect(await login(db, nick, PW, IP_A, SALT), JSON.stringify(nick)).toEqual({ ok: false, error: 'auth' });
    }
    expect(await count(`SELECT count(*)::int AS n FROM limits`)).toBe(0);
  });

  it('가입할 수 없는 긴 비밀번호(65자 이상)는 한도·DB·비밀번호 맞춰 보기 없이 바로 auth', async () => {
    await join('kim');
    vi.mocked(verifyPassword).mockClear();
    for (const pw of ['x'.repeat(65), '가'.repeat(MAX_BODY_LIKE)]) expect(await login(db, 'kim', pw, IP_A, SALT)).toEqual({ ok: false, error: 'auth' });
    expect(verifyPassword).not.toHaveBeenCalled();
    expect(await count(`SELECT count(*)::int AS n FROM limits WHERE kind NOT LIKE 'signup%'`)).toBe(0);
  });

  it('길이는 가입 때와 같이 완성형으로 센다 — 64자 한글을 풀어 써서(128자) 쳐도 들어간다', async () => {
    const pw = '한글비밀번호짓기'.repeat(8);
    await join('kim', pw);
    expect((await login(db, 'kim', pw.normalize('NFD'), IP_A, SALT)).ok).toBe(true);
  });

  it('짧은 비밀번호는 거르지 않고 맞춰 본다(나중에 최소 길이를 올려도 예전에 가입한 비밀번호가 들어와야 한다)', async () => {
    await join('kim');
    vi.mocked(verifyPassword).mockClear();
    expect(await login(db, 'kim', 'short', IP_A, SALT)).toEqual({ ok: false, error: 'auth' });
    expect(verifyPassword).toHaveBeenCalledTimes(1);
  });

  it('흔한 비밀번호로 이미 만든 계정은 그대로 들어오고 지울 수 있다(새 규칙은 가입에만)', async () => {
    await db.query(`INSERT INTO players (nickname, nickname_key, pass_hash) VALUES ('옛계정', $1, $2)`, [nickKey('옛계정'), await hashPassword('12345678')]);
    const r = await login(db, '옛계정', '12345678', IP_A, SALT);
    expect(r).toMatchObject({ ok: true, value: { nickname: '옛계정' } });
    if (r.ok) expect(await deleteAccount(db, r.value.token, '12345678', IP_A, SALT)).toEqual({ ok: true, value: null });
  });

  it('없는 닉네임도 가짜 변환 값과 비밀번호를 맞춰 본다(응답 시간으로 가입 여부를 알 수 없게) — 있는 닉네임은 저장값과', async () => {
    await join('kim');
    const [{ pass_hash }] = (await db.query<{ pass_hash: string }>(`SELECT pass_hash FROM players`)) as [{ pass_hash: string }];
    vi.mocked(verifyPassword).mockClear();
    await login(db, 'nobody', '틀린-비밀번호', IP_A, SALT);
    await login(db, 'kim', '틀린-비밀번호', IP_A, SALT);
    expect(vi.mocked(verifyPassword).mock.calls).toEqual([
      ['틀린-비밀번호', DUMMY_HASH],
      ['틀린-비밀번호', pass_hash],
    ]);
  });

  it('가짜 변환 값은 실제 변환 값과 같은 변수·같은 길이(같은 시간이 걸린다 — 망가진 값이면 바로 거짓이 되어 시간이 갈린다)', async () => {
    const parts = (h: string) => h.split('$');
    const realHash = parts(await hashPassword(PW));
    const dummy = parts(DUMMY_HASH);
    expect(dummy.slice(0, 4)).toEqual(realHash.slice(0, 4));
    expect(dummy.slice(4).map((x) => x.length)).toEqual(realHash.slice(4).map((x) => x.length));
  });

  it('시도마다 비밀번호를 맞춰 보기 전에 센다 — (닉네임 + 주소)당 15분 10번: 막혀도 다른 주소에서는 들어간다', async () => {
    await join('kim');
    await fill('login', `${nick('kim')}:${IP_A}`, LIMITS.login.max - 1);
    expect(await login(db, 'kim', '틀린-비밀번호', IP_A, SALT)).toEqual({ ok: false, error: 'auth' }); // 열째
    expect(await login(db, 'KIM', PW, IP_A, SALT)).toEqual({ ok: false, error: 'limited', retryAfterSec: LIMITS.login.windowSec }); // 맞아도
    expect((await login(db, 'kim', PW, IP_B, SALT)).ok).toBe(true);
  });

  it('닉네임당(주소 무관) 15분 50번 — 넘으면 어느 주소에서도 limited', async () => {
    await join('kim');
    await fill('loginNick', nick('kim'), LIMITS.loginNick.max - 1);
    expect((await login(db, 'kim', PW, IP_A, SALT)).ok).toBe(true); // 쉰째
    expect(await login(db, 'kim', PW, IP_B, SALT)).toEqual({ ok: false, error: 'limited', retryAfterSec: LIMITS.loginNick.windowSec });
    expect(await login(db, 'lee', PW, IP_B, SALT)).toEqual({ ok: false, error: 'auth' }); // 다른 닉네임은 따로(없는 이름이라 auth)
  });

  it('주소당(닉네임 무관) 15분 100번을 먼저 센다 — 한 주소가 여러 닉네임을 두드리지 못하고, 막힌 시도는 닉네임 쪽 몫을 쓰지 않는다', async () => {
    await join('kim');
    await fill('loginIp', IP_A, LIMITS.loginIp.max);
    expect(await login(db, 'kim', PW, IP_A, SALT)).toEqual({ ok: false, error: 'limited', retryAfterSec: LIMITS.loginIp.windowSec });
    expect(await login(db, 'lee', PW, IP_A, SALT)).toEqual({ ok: false, error: 'limited', retryAfterSec: LIMITS.loginIp.windowSec });
    expect(await count(`SELECT count(*)::int AS n FROM limits WHERE kind IN ('login', 'loginNick')`)).toBe(0);
    expect((await login(db, 'kim', PW, IP_B, SALT)).ok).toBe(true);
  });

  it('한도 기록에는 친 닉네임 대신 소금을 섞은 변환 값만 남는다(주소와 같다 — 한 시간 뒤 지워진다)', async () => {
    await login(db, 'Speed_Kim', '틀린-비밀번호', IP_A, SALT);
    const rows = await db.query<{ kind: string; subject: string }>(`SELECT kind, subject FROM limits ORDER BY kind`);
    expect(rows).toEqual([
      { kind: 'login', subject: `${nick('Speed_Kim')}:${IP_A}` },
      { kind: 'loginIp', subject: IP_A },
      { kind: 'loginNick', subject: nick('Speed_Kim') },
    ]);
    for (const { subject } of rows) expect(subject.toLowerCase()).not.toContain('kim');
  });

  it('주소에서 막힌 시도는 닉네임 몫을 쓰지 않는다(한 주소가 남의 로그인을 모든 주소에서 막지 못한다)', async () => {
    await join('kim');
    await fill('login', `${nick('kim')}:${IP_A}`, LIMITS.login.max);
    for (let i = 0; i < 5; i++) await login(db, 'kim', '틀린-비밀번호', IP_A, SALT);
    expect(await count(`SELECT count(*)::int AS n FROM limits WHERE kind = 'loginNick'`)).toBe(0);
  });
});

describe('나(me) · 로그아웃(logout)', () => {
  it('열쇠가 없거나 모르는 열쇠 → undefined', async () => {
    expect(await me(db, undefined)).toBeUndefined();
    expect(await me(db, '없는-열쇠')).toBeUndefined();
  });

  it('하루 안에 다시 쓰면 그대로(renewed 거짓), 하루 넘게 지났으면 마지막 사용 시각을 새로 적고 renewed', async () => {
    const token = await join('kim');
    const [{ id }] = (await db.query<{ id: number }>(`SELECT id FROM players`)) as [{ id: number }];
    expect(await me(db, token)).toEqual({ playerId: id, nickname: 'kim', renewed: false });
    await db.query(`UPDATE sessions SET last_seen = now() - interval '2 days'`);
    expect(await me(db, token)).toEqual({ playerId: id, nickname: 'kim', renewed: true });
    expect(await count(`SELECT count(*)::int AS n FROM sessions WHERE last_seen > now() - interval '1 minute'`)).toBe(1);
    expect(await me(db, token)).toEqual({ playerId: id, nickname: 'kim', renewed: false });
  });

  it('마지막 사용에서 1년(365일) 지난 열쇠는 만료 — 그 줄도 지운다', async () => {
    const token = await join('kim');
    await db.query(`UPDATE sessions SET last_seen = now() - interval '366 days'`);
    expect(await me(db, token)).toBeUndefined();
    expect(await count(`SELECT count(*)::int AS n FROM sessions`)).toBe(0);
  });

  it('로그인하면 그 선수의 만료된 열쇠를 치운다', async () => {
    const old = await join('kim');
    await db.query(`UPDATE sessions SET last_seen = now() - interval '400 days' WHERE token_hash = $1`, [tokenHash(old)]);
    await login(db, 'kim', PW, IP_A, SALT);
    expect(await count(`SELECT count(*)::int AS n FROM sessions WHERE token_hash = $1`, [tokenHash(old)])).toBe(0);
    expect(await count(`SELECT count(*)::int AS n FROM sessions`)).toBe(1);
  });

  it('로그아웃 → 그 열쇠만 사라진다(다른 기기는 그대로)', async () => {
    const a = await join('kim');
    const r = await login(db, 'kim', PW, IP_A, SALT);
    if (!r.ok) throw new Error('로그인 실패');
    await logout(db, a);
    expect(await me(db, a)).toBeUndefined();
    expect(await me(db, r.value.token)).toMatchObject({ nickname: 'kim' });
  });
});

describe('계정 지우기(deleteAccount)', () => {
  it('로그인 안 함 → auth', async () => {
    expect(await deleteAccount(db, undefined, PW, IP_A, SALT)).toEqual({ ok: false, error: 'auth' });
    expect(await deleteAccount(db, '없는-열쇠', PW, IP_A, SALT)).toEqual({ ok: false, error: 'auth' });
  });

  it('틀린 비밀번호 → auth(detail password — 로그인이 풀린 것과 가른다), 아무것도 지우지 않는다', async () => {
    const token = await join('kim');
    expect(await deleteAccount(db, token, '틀린-비밀번호', IP_A, SALT)).toEqual({ ok: false, error: 'auth', detail: 'password' });
    expect(await me(db, token)).toMatchObject({ nickname: 'kim' });
  });

  it('맞는 비밀번호 → 선수·모든 열쇠·기록이 함께 사라지고, 같은 닉네임으로 다시 가입할 수 있다', async () => {
    const token = await join('kim');
    const [{ id }] = (await db.query<{ id: number }>(`SELECT id FROM players`)) as [{ id: number }];
    await login(db, 'kim', PW, IP_A, SALT);
    await db.query(
      `INSERT INTO records (player_id, sim_version, track_id, surface, car_id, car_class, assists, lap_ms, inputs) VALUES ($1, 2, 'coast', 'dry', 'porsche-911-gt3-rs', 'A', 0, 70000, 'x')`,
      [id],
    );
    expect(await deleteAccount(db, token, PW, IP_A, SALT)).toEqual({ ok: true, value: null });
    for (const t of ['players', 'sessions', 'records']) expect(await count(`SELECT count(*)::int AS n FROM ${t}`), t).toBe(0);
    expect((await signup(db, 'KIM', PW, IP_A, DEVICE_A)).ok).toBe(true);
  });

  it('가입할 수 없는 긴 비밀번호 → 한도·비밀번호 맞춰 보기 없이 auth(detail password), 아무것도 지우지 않는다', async () => {
    const token = await join('kim');
    vi.mocked(verifyPassword).mockClear();
    expect(await deleteAccount(db, token, 'x'.repeat(65), IP_A, SALT)).toEqual({ ok: false, error: 'auth', detail: 'password' });
    expect(verifyPassword).not.toHaveBeenCalled();
    expect(await count(`SELECT count(*)::int AS n FROM limits WHERE kind NOT LIKE 'signup%'`)).toBe(0);
    expect(await me(db, token)).toMatchObject({ nickname: 'kim' });
  });

  it('비밀번호를 맞춰 보기 전에 로그인과 같은 한도를 쓴다(훔친 열쇠로 비밀번호를 두드리지 못한다)', async () => {
    const token = await join('kim');
    await fill('login', `${nick('kim')}:${IP_A}`, LIMITS.login.max);
    expect(await deleteAccount(db, token, PW, IP_A, SALT)).toEqual({ ok: false, error: 'limited', retryAfterSec: LIMITS.login.windowSec });
    expect(await me(db, token)).toMatchObject({ nickname: 'kim' });
  });
});

describe('닉네임 확인(nickAvailable — 입력 중 바로 알리기)', () => {
  it('규칙 위반 → nick + 첫 문제(한도를 쓰지 않는다 — 규칙은 브라우저도 먼저 본다)', async () => {
    expect(await nickAvailable(db, 'a', IP_A)).toEqual({ ok: false, error: 'nick', detail: 'short' });
    expect(await nickAvailable(db, 'ㅋㅋ', IP_A)).toEqual({ ok: false, error: 'nick', detail: 'chars' });
    expect(await count(`SELECT count(*)::int AS n FROM limits`)).toBe(0);
  });

  it('이미 있는 이름(대소문자·닮은 글자) → taken, 없으면 보이는 꼴과 함께 ok', async () => {
    await join('Ian_Bob');
    expect(await nickAvailable(db, 'lan_b0b', IP_A)).toEqual({ ok: false, error: 'taken' });
    expect(await nickAvailable(db, ' 새선수 ', IP_A)).toEqual({ ok: true, value: { nickname: '새선수' } });
  });

  it('접속 주소당 한 시간 120번', async () => {
    await fill('nickCheck', IP_A, LIMITS.nickCheck.max);
    expect(await nickAvailable(db, 'kim', IP_A)).toEqual({ ok: false, error: 'limited', retryAfterSec: LIMITS.nickCheck.windowSec });
    expect((await nickAvailable(db, 'kim', IP_B)).ok).toBe(true);
  });
});
