import { type Address, readAddress } from '../../src/online/room/address';
import { CLOSE } from '../../src/online/room/protocol';
import { BUDGET } from '../../src/online/room/roomHost';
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
    if (isHopeless(to)) return shut(to.arrival.hello === 'version' ? CLOSE.version : CLOSE.auth); // 방(RoomHost)이 하는 답과 같다
    try {
      const res = await env.ROOM.getByName(to.code).fetch(request);
      const refused = res.headers.get(REFUSED);
      return refused === null ? res : shut(Number(refused));
    } catch (e) {
      return shut(whyThrown(e));
    }
  },

  /** 방이 아직 있나. 게임 서버가 peek 입장권으로 묻는다(Origin 머리글은 없다). */
  async '/peek'({ query, env, secrets }) {
    const ticket = await openTicket(query.get('ticket') ?? '', secrets, Date.now());
    if (ticket?.use !== 'peek') return reply(401);
    return reply((await env.ROOM.getByName(ticket.code).alive()) ? 200 : 410);
  },

  /** 하루 예산의 단계(사람이 본다). 누구나 부를 수 있어 예산 객체를 1분에 한 번만 깨운다. */
  async '/status'({ env }) {
    if (!heard || Date.now() - heard.at >= STATUS_MS) {
      const stage = await budgetOf(env).stage();
      heard = { stage: Object.entries(BUDGET).find(([, n]) => n === stage)![0], at: Date.now() };
    }
    return Response.json({ stage: heard.stage });
  },
};

const STATUS_MS = 60_000;
/** 마지막으로 들은 하루 예산의 단계. */
let heard: { stage: string; at: number } | null = null;

const reply = (status: number): Response => new Response(null, { status });

/** 방에 물을 것도 없이 거절할 것: 믿을 수 없는 입장권과 토큰 · 다른 버전 · 읽히지 않는 첫인사 · 들어가는 데 쓸 수 없는 입장권. */
const isHopeless = ({ code, arrival: { pass, hello } }: Address): boolean =>
  code === '' || typeof hello !== 'object' || (pass !== undefined && 'use' in pass && pass.use === 'peek');

/**
 * 방 객체를 부르다 던졌을 때 말할 코드. 잠깐의 일(방이 옮겨 가거나, 붐비거나, 배포로 다시 시작함)이면 다시 잇게 하고, 아니면 하루 한도를 넘긴 것으로 본다.
 * durableObjectReset은 공식 문서에 없고 로컬 workerd에서 본 것이다.
 */
function whyThrown(e: unknown): number {
  console.error('[room] 방 객체를 부르지 못했다:', e);
  const { retryable, overloaded, durableObjectReset } = e as { retryable?: boolean; overloaded?: boolean; durableObjectReset?: boolean };
  return retryable || overloaded || durableObjectReset ? CLOSE.retry : CLOSE.budget;
}

/** 소켓을 받은 뒤 까닭을 말하며 닫는다: 업그레이드 전에 끊으면 브라우저는 인터넷이 끊긴 줄 알고 되풀이한다. */
function shut(code: number): Response {
  const { 0: client, 1: server } = new WebSocketPair();
  server.accept();
  server.close(code);
  return new Response(null, { status: 101, webSocket: client });
}
