import { randomInt } from 'node:crypto';
import { isRecord } from '../src/online/json';
import { isRoomCode, signTicket, TICKET_LIFE_MS, type Ticket } from '../src/online/room/ticket';
import type { RoomAnswer, RoomEntry, RoomEntryAnswer } from '../src/online/types';
import type { Player } from './accounts';
import type { Db } from './db/db';
import { firstBlocked, hit } from './limits';
import { limited, type Outcome } from './outcome';

/**
 * 친구 방(설계 4-2)의 등록부와 입장권: 코드를 뽑아 rooms 표에 적고, 로그인한 선수에게 그 방의 입장권을 서명해 준다. 방 자체는 방 서버
 * (Cloudflare)에 있고 여기를 보지 않는다 — 서명만 믿는다. 비밀값과 입장권은 로그에 남기지 않는다.
 * `ip`는 접속 주소 변환 값(limits.ts의 ipSubject).
 */

/** 방 서버(배포는 환경 변수 — http/env.ts). */
export interface RoomServer {
  /** 브라우저가 소켓을 열 주소(ws(s)://…, 끝에 / 없음). */
  url: string;
  /** 입장권 비밀값(ticket.ts의 ROOM_SECRET_MIN자 이상 — 방 서버와 같은 값). */
  secret: string;
  /** 이 peek 입장권의 방이 아직 살아 있나. 알 수 없으면 undefined(오래 걸리거나 던지지 않는다). */
  peek(ticket: string): Promise<boolean | undefined>;
}

/** 방 서버의 답을 기다리는 시간. 넘으면 표만 보고 답한다. */
const PEEK_TIMEOUT_MS = 1500;
/** 여섯 자리 코드의 수(000000~999999). */
const CODES = 1_000_000;
/** 코드가 겹칠 때 뽑아 보는 횟수. 방 만 개가 있어도 모두 겹칠 확률은 1경 분의 1이다. */
const DRAWS = 8;

/** 아직 들어갈 수 있는 코드(SQL 조건): 방의 수명과 같은 6시간. */
const OPEN = `rooms.created_at > now() - interval '6 hours'`;

/**
 * 방 찾기(GET /api/room?code= — 로그인 없이. 계정을 만들기 전에 끝난 방인지 알게): 코드 꼴 → 한도 → 표 → 방 서버.
 * 표만 보면 유휴로 닫힌 방도 6시간 동안 있는 것으로 보여 방 서버에 한 번 더 묻는다. 로그인 없는 요청이라 묻는 입장권은 방장 이름으로 짓는다
 * (서버끼리만 오가고, peek으로는 방에 들어가지 못한다).
 */
export async function findRoom(db: Db, server: RoomServer, code: string, ip: string, now: () => number = Date.now): Promise<Outcome<RoomAnswer>> {
  if (!isRoomCode(code)) return { ok: true, value: {} };
  if (await hit(db, 'roomFind', ip)) return limited('roomFind');
  const host = await hostOf(db, code);
  const alive = host && (await server.peek(await ticketFor(server, host, code, 'peek', now())));
  return { ok: true, value: host && alive !== false ? { room: { host: host.nickname } } : {} };
}

/** 시험에서 바꿔 끼우는 것: 시계(ms) · 코드로 쓸 수(0 이상 1,000,000 미만). */
interface EnterOptions {
  now?: () => number;
  pick?: () => number;
}

/**
 * 입장권 받기(POST /api/room — 로그인): 몸통 → 한도(주소 → 선수 → 만들기) → 코드 뽑기 또는 표에서 찾기 → 서명. 없는 방이면 빈 답.
 * 그 방을 만든 사람에게는 코드로 다시 와도 create를 준다: 만들자마자 끊겨 방에 한 번도 닿지 못했으면 방 서버에는 그 방이 없어 join으로는
 * 영영 못 들어간다. 이미 열린 방에서는 create도 그냥 입장이라(room/step.ts) 방에 닿았었는지 여기서 가릴 필요가 없다. 그래서 닫힌 방도 만든 사람이
 * 6시간 안에 다시 오면 같은 코드로 새로 열린다(보낸 초대 링크가 되살아난다).
 */
export async function enterRoom(
  db: Db,
  server: RoomServer,
  player: Player,
  body: unknown,
  ip: string,
  { now = Date.now, pick = () => randomInt(CODES) }: EnterOptions = {},
): Promise<Outcome<RoomEntryAnswer>> {
  const code = wantedCode(body);
  if (code === undefined) return { ok: false, error: 'body' };
  const id = String(player.playerId);
  const blocked = await firstBlocked(db, [['roomIp', ip], ['room', id], ...(code === null ? [['roomCreate', id] as const] : [])]);
  if (blocked) return limited(blocked);
  const pass = async (to: string, use: Ticket['use']): Promise<Outcome<RoomEntry>> => ({
    ok: true,
    value: { code: to, url: server.url, ticket: await ticketFor(server, player, to, use, now()) },
  });
  if (code === null) return pass(await addRoom(db, player.playerId, pick), 'create');
  const hostId = await openRoom(db, code, player.playerId);
  if (hostId === undefined) return { ok: true, value: {} };
  return pass(code, hostId === player.playerId ? 'create' : 'join');
}

