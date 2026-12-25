import { createHash } from 'node:crypto';
import { isIPv4, isIPv6 } from 'node:net';
import type { Db } from './db/db';

/**
 * 횟수 제한(설계 3-5). 대상(subject)은 종류마다 다르다(주석). 모든 창은 한 시간 안이어야 한다 — 셀 때 한 시간 지난 줄을 지운다.
 */
export const LIMITS = {
  /**
   * 로그인 시도 — 접속 주소 변환 값당(닉네임 무관). 아래 둘보다 먼저 센다: 한 주소가 닉네임을 바꿔 가며 여러 계정을 두드리는 것을 막고,
   * 여기서 막힌 시도는 닉네임 쪽 한도를 쓰지 않는다. 계정 지우기의 비밀번호 확인도 같은 세 한도를 쓴다.
   */
  loginIp: { max: 100, windowSec: 15 * 60 },
  /**
   * 로그인 시도 — (닉네임 키 변환 값 + 접속 주소 변환 값)당. 비밀번호를 맞춰 보기(scrypt) 전에 센다(맞든 틀리든 한 번).
   * 주소를 같이 묶어서, 남이 내 닉네임으로 일부러 틀려 내 로그인을 막는 일이 그 사람 주소에서만 일어난다.
   */
  login: { max: 10, windowSec: 15 * 60 },
  /** 로그인 시도 — 닉네임 키 변환 값(nickSubject)당(주소 무관). 여러 주소(봇넷)로 한 계정의 비밀번호를 두드리는 것을 막는다. */
  loginNick: { max: 50, windowSec: 15 * 60 },
  /**
   * 가입 — 가입 브라우저 쿠키 변환 값(deviceSubject)당. 주소 한도보다 먼저 센다(여기서 막힌 요청은 주소 몫을 쓰지 않는다). 쿠키 없이 온
   * 가입은 답에 붙일 새 값으로 센다. 쿠키를 지우면 피할 수 있지만, 보통 브라우저 하나가 계정을 쌓는 일을 주소 한도보다 일찍 막는다.
   */
  signupDevice: { max: 5, windowSec: 3600 },
  /** 가입 — 접속 주소 변환 값당. 한 집·PC방처럼 주소를 같이 쓰는 여러 브라우저를 위해 넉넉히(쿠키를 지우며 피하는 가입도 여기서 막힌다). */
  signupIp: { max: 30, windowSec: 3600 },
  /** 닉네임 확인 — 접속 주소 변환 값당. 입력 중 바로 알리기(설계 2-0)가 글자를 칠 때마다 묻는다 — 넉넉히. */
  nickCheck: { max: 120, windowSec: 3600 },
  /**
   * 기록 올리기 — 선수 번호당. 로그인하면 이 기기의 차별 최고(트랙 4 × 노면 3 × 차 12 = 144개까지)를 한꺼번에 올리므로(설계 2-2) 그보다 넉넉히.
   * 걸리면 올리는 쪽(src/online/uploader.ts)은 '못 올림'으로 두고 올릴 차례에 남긴다 — Retry-After를 기다리지 않고 다음에 올릴 때
   * (다시 로그인한 뒤 · 다른 판이 순위에 오른 뒤) 다시 보낸다.
   */
  submit: { max: 200, windowSec: 3600 },
  /**
   * 기록 올리기 — 접속 주소 변환 값당(선수 무관). 선수 한도보다 먼저, 검증(서버가 다시 달리기 — 한 건에 CPU 최대 약 0.1초 — M4 Pro에서 잰 값) 전에 센다:
   * 한 주소가 가입 한도로 계정을 쌓아 가도 다시 달리기 CPU는 주소당 한 시간 600건(약 60초)을 넘지 않는다.
   * 600 = 첫 로그인 한꺼번에 올리기(최대 144건) 넷 — 한 집·PC방처럼 주소를 같이 쓰는 몇 명은 그대로 올리고, 넘친 몫은 다음에 올릴 때 다시 보낸다.
   * 여기서 막힌 요청은 선수 몫을 쓰지 않는다.
   */
  submitIp: { max: 600, windowSec: 3600 },
  /** 레이스 판 올리기 — 선수 번호당. 한 판이 1분 넘게 걸리고 못 올린 판은 브라우저가 쌓았다 다시 보낸다(트랙 수와 상관없다). */
  race: { max: 100, windowSec: 3600 },
  /** 레이스 판 올리기 — 접속 주소 변환 값당(선수 무관). 선수 한도보다 먼저 센다(여기서 막힌 요청은 선수 몫을 쓰지 않는다). */
  raceIp: { max: 300, windowSec: 3600 },
  /**
   * 「내 기록」 받기(GET /api/records — 랩만, 다 찬 계정 약 16KB) — 선수 번호당. DB 송신(Neon 무료 한 달 5GB)과 함수 호출을 지킨다.
   * 게임이 묻는 때(src/online/recordSync.ts · src/app/App.ts): 페이지를 열 때 한 번(못 보낸 레이스 판을 보냈으면 한 번 더) · 로그인·다른 탭 로그인 때 한 번 ·
   * 못 받은 채 끝낸 레이스마다 한두 번 · 기록 화면의 「다시 불러오기」, 랜딩은 열 때 한 번 — 같은 몫을 쓴다(랜딩 다음엔 많아야 게임을 한 번 연다).
   * 새로 고침을 자주 해도 한 시간 스무 번 안팎이라 세 배쯤 둔다. 걸려도 게임은 이 PC 사본을 그대로 보이고(「못 받음」) 판 보내기·올리기는 이어 간다.
   * 막힌 요청도 세므로, 못 받은 채 레이스를 쉬지 않고 이어 가면(판마다 한두 번) 그동안은 계속 막힐 수 있다 — 한도에 닿는 것 자체가 드문 일이라 받아들인다.
   */
  myRecords: { max: 60, windowSec: 3600 },
  /**
   * 「내 기록」 받기 — 접속 주소 변환 값당(선수 무관). 선수 한도보다 먼저 센다(여기서 막힌 요청은 선수 몫을 쓰지 않는다).
   * 한 집·PC방처럼 주소를 같이 쓰는 사람들을 위해 선수 한도의 열 배(자리 100개 PC방이 한 시간에 한 사람 여섯 번).
   */
  myRecordsIp: { max: 600, windowSec: 3600 },
  /**
   * 코스 최고의 조작 기록 받기(GET /api/records?track=&surface= — 한 줄 정상 3.7~17K자, 상한 약 121K자) — 선수 번호당. 「내 기록」과 따로 센다.
   * 게임이 묻는 때(src/app/rebuildQueue.ts): 다른 PC에서 받은 칸 최고를 이 PC에서 처음 되살릴 때 칸마다 한 번(받은 조작 기록은 사본에 남는다) —
   * 정상은 PC마다 많아야 칸 12개(트랙 4 × 노면 3) × 한 번 + 못 받은 칸의 새로 고침 뒤 재시도(그 페이지 동안은 다시 묻지 않는다), 다른 PC에서 그 칸을
   * 더 빠르게 깨면 그 칸 한 번 더. 새 PC 몇 대를 오가도 한 시간 스무 번 안팎이라 세 배쯤 둔다.
   * 걸리면 그 칸은 그 페이지 동안 반투명한 차 없이 겨룬다(목표 랩은 「내 기록」으로 알아 결과 판정은 그대로).
   */
  myInputs: { max: 60, windowSec: 3600 },
  /**
   * 상대 기록 받기(GET /api/board?…&rival= — 남의 줄 + 조작 기록, 한 줄 정상 3.7~17K자, 상한 약 121K자) — 선수 번호당. 코스 최고 받기와 따로 센다.
   * 게임이 묻는 때(src/app/rivalGhost.ts): 랭킹에서 남의 줄을 상대로 고를 때 한 번(같은 페이지에서 같은 상대·같은 랩은 다시 묻지 않는다 — 메모리에 둔다).
   * 상대를 바꿔 가며 여러 번 겨뤄도 한 시간 스무 번 안팎이라 코스 최고 받기와 같은 크기. 걸리면 그 상대는 못 받음(내 최고 기록과 겨룬다).
   */
  rival: { max: 60, windowSec: 3600 },
  /**
   * 조작 기록 받기(코스 최고 받기 myInputs · 상대 기록 받기 rival) — 접속 주소 변환 값당(선수 무관), 두 길이 한 몫을 같이 쓴다. 선수 한도보다 먼저 센다
   * (여기서 막힌 요청은 선수 몫을 쓰지 않는다). 둘 다 큰 줄(상한 약 121K자)을 내주는 길이라, 따로 세면 한 주소가 한 시간에 두 배를 받아 가
   * DB 송신(Neon 무료 한 달 5GB)을 빨리 쓴다. 주소를 같이 쓰는 사람들을 위해 선수 한도의 열 배(「내 기록」과 같은 까닭).
   */
  inputsIp: { max: 600, windowSec: 3600 },
  /** 방 찾기(GET /api/room?code= — 로그인 없이) — 접속 주소 변환 값당. 코드를 차례로 넣어 열린 방을 찾아내지 못하게. 입장권 몫과 따로 센다. */
  roomFind: { max: 120, windowSec: 3600 },
  /** 방 입장권 받기(만들기 · 들어가기) — 접속 주소 변환 값당(선수 무관). 선수 한도보다 먼저 센다(여기서 막힌 요청은 선수 몫을 쓰지 않는다). */
  roomIp: { max: 120, windowSec: 3600 },
  /** 방 입장권 받기 — 선수 번호당. 끊겼다 다시 잇는 것은 방이 준 토큰으로 해서(설계 4-2) 여기를 거치지 않는다. */
  room: { max: 30, windowSec: 10 * 60 },
  /** 방 만들기 — 선수 번호당. 위 둘을 지난 만들기만 센다 — 여기서 막혀도 남의 방에는 들어간다. */
  roomCreate: { max: 10, windowSec: 3600 },
} as const;
export type LimitKind = keyof typeof LIMITS;

