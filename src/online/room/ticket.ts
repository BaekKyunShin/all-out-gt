import { fromBase64, toBase64 } from '../../core/base64';
import { isIn, isRecord, parseJson } from '../json';
import { NICK_MAX } from '../nickname';

/**
 * 입장권과 재입장 토큰(설계 4-2). 게임 서버(Vercel)가 로그인한 선수에게 서명해 주고, 방 서버(Cloudflare)는 DB를 보지 않고 서명만 믿는다.
 * 두 서버가 같은 코드로 돌게 WebCrypto 같은 공통 전역만 쓴다(node:crypto · Buffer 금지).
 */

export interface Ticket {
  v: 1;
  /** 쓰는 곳. 같은 비밀값으로 다른 것을 서명하게 되어도 서로 통하지 않게. */
  aud: 'room';
  /** 선수 번호. */
  id: number;
  nick: string;
  /** 방 코드(숫자 6자리). */
  code: string;
  use: 'create' | 'join' | 'peek';
  /** 발급 · 만료 시각(ms). */
  iat: number;
  exp: number;
}

/** 입장권의 수명(ms) — 발급하는 쪽이 쓰는 값이자 받는 쪽의 상한. */
export const TICKET_LIFE_MS = 60_000;
/** 발급한 서버의 시계가 앞서 있어도 봐주는 만큼(ms). */
const SKEW = 5000;
/** 비밀값의 최소 길이(글자). */
export const ROOM_SECRET_MIN = 32;
/** 입장권 글의 상한(글자). 칸이 모두 가장 길어도 312자다. */
const RAW_MAX = 512;
const USES: readonly Ticket['use'][] = ['create', 'join', 'peek'];

const utf8 = new TextEncoder();

const toBase64Url = (bytes: Uint8Array): string => toBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

/**
 * base64url → 바이트. 읽을 수 없으면 undefined.
 * 같은 바이트를 적는 여러 표기(덧붙은 = · 공백 · 남는 비트) 가운데 toBase64Url이 쓰는 하나만 받는다:
 * 지금은 방이 iat로 다시 쓰기를 막아 해가 없지만, 나중에 입장권 글 자체로 「쓴 것」을 가리면 뚫리는 구멍이 된다.
 */
function fromBase64Url(text: string): Uint8Array<ArrayBuffer> | undefined {
  try {
    const bytes = new Uint8Array(fromBase64(text.replace(/-/g, '+').replace(/_/g, '/')));
    return toBase64Url(bytes) === text ? bytes : undefined;
  } catch {
    return undefined;
  }
}

/** 32바이트(SHA-256 · 토큰)를 base64url로 적은 길이. */
const LEN_32 = 43;
const read32 = (text: string): Uint8Array<ArrayBuffer> | undefined => (text.length === LEN_32 ? fromBase64Url(text) : undefined);

/** 쓸 수 있는 비밀값인가. 환경 변수가 빠져 undefined나 빈 글로 와도 「통과」가 되지 않게 확인하는 쪽도 본다. */
const isSecret = (secret: string | undefined): secret is string => typeof secret === 'string' && secret.length >= ROOM_SECRET_MIN;

const hmacKey = (secret: string, use: 'sign' | 'verify') =>
  crypto.subtle.importKey('raw', utf8.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, [use]);

const isInt = (v: unknown, min: number): v is number => Number.isSafeInteger(v) && (v as number) >= min;
/** 가입한 이름이라 길이만 본다: 규칙(욕설 목록 등)이 나중에 바뀌어도 이미 있는 선수가 막히지 않게. */
const isNick = (v: unknown): v is string => typeof v === 'string' && v !== '' && [...v].length <= NICK_MAX;
/** 방 코드의 꼴: 숫자 여섯 자리 글자(앞의 0을 살린다). */
export const isRoomCode = (v: unknown): v is string => typeof v === 'string' && /^[0-9]{6}$/.test(v);

/** 아는 칸만 담은 새 입장권. 칸이나 수명이 틀리면 undefined. 발급과 확인이 같은 눈으로 본다. */
function readTicket(v: unknown): Ticket | undefined {
  if (!isRecord(v) || v.v !== 1 || v.aud !== 'room') return undefined;
  const { id, nick, code, use, iat, exp } = v;
  if (!isInt(id, 1) || !isNick(nick) || !isRoomCode(code) || !isIn(USES, use) || !isInt(iat, 0) || !isInt(exp, 0)) return undefined;
  return exp > iat && exp - iat <= TICKET_LIFE_MS ? { v: 1, aud: 'room', id, nick, code, use, iat, exp } : undefined;
}

/** 입장권에 서명한다: base64url(JSON) + '.' + base64url(그 글의 HMAC-SHA256). 비밀값이 짧거나 방이 거절할 입장권이면 던진다. */
export async function signTicket(t: Ticket, secret: string): Promise<string> {
  if (!isSecret(secret)) throw new Error(`방 비밀값은 ${ROOM_SECRET_MIN}자 이상이어야 한다`);
  const ticket = readTicket(t);
  if (!ticket) throw new Error('발급할 수 없는 입장권(칸이나 수명이 틀림)');
  const body = toBase64Url(utf8.encode(JSON.stringify(ticket)));
  const mark = await crypto.subtle.sign('HMAC', await hmacKey(secret, 'sign'), utf8.encode(body));
  return `${body}.${toBase64Url(new Uint8Array(mark))}`;
}

/**
 * 입장권을 확인하고 연다. 어떤 글이 와도 던지지 않고, 믿을 수 없으면 undefined.
 * secrets는 현재 · 이전 비밀값(바꾸는 동안 끊기지 않게). 서명이 맞은 뒤에야 속을 읽는다.
 */
export async function openTicket(raw: string, secrets: readonly string[], now: number): Promise<Ticket | undefined> {
  if (raw.length > RAW_MAX) return undefined;
  const parts = raw.split('.');
  if (parts.length !== 2) return undefined;
  const body = parts[0]!;
  const mark = read32(parts[1]!);
  if (!mark || !(await isSigned(body, mark, secrets))) return undefined;
  const bytes = fromBase64Url(body);
  const ticket = bytes && readTicket(parseJson(new TextDecoder().decode(bytes)));
  // 「안이면 통과」로 적는다: now가 NaN이면 견주기가 모두 거짓이라 거절된다
  return ticket && ticket.iat <= now + SKEW && now < ticket.exp ? ticket : undefined;
}

async function isSigned(body: string, mark: Uint8Array<ArrayBuffer>, secrets: readonly string[]): Promise<boolean> {
  const data = utf8.encode(body);
  for (const secret of secrets) {
    if (isSecret(secret) && (await crypto.subtle.verify('HMAC', await hmacKey(secret, 'verify'), mark, data))) return true;
  }
  return false;
}

const hash32 = async (bytes: Uint8Array<ArrayBuffer>): Promise<string> => toBase64Url(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)));

/** 재입장 토큰(무작위 32바이트)과 그 해시. 토큰은 선수에게만 주고 방에는 해시만 둔다. */
export async function newResumeToken(): Promise<{ token: string; hash: string }> {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return { token: toBase64Url(bytes), hash: await hash32(bytes) };
}

/** 선수가 내민 토큰의 해시(방에 둔 것과 견준다). 꼴이 틀리면 undefined. */
export async function hashResumeToken(token: string): Promise<string | undefined> {
  const bytes = read32(token);
  return bytes && hash32(bytes);
}
