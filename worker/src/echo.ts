import { DurableObject } from 'cloudflare:workers';

/**
 * 착수 전 실험용 메아리 방: 한국에서의 지연 · 방 객체의 위치 · 휴면에서 깨는 시간 · 요청 계수를 잰다(scripts/room/echo-bench.mjs).
 * 진짜 방(중계)과 같은 길만 밟는다 — 휴면 소켓, 자동 응답 핑, 받은 이진 프레임을 나머지에게 바로 넘기기. 저장소는 쓰지 않는다.
 * 주소를 안 사람이 요청을 쓰지 못하게 열쇠(ECHO_KEY)가 맞을 때만 연다.
 */
interface Env {
  ECHO: DurableObjectNamespace<EchoRoom>;
  ECHO_KEY?: string;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (!env.ECHO_KEY || url.searchParams.get('k') !== env.ECHO_KEY) return new Response('not found', { status: 404 });
    const room = env.ECHO.get(env.ECHO.idFromName(url.searchParams.get('room') ?? 'a'), { locationHint: 'apac-ne' });
    if (url.pathname === '/where') return Response.json({ edge: request.cf?.colo, room: await room.where() });
    if (url.pathname === '/ws' && request.headers.get('Upgrade') === 'websocket') return room.fetch(request);
    return new Response('not found', { status: 404 });
  },
} satisfies ExportedHandler<Env>;

export class EchoRoom extends DurableObject<Env> {
  /** 이 객체가 메모리에 뜬 시각: 답에 실어 휴면했다 깼는지(값이 바뀌었는지) 본다. */
  private readonly bornAt = Date.now();

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('p', 'q'));
  }

  /** 이 객체가 도는 데이터센터(공항 코드). */
  async where(): Promise<string | undefined> {
    const trace = await (await fetch('https://www.cloudflare.com/cdn-cgi/trace')).text();
    return /^colo=(\w+)/m.exec(trace)?.[1];
  }

  override fetch(): Response {
    const { 0: client, 1: server } = new WebSocketPair();
    this.ctx.acceptWebSocket(server);
    return new Response(null, { status: 101, webSocket: client });
  }

  override webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): void {
    if (typeof message === 'string') {
      ws.send(JSON.stringify({ c: message, s: Date.now(), born: this.bornAt }));
      return;
    }
    for (const other of this.ctx.getWebSockets()) if (other !== ws) other.send(message);
  }

  override webSocketClose(ws: WebSocket, code: number): void {
    ws.close(code === 1005 || code === 1006 ? 1000 : code);
  }
}