/**
 * 한 번 썼다고 먼저 적고(자동 커밋), 다음 문장에서 창 안의 줄을 세어 한도를 넘었는지 답한다(참 = 막는다).
 * 세고 나서 적으면 동시에 온 요청이 모두 같은 수를 보고 함께 통과한다(로그인은 그사이에 scrypt를 돌아 틈이 더 길다).
 * 먼저 적으면 k번째로 적힌 요청은 적어도 k줄을 보므로 한도보다 많이 통과하지 못한다. 막힌 요청도 적힌다(계속 두드리면 계속 막힌다).
 * 한 시간 지난 줄은 세는 문장에서 같이 지운다 — 세는 쪽은 지우기 전 줄을 보지만 창이 한 시간 안이라 수는 같다.
 */
export async function hit(db: Db, kind: LimitKind, subject: string): Promise<boolean> {
  const { max, windowSec } = LIMITS[kind];
  await db.query(`INSERT INTO limits (kind, subject) VALUES ($1, $2)`, [kind, subject]);
  const [row] = await db.query<{ n: number }>(
    `WITH gone AS (DELETE FROM limits WHERE at < now() - interval '1 hour')
     SELECT count(*)::int AS n FROM limits WHERE kind = $1 AND subject = $2 AND at > now() - make_interval(secs => $3)`,
    [kind, subject, windowSec],
  );
  return (row?.n ?? 0) > max;
}

