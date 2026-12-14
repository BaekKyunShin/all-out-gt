import { checkNick, nickKey, normalizeNick, type NickProblem } from '../src/online/nickname';
import { checkPassword } from '../src/online/password';
import { hashPassword, verifyPassword } from './auth/password';
import { newToken, tokenHash } from './auth/token';
import { isUniqueViolation, type Db } from './db/db';
import { firstBlocked, hit, LIMITS, nickSubject, type LimitKind } from './limits';

/**
 * 계정(설계 2-1 · 3-2 · 3-5): 가입 · 로그인 · 로그아웃 · 나 · 지우기 · 닉네임 확인. 모두 db를 받고, 열쇠는 원래 값을 돌려주기만 한다
 * (쿠키에 싣는 것은 HTTP 처리기). DB에는 열쇠의 SHA-256 값만 둔다. `ip`는 접속 주소 변환 값(limits.ts의 ipSubject), `salt`는 그 변환에
 * 쓴 소금 — 로그인 한도의 닉네임 쪽 대상도 이것으로 변환한다(nickSubject).
 * Neon HTTP에는 대화형 트랜잭션이 없어 여러 단계는 CTE 한 문장으로 쓴다.
 */

/** body는 레이스 판 올리기(myRecords.ts)의 몸통 검사 실패. */
export type AccountError = 'nick' | 'password' | 'taken' | 'auth' | 'limited' | 'body';
/** 실패의 detail: nick → NickProblem · password → PasswordProblem · auth → 'password'(지우기에서 비밀번호만 틀림). */
export type Outcome<T> = { ok: true; value: T } | { ok: false; error: AccountError; detail?: string; retryAfterSec?: number };
type Failure = Extract<Outcome<never>, { ok: false }>;

/** 가입·로그인 성공: 선수 번호 · 보이는 닉네임 · 새 로그인 열쇠(원래 값 — 쿠키에 싣는 것은 HTTP 처리기). */
export interface SignedIn {
  playerId: number;
  nickname: string;
  token: string;
}

const fail = (error: AccountError, detail?: string): Failure => (detail === undefined ? { ok: false, error } : { ok: false, error, detail });
/** 한도에 걸림. 다시 해 볼 때까지는 그 한도의 창 길이(위쪽 어림 — 창 안의 가장 오랜 기록이 빠지면 더 일찍 풀린다). */
export const limited = (kind: LimitKind): Failure => ({ ok: false, error: 'limited', retryAfterSec: LIMITS[kind].windowSec });

/**
 * 없는 닉네임으로 로그인할 때 비밀번호를 맞춰 볼 가짜 변환 값(실제 값과 같은 변수 — 같은 시간이 걸린다).
 * 이게 없으면 없는 닉네임만 바로 답해, 응답 시간으로 가입 여부를 알 수 있다. 원래 비밀번호는 아무도 모른다(버린 무작위 값).
 */
export const DUMMY_HASH = 'scrypt$16384$8$5$UfvJtwd+dn6tsu2aJqjc/A==$atGN2+ro2o+Z9IL+VvDmdlUirxtgxsfdEM9JxxDc8UI=';

/**
 * 로그인 한도(설계 3-5)를 비밀번호를 맞춰 보기 전에 센다: 주소 → (닉네임 + 주소) → 닉네임. 앞에서 막히면 뒤는 세지 않는다 —
 * 한 주소에서 남의 닉네임을 두드려도 닉네임 한도(모든 주소에서 막힘)를 채우지 못한다(주소 다섯 곳은 있어야 한다).
 * 닉네임 쪽은 키를 소금과 함께 변환한 값으로 적는다(친 글자를 남기지 않는다).
 */
async function loginLimited(db: Db, key: string, ip: string, salt: string): Promise<Failure | undefined> {
  const nick = nickSubject(key, salt);
  const blocked = await firstBlocked(db, [
    ['loginIp', ip],
    ['login', `${nick}:${ip}`],
    ['loginNick', nick],
  ]);
  return blocked && limited(blocked);
}

