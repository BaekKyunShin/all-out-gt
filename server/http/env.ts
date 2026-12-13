import { neonDb } from '../db/db';
import { MIN_SALT } from '../limits';
import type { Deps } from './handlers';

/**
 * 배포(Vercel 함수)의 처리기 준비물을 환경 변수로 만든다: DATABASE_URL(Neon 접속 문자열) · LIMIT_SALT(접속 주소 변환 소금, 16자 이상의
 * 무작위 비밀값) · ALLOWED_ORIGINS(선택 — 공개 출처 말고도 받을 Origin, 쉼표로 나눔. 예: https://all-out-gt.vercel.app).
 * 가져올 때는 아무것도 하지 않는다(설정이 모자라도 함수가 뜨고, 처리기가 500으로 답한다 — handlers.ts).
 * 로그에 접속 문자열·소금 값은 남기지 않는다(설계 6절).
 */

/**
 * Neon 드라이버와 같은 규칙으로 접속 문자열을 미리 본다(postgres(ql):// + 사용자 · 호스트 · DB 이름). 드라이버는 첫 질의 때에야 보고,
 * 틀리면 오류 문장에 접속 문자열(비밀번호 포함)을 그대로 싣는다 — 처리기가 그 문장을 로그에 남기지 않게 여기서 먼저 거른다.
 */
function validDbUrl(url: string): boolean {
  try {
    const { protocol } = new URL(url);
    if (protocol !== 'postgres:' && protocol !== 'postgresql:') return false;
    const { username, hostname, pathname } = new URL(`http:${url.slice(protocol.length)}`);
    return !!username && !!hostname && hostname !== '-' && !!pathname && pathname !== '/';
  } catch {
    return false;
  }
}

export function depsFromEnv(env: Readonly<Record<string, string | undefined>>): { deps: Deps } | { problem: string } {
  const url = env.DATABASE_URL;
  const salt = env.LIMIT_SALT;
  if (!url) return { problem: 'DATABASE_URL이 없다' };
  if (!validDbUrl(url)) return { problem: 'DATABASE_URL 형식이 틀렸다(postgresql://사용자:비밀번호@호스트/DB)' };
  if (!salt || salt.length < MIN_SALT) return { problem: `LIMIT_SALT가 없거나 ${MIN_SALT}자보다 짧다` };
  const allowed = origins(env.ALLOWED_ORIGINS ?? '');
  if (allowed === null) return { problem: 'ALLOWED_ORIGINS에 출처(https://호스트)가 아닌 값이 있다' };
  // 공개 주소는 https뿐 — 쿠키의 Secure를 앞단 머리글(x-forwarded-proto)로 가늠하지 않고 늘 붙인다
  const deps: Deps = { db: neonDb(url), ipSalt: salt, secureCookies: true };
  if (allowed.length) deps.allowedOrigins = allowed;
  return { deps };
}

/** 쉼표로 나눈 출처 목록 → 출처 꼴(소문자·기본 포트 정리). 빈 칸은 건너뛰고, 주소가 아닌 값이 있으면 null. */
function origins(list: string): string[] | null {
  const out: string[] = [];
  for (const raw of list.split(',').map((x) => x.trim()).filter(Boolean)) {
    try {
      const { protocol, origin } = new URL(raw);
      if (protocol !== 'https:' && protocol !== 'http:') return null;
      out.push(origin);
    } catch {
      return null;
    }
  }
  return out;
}

let ready: Deps | undefined;

/** 함수 인스턴스가 다시 쓰이는 동안(Fluid compute) 한 번만 만든다. 모자라면 undefined + 요청마다 로그 한 줄(설정을 고치면 다음 배포에서 풀린다). */
export function deploymentDeps(): Deps | undefined {
  if (ready) return ready;
  const r = depsFromEnv(process.env);
  if ('problem' in r) {
    console.error(`[api] 서버 설정 오류: ${r.problem}`);
    return undefined;
  }
  return (ready = r.deps);
}