/**
 * 한도 여럿을 차례로 센다(hit): 처음 막힌 종류를 답하고(모두 통과면 undefined) 그 뒤는 세지 않는다 — 앞 한도(보통 접속 주소)에서 막힌
 * 요청이 뒤 한도(선수·닉네임)의 몫을 쓰지 않게.
 */
export async function firstBlocked(db: Db, checks: readonly (readonly [LimitKind, string])[]): Promise<LimitKind | undefined> {
  for (const [kind, subject] of checks) if (await hit(db, kind, subject)) return kind;
  return undefined;
}

/** 소금(비밀값)의 최소 길이 — 짧거나 비었으면 설정 실수라 바로 예외로 드러낸다(배포 설정 검사 server/http/env.ts도 이 값). */
export const MIN_SALT = 16;

/**
 * 접속 주소 → 비밀 소금을 섞은 SHA-256 hex(원래 주소는 어디에도 남기지 않는다). 주소는 x-forwarded-for의 첫 값,
 * 없으면 x-real-ip — 배포(Vercel)에서는 플랫폼이 이 머리글을 덮어써서 브라우저가 속일 수 없다. 둘 다 없으면 모두 한 대상(unknown).
 */
export function ipSubject(req: Request, salt: string): string {
  const forwarded = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim();
  const ip = forwarded || req.headers.get('x-real-ip')?.trim() || 'unknown';
  return salted(salt, ipKey(ip));
}