/** 닉네임을 쓸 수 있는가(입력 중 바로 알리기 — 설계 2-0). 규칙 위반은 DB·한도 없이 답한다(브라우저도 같은 규칙을 먼저 본다). */
export async function nickAvailable(db: Db, raw: string, ip: string): Promise<Outcome<{ nickname: string }>> {
  const problem = checkNick(raw);
  if (problem) return fail('nick', problem);
  if (await hit(db, 'nickCheck', ip)) return limited('nickCheck');
  const [taken] = await db.query(`SELECT 1 FROM players WHERE nickname_key = $1`, [nickKey(raw)]);
  return taken ? fail('taken') : { ok: true, value: { nickname: normalizeNick(raw) } };
}

/**
 * 가입하고 바로 로그인한다. 규칙(닉네임·비밀번호 길이)을 먼저 보고 — 친 글자를 고치는 데 가입 한도를 쓰지 않게 — 그다음 한도 → 변환 →
 * 선수와 열쇠를 한 문장으로 넣는다. 같은 키(대소문자·닮은 글자만 다름)가 있으면 고유 키 위반 → taken.
 */
export async function signup(db: Db, raw: string, pw: string, ip: string): Promise<Outcome<SignedIn>> {
  const nickProblem = checkNick(raw);
  if (nickProblem) return fail('nick', nickProblem);
  const pwProblem = checkPassword(pw);
  if (pwProblem) return fail('password', pwProblem);
  if (await hit(db, 'signup', ip)) return limited('signup');
  const nickname = normalizeNick(raw);
  const token = newToken();
  try {
    const [row] = await db.query<{ player_id: number }>(
      `WITH p AS (INSERT INTO players (nickname, nickname_key, pass_hash) VALUES ($1, $2, $3) RETURNING id)
       INSERT INTO sessions (token_hash, player_id) SELECT $4, id FROM p RETURNING player_id`,
      [nickname, nickKey(raw), await hashPassword(pw), tokenHash(token)],
    );
    return { ok: true, value: { playerId: row!.player_id, nickname, token } };
  } catch (e) {
    if (isUniqueViolation(e)) return fail('taken');
    throw e;
  }
}

/** 글자 종류·길이 규칙(checkNick이 이 순서로 먼저 본다) — 바뀌지 않는 규칙이라 이것에 걸리는 이름은 가입된 적이 없다. */
const NEVER_SIGNED_UP: ReadonlySet<NickProblem | undefined> = new Set(['short', 'long', 'chars']);

/**
 * 가입할 수 없는 긴 비밀번호(가입과 같은 checkPassword — 완성형으로 센다): 맞을 수 없으니 한도·DB·scrypt 없이 바로 틀렸다고 답한다.
 * 짧은 쪽은 거르지 않는다 — 나중에 최소 길이를 올려도 예전에 가입한 비밀번호가 들어와야 한다(최대 길이를 내리면 이 검사도 함께 본다).
 */
const tooLong = (pw: string): boolean => checkPassword(pw) === 'long';

/**
 * 로그인: 한도 → 선수 찾기 → 비밀번호 맞춰 보기 → 새 열쇠(기기마다 따로 — 다른 기기의 열쇠는 그대로). 닉네임이 없어도 가짜 값과 맞춰 보고,
 * 없는 닉네임과 틀린 비밀번호를 같은 auth로 답한다(무엇이 틀렸는지 알려 주지 않는다). 글자 종류·길이 규칙에 걸리는 이름(NUL·홑자모·공백·
 * 13자 이상 등)과 가입할 수 없는 긴 비밀번호(tooLong)는 DB에 묻지 않고 바로 auth — Postgres TEXT는 NUL을 받지 않고, 한도 기록에 긴 글자를
 * 적지 않게. 기호 자리·금칙어 규칙으로는 거르지 않는다(금칙어는 나중에 늘 수 있다 — 예전에 가입한 이름도 들어와야 한다). 새 열쇠를 넣으면서
 * 그 선수의 만료된 열쇠를 치운다.
 */
