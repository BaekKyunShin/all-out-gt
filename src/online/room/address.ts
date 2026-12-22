import { readHello } from './hello';
import type { Arrival } from './roomHost';
import { hashResumeToken, isResumeToken, isRoomCode, newResumeToken, openTicket } from './ticket';

/** 소켓 주소에서 읽은 것: 어느 방에 무엇을 내밀었나. */
export interface Address {
  /** 방 코드. 믿을 수 없는 입장권이나 토큰이면 빈 글이다(어느 방에도 닿지 않게). */
  code: string;
  /** RoomHost.enter에 그대로 넘긴다. */
  arrival: Arrival;
}

/**
 * 소켓 주소 읽기(joinUrl · resumeUrl의 짝). Cloudflare 방 서버와 개발용 Node 서버가 같이 쓴다. 기다릴 일은 여기서 모두 끝난다.
 * secrets는 현재 · 이전 비밀값(현재 것은 꼭 있어야 한다 — 새 재입장 토큰을 그것으로 만든다).
 * - 꼴이 아니면 undefined → 부르는 쪽이 업그레이드 전에 400으로 끊는다(우리 클라이언트는 이런 주소를 쓰지 않는다).
 * - 서명이 틀린 입장권과 토큰, 때가 지난 입장권은 꼴이 틀린 것이 아니다. 여기서 끊으면 브라우저는 인터넷이 끊긴 줄 알고 되풀이한다 → 빈 코드로
 *   돌려주고, 부르는 쪽은 까닭을 말하며 닫는다: 버전이 다르면 version, 아니면 auth. 개발용 서버는 저장소 없는 RoomHost에 앉혀 그 답을 얻는다.
 */
export async function readAddress(query: URLSearchParams, secrets: readonly string[], now: number): Promise<Address | undefined> {
  const raw = query.get('ticket');
  let code = '', pass: Arrival['pass'];
  if (raw !== null) {
    pass = await openTicket(raw, secrets, now);
    if (pass) code = pass.code;
  } else {
    const room = query.get('code'), token = query.get('resume') ?? '';
    const hash = await hashResumeToken(token);
    if (!isRoomCode(room) || hash === undefined) return undefined;
    if (await isResumeToken(token, room, secrets)) [code, pass] = [room, { hash }];
  }
  return { code, arrival: { pass, hello: readHello(query.get('hello') ?? ''), resume: await newResumeToken(code, secrets[0]!) } };
}