/**
 * 로그인 한도의 닉네임 쪽 대상: 닉네임 키(nickKey)에 같은 비밀 소금을 섞은 SHA-256 hex. 친 닉네임(가입하지 않은 이름·남의 이름 포함)을
 * 한도 기록에 그대로 남기지 않는다(설계 1절 — 받는 정보는 닉네임·비밀번호뿐). 'nick:'을 앞에 붙여 주소 대상과 겹치지 않게 한다.
 */
export const nickSubject = (key: string, salt: string): string => salted(salt, `nick:${key}`);

/** 가입 한도의 브라우저 쪽 대상: 가입 브라우저 쿠키 값에 같은 소금을 섞은 SHA-256 hex. 'device:'를 앞에 붙여 다른 대상과 겹치지 않게 한다. */
export const deviceSubject = (value: string, salt: string): string => salted(salt, `device:${value}`);

function salted(salt: string, text: string): string {
  if (salt.length < MIN_SALT) throw new Error(`한도 대상 변환: 소금은 ${MIN_SALT}자 이상이어야 한다`);
  return createHash('sha256').update(salt + text).digest('hex');
}

/**
 * 한 사람으로 볼 주소: IPv4는 그대로, IPv4를 담은 IPv6(::ffff:a.b.c.d)는 그 IPv4로, 나머지 IPv6는 앞 56비트만
 * (가입자 회선 하나가 /56을 받는 일이 흔하다 — /64로 묶으면 그 안의 /64 256개를 바꿔 가며 한도를 256배 쓴다). 휴대폰 망은 여러 가입자가
 * 한 /56에 묶일 수 있지만 PC 전용 게임이라 부작용이 작다. 주소 꼴이 아니면 받은 그대로.
 */
function ipKey(raw: string): string {
  const ip = raw.replace(/^\[(.*)\]$/, '$1').replace(/%.*$/, '').toLowerCase();
  if (isIPv4(ip) || !isIPv6(ip)) return ip;
  const g = ipv6Groups(ip);
  if (g.slice(0, 5).every((x) => x === 0) && g[5] === 0xffff) return [g[6]! >> 8, g[6]! & 255, g[7]! >> 8, g[7]! & 255].join('.');
  return `${[g[0]!, g[1]!, g[2]!, g[3]! & 0xff00].map((x) => x.toString(16)).join(':')}::/56`;
}

/** 올바른 IPv6(isIPv6 통과) → 16비트 여덟 칸. `::` 줄임과 끝의 IPv4 꼴을 푼다. */
function ipv6Groups(ip: string): number[] {
  const part = (s: string): number[] =>
    s === ''
      ? []
      : s.split(':').flatMap((x) => {
          if (!x.includes('.')) return [parseInt(x, 16)];
          const [a, b, c, d] = x.split('.').map(Number);
          return [(a! << 8) | b!, (c! << 8) | d!];
        });
  const [head = '', tail] = ip.split('::');
  const h = part(head);
  const t = tail === undefined ? [] : part(tail);
  return [...h, ...new Array<number>(8 - h.length - t.length).fill(0), ...t];
}
