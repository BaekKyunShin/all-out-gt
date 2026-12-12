import { createHash } from 'node:crypto';
import type { Db } from './db/db';

/**
 * 횟수 제한(설계 3-5). 대상(subject)은 종류마다: 로그인 실패 = 닉네임 키(nickKey), 가입·닉네임 확인 = 접속 주소 변환 값(ipSubject),
 * 올리기 = 선수 번호. 모든 창은 한 시간 안이어야 한다 — 세기 전에 한 시간 지난 줄을 지운다.
 */
export const LIMITS = {
  loginFail: { max: 10, windowSec: 15 * 60 },
  signup: { max: 5, windowSec: 3600 },
  /** 입력 중 바로 알리기(설계 2-0)가 글자를 칠 때마다 묻는다 — 넉넉히. */
  nickCheck: { max: 120, windowSec: 3600 },
  submit: { max: 60, windowSec: 3600 },
} as const;
export type LimitKind = keyof typeof LIMITS;

/** 한도에 닿았는가(세기만 — 기록은 note가). 먼저 한 시간 지난 줄을 지운다(접속 주소 변환 값도 한 시간만 남는다). */
export async function limited(db: Db, kind: LimitKind, subject: string): Promise<boolean> {
  await db.query(`DELETE FROM limits WHERE at < now() - interval '1 hour'`);
  const { max, windowSec } = LIMITS[kind];
  const [row] = await db.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM limits WHERE kind = $1 AND subject = $2 AND at > now() - make_interval(secs => $3)`,
    [kind, subject, windowSec],
  );
  return (row?.n ?? 0) >= max;
}

/** 한 번 썼다고 적는다. */
export async function note(db: Db, kind: LimitKind, subject: string): Promise<void> {
  await db.query(`INSERT INTO limits (kind, subject) VALUES ($1, $2)`, [kind, subject]);
}

/**
 * 접속 주소 → 비밀 소금을 섞은 SHA-256 hex(원래 주소는 어디에도 남기지 않는다). 주소는 x-forwarded-for의 첫 값,
 * 없으면 x-real-ip — 배포(Vercel)에서는 플랫폼이 이 머리글을 덮어써서 브라우저가 속일 수 없다. 둘 다 없으면 모두 한 대상(unknown).
 */
export function ipSubject(req: Request, salt: string): string {
  const forwarded = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim();
  const ip = forwarded || req.headers.get('x-real-ip')?.trim() || 'unknown';
  return createHash('sha256').update(salt + ip).digest('hex');
}