export async function login(db: Db, raw: string, pw: string, ip: string, salt: string): Promise<Outcome<SignedIn>> {
  if (NEVER_SIGNED_UP.has(checkNick(raw)) || tooLong(pw)) return fail('auth');
  const key = nickKey(raw);
  const over = await loginLimited(db, key, ip, salt);
  if (over) return over;
  const [p] = await db.query<{ id: number; nickname: string; pass_hash: string }>(`SELECT id, nickname, pass_hash FROM players WHERE nickname_key = $1`, [key]);
  const match = await verifyPassword(pw, p?.pass_hash ?? DUMMY_HASH);
  if (!p || !match) return fail('auth');
  const token = newToken();
  await db.query(
    `WITH gone AS (DELETE FROM sessions WHERE player_id = $1 AND last_seen <= now() - interval '365 days')
     INSERT INTO sessions (token_hash, player_id) VALUES ($2, $1)`,
    [p.id, tokenHash(token)],
  );
  return { ok: true, value: { playerId: p.id, nickname: p.nickname, token } };
}

/** 이 열쇠만 지운다(다른 기기는 로그인 그대로). 열쇠가 없거나 모르는 열쇠면 할 일 없음. */
export async function logout(db: Db, token: string | undefined): Promise<void> {
  if (token) await db.query(`DELETE FROM sessions WHERE token_hash = $1`, [tokenHash(token)]);
}

interface Session {
  playerId: number;
  nickname: string;
  key: string;
  passHash: string;
  renewed: boolean;
}

/**
 * 열쇠 → 선수(한 문장). 마지막 사용에서 365일이 지난 열쇠는 만료(그 줄도 지운다). 마지막 사용이 하루보다 오래면 지금으로 새로 적고
 * renewed(HTTP 처리기가 쿠키를 다시 준다 — 브라우저 쪽 1년도 마지막 사용부터 센다, 설계 3-2). 같은 문장의 CTE는 바뀌기 전 표를 보므로
 * 본문의 SELECT는 지우기·새로 적기와 상관없이 원래 줄을 읽는다.
 */
async function session(db: Db, token: string | undefined): Promise<Session | undefined> {
  if (!token) return undefined;
  const [row] = await db.query<{ player_id: number; nickname: string; nickname_key: string; pass_hash: string; renewed: boolean }>(
    `WITH gone AS (
       DELETE FROM sessions WHERE token_hash = $1 AND last_seen <= now() - interval '365 days'
     ), touched AS (
       UPDATE sessions SET last_seen = now()
       WHERE token_hash = $1 AND last_seen < now() - interval '1 day' AND last_seen > now() - interval '365 days'
       RETURNING 1
     )
     SELECT s.player_id, p.nickname, p.nickname_key, p.pass_hash, EXISTS (SELECT 1 FROM touched) AS renewed
     FROM sessions s JOIN players p ON p.id = s.player_id
     WHERE s.token_hash = $1 AND s.last_seen > now() - interval '365 days'`,
    [tokenHash(token)],
  );
  return row && { playerId: row.player_id, nickname: row.nickname, key: row.nickname_key, passHash: row.pass_hash, renewed: row.renewed };
}

/** 로그인한 선수(없거나 만료면 undefined). renewed면 HTTP 처리기가 쿠키를 다시 준다. */
export async function me(db: Db, token: string | undefined): Promise<{ playerId: number; nickname: string; renewed: boolean } | undefined> {
  const s = await session(db, token);
  return s && { playerId: s.playerId, nickname: s.nickname, renewed: s.renewed };
}

/**
 * 계정 지우기(설계 2-4): 로그인 확인 → 로그인과 같은 한도(훔친 열쇠로 비밀번호를 두드리지 못하게) → 비밀번호 → 선수를 지운다
 * (열쇠·기록은 CASCADE). 로그인이 풀렸으면 auth, 비밀번호만 틀렸으면 auth + detail 'password'(브라우저가 둘을 가른다).
 * 가입할 수 없는 긴 비밀번호는 한도·scrypt 없이 바로 비밀번호 틀림.
 */
export async function deleteAccount(db: Db, token: string | undefined, pw: string, ip: string, salt: string): Promise<Outcome<null>> {
  const s = await session(db, token);
  if (!s) return fail('auth');
  if (tooLong(pw)) return fail('auth', 'password');
  const over = await loginLimited(db, s.key, ip, salt);
  if (over) return over;
  if (!(await verifyPassword(pw, s.passHash))) return fail('auth', 'password');
  await db.query(`DELETE FROM players WHERE id = $1`, [s.playerId]);
  return { ok: true, value: null };
}