/** 몸통이 바라는 방: `{ code }`면 그 코드, `{ create: true }`면 null(새 방), 그 밖은 undefined. */
function wantedCode(body: unknown): string | null | undefined {
  if (!isRecord(body)) return undefined;
  const { create, code } = body;
  if (create === true && code === undefined) return null;
  return create === undefined && isRoomCode(code) ? code : undefined;
}

/**
 * 새 코드를 뽑아 적는다. 48시간 안에 쓴 코드는 다시 쓰지 않는다(옛 초대 링크가 남의 방으로 이어지지 않게). 48시간이 지난 줄은 같은 문장에서 지운다 —
 * 누가 언제 방을 열었는지가 끝없이 남지 않게. 뽑은 코드의 줄은 빼고 지운다: 한 문장이 같은 줄을 지우고 고치면 어느 쪽이 될지 정해져 있지 않다.
 */
async function addRoom(db: Db, hostId: number, pick: () => number): Promise<string> {
  for (let i = 0; i < DRAWS; i++) {
    const [row] = await db.query<{ code: string }>(
      `WITH gone AS (DELETE FROM rooms WHERE created_at < now() - interval '48 hours' AND code <> $1)
       INSERT INTO rooms (code, host_id) VALUES ($1, $2)
       ON CONFLICT (code) DO UPDATE SET host_id = EXCLUDED.host_id, created_at = EXCLUDED.created_at
       WHERE rooms.created_at < now() - interval '48 hours'
       RETURNING code`,
      [String(pick()).padStart(6, '0'), hostId],
    );
    if (row) return row.code;
  }
  throw new Error(`방 코드를 뽑지 못했다(${DRAWS}번 모두 겹침)`);
}

/** 그 코드의 방을 만든 사람. 없거나 끝난 코드면 undefined. */
async function hostOf(db: Db, code: string): Promise<Player | undefined> {
  const [row] = await db.query<{ id: number; nickname: string }>(
    `SELECT p.id, p.nickname FROM rooms JOIN players p ON p.id = rooms.host_id WHERE rooms.code = $1 AND ${OPEN}`,
    [code],
  );
  return row && { playerId: row.id, nickname: row.nickname };
}

/**
 * 들어갈 방을 만든 사람의 번호(없거나 끝난 코드면 undefined). 만든 사람이 온 것이면 6시간을 지금부터 다시 센다 — 닫힌 방이 이때 새로 열리면
 * 그 방의 수명도 지금부터라, 그대로 두면 방장이 앉아 있는데 초대 코드가 먼저 끝난다. 같은 문장의 SELECT는 고치기 전 줄을 본다.
 */
async function openRoom(db: Db, code: string, playerId: number): Promise<number | undefined> {
  const [row] = await db.query<{ host_id: number }>(
    `WITH mine AS (UPDATE rooms SET created_at = now() WHERE code = $1 AND host_id = $2 AND ${OPEN})
     SELECT host_id FROM rooms WHERE code = $1 AND ${OPEN}`,
    [code, playerId],
  );
  return row?.host_id;
}

const ticketFor = ({ secret }: RoomServer, who: Player, code: string, use: Ticket['use'], now: number): Promise<string> =>
  signTicket({ v: 1, aud: 'room', id: who.playerId, nick: who.nickname, code, use, iat: now, exp: now + TICKET_LIFE_MS }, secret);

/**
 * 진짜 방 서버에 묻는 RoomServer.peek: 소켓 주소를 http(s)로 바꿔 GET /peek. 200이면 있음, 410이면 없음, 그 밖은 모름 — 404는 문(Pages)만 있고
 * 방 서버가 이어지지 않았을 때도 와서 「없음」으로 읽지 않는다. 모르면 상태나 오류 이름을 로그에 한 줄 남긴다: 두 서버의 비밀값이 어긋나도(401)
 * 답은 정상과 같아 로그로만 알 수 있다. 오류 문장은 남기지 않는다(입장권이 든 주소가 실릴 수 있다).
 */
export function peekRoom(url: string, fetchFn: typeof fetch = (...a) => fetch(...a), timeoutMs = PEEK_TIMEOUT_MS): RoomServer['peek'] {
  const base = url.replace(/^ws/, 'http');
  const unknown = (why: number | string): undefined => void console.error(`[api/room] 방 서버 확인 실패: ${why}`);
  return async (ticket) => {
    try {
      // 다른 주소로 넘기는 답은 따라가지 않는다(입장권을 싣고 가지 않게)
      const res = await fetchFn(`${base}/peek?ticket=${ticket}`, { redirect: 'manual', signal: AbortSignal.timeout(timeoutMs) });
      await res.body?.cancel(); // 상태만 본다
      return res.status === 200 ? true : res.status === 410 ? false : unknown(res.status);
    } catch (e) {
      return unknown(e instanceof Error ? e.name : typeof e);
    }
  };
}
