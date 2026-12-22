import { type Address, readAddress } from '../../src/online/room/address';
import { CLOSE } from '../../src/online/room/protocol';
import { BUDGET, type HostSocket, RoomHost } from '../../src/online/room/roomHost';
import { openTicket } from '../../src/online/room/ticket';
import { budgetOf, type Env, secretsOf } from './env';
import { REFUSED } from './room';

export { Budget } from './budget';
export { Room } from './room';

/**
 * 친구 방의 앞단: 걸러서 방 객체에 넘긴다. 방 객체를 깨우는 것마다 하루 요청 한도를 쓰므로, 방을 보지 않고 알 수 있는 거절은 모두 여기서 한다.
 * 바깥에서는 Pages 문(front/)으로만 들어온다.
 */
export default {
  async fetch(request, env): Promise<Response> {
    const { pathname, searchParams } = new URL(request.url);
    const serve = request.method === 'GET' ? ROUTES[pathname] : undefined;
    if (!serve) return reply(404);
    const secrets = secretsOf(env);
    if (!secrets) {
      console.error('[room] ROOM_SECRET이 없거나 짧거나 앞뒤에 빈칸이 있다');
      return reply(503);
    }
    return serve({ request, query: searchParams, env, secrets });
  },
} satisfies ExportedHandler<Env>;

interface Call { request: Request; query: URLSearchParams; env: Env; secrets: readonly string[] }

const ROUTES: Readonly<Record<string, (call: Call) => Promise<Response>>> = {
  /** 소켓을 연다(joinUrl · resumeUrl). */
  async '/ws'({ request, query, env, secrets }) {
    if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') return reply(426);
    const origin = request.headers.get('Origin');
    if (!origin || !env.ALLOWED_ORIGINS.split(',').some((o) => o.trim() === origin)) return reply(403);
    const to = await readAddress(query, secrets, Date.now());
    if (!to) return reply(400);
    if (isHopeless(to)) return shut(whyNot(to));
    const res = await env.ROOM.getByName(to.code).fetch(request);
    const refused = res.headers.get(REFUSED);
    return refused === null ? res : shut(Number(refused));
  },

  /** 방이 아직 있나. 게임 서버가 peek 입장권으로 묻는다(Origin 머리글은 없다). */
  async '/peek'({ query, env, secrets }) {
    const ticket = await openTicket(query.get('ticket') ?? '', secrets, Date.now());
    if (ticket?.use !== 'peek') return reply(401);
    return reply((await env.ROOM.getByName(ticket.code).alive()) ? 200 : 410);
  },

  /** 하루 예산의 단계(사람이 본다). */
  async '/status'({ env }) {
    const stage = await budgetOf(env).stage();
    return Response.json({ stage: Object.entries(BUDGET).find(([, n]) => n === stage)![0] });
  },
};

const reply = (status: number): Response => new Response(null, { status });

/** 방에 물을 것도 없이 거절할 것: 믿을 수 없는 입장권 · 다른 버전 · 읽히지 않는 첫인사 · 들어가는 데 쓸 수 없는 입장권. */
const isHopeless = ({ code, arrival: { pass, hello } }: Address): boolean =>
  code === '' || typeof hello !== 'object' || (pass !== undefined && 'use' in pass && pass.use === 'peek');

/** 까닭(닫는 코드)은 방과 같은 운전기가 고른다: 저장소 없는 방에 앉혀 본다. */
function whyNot({ arrival }: Address): number {
  let why: number = CLOSE.auth;
  const sock: HostSocket = { attachment: null, pingedAt: null, send() {}, close: (code) => void (why = code) };
  new RoomHost({
    load: () => null, save() {}, wipe() {}, wake() {}, sockets: () => [], now: () => Date.now(), seed: () => 0, budget: () => BUDGET.open,
  }).enter(sock, arrival);
  return why;
}

/** 소켓을 받은 뒤 까닭을 말하며 닫는다: 업그레이드 전에 끊으면 브라우저는 인터넷이 끊긴 줄 알고 되풀이한다. */
function shut(code: number): Response {
  const { 0: client, 1: server } = new WebSocketPair();
  server.accept();
  server.close(code);
  return new Response(null, { status: 101, webSocket: client });
}
