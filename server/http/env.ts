import { ROOM_SECRET_MIN } from '../../src/online/room/ticket';
import { neonDb } from '../db/db';
import { validDbUrl } from '../db/url';
import { MIN_SALT } from '../limits';
import { peekRoom, type RoomServer } from '../rooms';
import type { Deps } from './handlers';

/**
 * 배포(Vercel 함수)의 처리기 준비물을 환경 변수로 만든다: DATABASE_URL(Neon 접속 문자열) · LIMIT_SALT(접속 주소 변환 소금, 16자 이상의
 * 무작위 비밀값) · ALLOWED_ORIGINS(선택 — 공개 출처 말고도 받을 Origin, 쉼표로 나눔. 예: https://all-out-gt.vercel.app).
 * 친구 방(server/rooms.ts)은 셋을 더 본다: ROOM_URL(방 서버의 소켓 주소 wss://호스트 — 입장권과 함께 브라우저에 준다. ws://는 이 컴퓨터만) · ROOM_SECRET(입장권 비밀값,
 * 32자 이상 무작위, 앞뒤 빈칸 없이 — 방 서버에 둔 값과 같아야 한다) · ROOM_OFF(선택 — 1이면 방을 끈다: 입장권을 주지 않는다). 이 셋이 빠지거나 틀려도
 * 방 길만 503 room이고 나머지 경로는 그대로 돈다.
 * 가져올 때는 아무것도 하지 않는다(설정이 모자라도 함수가 뜨고, 처리기가 500으로 답한다 — handlers.ts).
 * 로그에 접속 문자열·소금·방 비밀값은 남기지 않는다(설계 6절). 접속 문자열은 드라이버와 같은 규칙으로 먼저 거른다(server/db/url.ts —
 * 틀린 값은 드라이버가 오류 문장에 비밀번호째 싣는다).
 */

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
  const room = roomFromEnv(env);
  if (typeof room === 'string') deps.roomProblem = room;
  else if (room) deps.room = room;
  return { deps };
}

/** 방 서버 설정. 일부러 껐으면(ROOM_OFF=1) undefined, 빠지거나 틀리면 까닭(글자). */
function roomFromEnv(env: Readonly<Record<string, string | undefined>>): RoomServer | string | undefined {
  const off = env.ROOM_OFF ?? '';
  if (off === '1') return undefined;
  // 급히 끄려고 true처럼 적은 값을 켜짐으로 읽지 않는다
  if (off !== '' && off !== '0') return 'ROOM_OFF는 1이거나 비워 둔다';
  const url = roomUrl(env.ROOM_URL ?? '');
  const secret = env.ROOM_SECRET;
  if (!url) return 'ROOM_URL이 없거나 소켓 주소(wss://호스트)가 아니다';
  if (!secret || secret.length < ROOM_SECRET_MIN) return `ROOM_SECRET이 없거나 ${ROOM_SECRET_MIN}자보다 짧다`;
  // 붙여 넣다 딸려 온 줄바꿈이 있으면 방 서버의 값과 어긋난 채 돌아 모든 입장이 거절된다
  if (secret !== secret.trim()) return 'ROOM_SECRET 앞뒤에 빈칸이나 줄바꿈이 있다';
  return { url, secret, peek: peekRoom(url) };
}

/** 암호화하지 않는 ws://를 받는 호스트(이 컴퓨터). */
const LOCAL: readonly string[] = ['localhost', '127.0.0.1'];

/** 소켓 주소(끝의 /는 뗀다 — 뒤에 /ws · /peek이 붙는다). wss://가 아니거나(이 컴퓨터는 ws://도) ? · # 뒤가 있으면 undefined. */
function roomUrl(raw: string): string | undefined {
  try {
    const { protocol, hostname, origin, pathname, search, hash } = new URL(raw);
    const safe = protocol === 'wss:' || (protocol === 'ws:' && LOCAL.includes(hostname));
    if (!safe || search || hash) return undefined;
    return origin + pathname.replace(/\/+$/, '');
  } catch {
    return undefined;
  }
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
