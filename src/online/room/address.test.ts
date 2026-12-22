import { describe, expect, it } from 'vitest';
import { readAddress } from './address';
import { joinUrl, resumeUrl, type Hello } from './hello';
import { CLOSE, ROOM_PROTOCOL } from './protocol';
import { BUDGET, RoomHost, type Arrival, type HostSocket, type RoomPort } from './roomHost';
import { CONFIG, SEC, T0 } from './roomTestKit';
import { newResumeToken, ROOM_SECRET_MIN, signTicket, TICKET_LIFE_MS, type Ticket } from './ticket';

/** 방 서버가 소켓 주소를 읽는 눈. 브라우저가 쓰는 joinUrl · resumeUrl과 짝이다. 입장권과 첫인사의 자세한 꼴은 ticket · hello 시험의 일이다. */

const SECRET = 's'.repeat(ROOM_SECRET_MIN), OLD = 'o'.repeat(ROOM_SECRET_MIN);
const URL_DEV = 'ws://localhost:5173/room-ws';
const HELLO: Hello = { v: ROOM_PROTOCOL, build: '1&2#3%4+5 6', car: { carId: 'car-a', paint: null, carClass: 'S' }, config: CONFIG, win: '0.84', again: true };
const TICKET: Ticket = { v: 1, aud: 'room', id: 7, nick: '김선수', code: '048291', use: 'join', iat: T0, exp: T0 + TICKET_LIFE_MS };

const read = (url: string, now = T0 + SEC, secrets: readonly string[] = [SECRET, OLD]) => readAddress(new URL(url).searchParams, secrets, now);
const query = (q: Record<string, string>) => `${URL_DEV}/ws?${new URLSearchParams(q)}`;

describe('브라우저가 쓴 주소를 그대로 읽는다', () => {
  it('입장권으로 들어오는 주소', async () => {
    const got = await read(joinUrl(URL_DEV, await signTicket(TICKET, SECRET), HELLO));
    expect(got).toStrictEqual({ code: '048291', arrival: { pass: TICKET, hello: HELLO, resume: { token: expect.any(String), hash: expect.any(String) } } });
  });

  it('재입장 토큰으로 다시 잇는 주소 — 토큰은 해시로 바꾼다', async () => {
    const { token, hash } = await newResumeToken('048291', SECRET);
    const got = await read(resumeUrl(URL_DEV, '048291', token, HELLO));
    expect([got?.code, got?.arrival.pass, got?.arrival.hello]).toStrictEqual(['048291', { hash }, HELLO]);
  });

  it('비밀값을 바꾸는 동안에는 이전 비밀값의 입장권과 토큰도 받는다', async () => {
    const { token, hash } = await newResumeToken('048291', OLD);
    for (const [url, pass] of [[joinUrl(URL_DEV, await signTicket(TICKET, OLD), HELLO), TICKET], [resumeUrl(URL_DEV, '048291', token, HELLO), { hash }]] as const) {
      expect((await read(url))?.arrival.pass).toStrictEqual(pass);
      expect((await read(url, T0 + SEC, [SECRET]))?.arrival.pass).toBeUndefined();
    }
  });

  it('읽을 때마다 새 재입장 토큰을 만들고, 그 토큰은 그 방에서 다시 읽힌다', async () => {
    const url = joinUrl(URL_DEV, await signTicket(TICKET, SECRET), HELLO);
    const [a, b] = [(await read(url))!.arrival.resume, (await read(url))!.arrival.resume];
    expect(a.token).not.toBe(b.token);
    expect((await read(resumeUrl(URL_DEV, '048291', a.token, HELLO), T0 + SEC, [SECRET]))?.arrival.pass).toStrictEqual({ hash: a.hash });
  });
});

describe('꼴이 아닌 주소는 undefined다(부르는 쪽이 400)', () => {
  const token = 'A'.repeat(43);

  it('견줄 것: 꼴이 맞으면 읽는다', async () => {
    expect(await read(query({ code: '048291', resume: token }))).toBeDefined();
  });

  it.each([
    ['아무것도 없음', {}],
    ['코드 없음', { resume: token }],
    ['코드가 짧음', { code: '48291', resume: token }],
    ['코드에 글자', { code: '48291a', resume: token }],
    ['토큰 없음', { code: '048291' }],
    ['토큰이 빈 글', { code: '048291', resume: '' }],
    ['토큰이 짧음', { code: '048291', resume: token.slice(1) }],
  ])('%s', async (_, q) => {
    expect(await read(query(q as Record<string, string>))).toBeUndefined();
  });
});

/**
 * 믿을 수 없는 입장권과 토큰은 꼴이 틀린 것이 아니다. 어느 방에도 닿지 않게 코드가 비고, 개발용 서버는 저장소 없는 RoomHost에 앉힌다:
 * 거기서는 저장도 알람도 없이 까닭(닫는 코드)만 말한다. auth는 방이 「모르는 토큰」에 하는 답과 같다 → 브라우저는 새 입장권으로 돌아온다.
 */
describe('믿을 수 없는 입장권과 토큰은 빈 코드로 돌아온다', () => {
  /** 저장소도 알람도 없는 방. 닿으면 던진다. */
  const nowhere = (): RoomHost => {
    const never = (): never => { throw new Error('빈 코드의 방이 저장소에 닿았다'); };
    const port: RoomPort = { load: () => null, save: never, wipe: never, wake: never, sockets: () => [], now: () => T0, seed: never, budget: () => BUDGET.open };
    return new RoomHost(port);
  };
  /** 저장소 없는 방에 앉혔을 때 닫히는 코드. */
  const closedWith = (arrival: Arrival): number[] => {
    const codes: number[] = [];
    const sock: HostSocket = { attachment: null, pingedAt: null, send: () => {}, close: (code) => codes.push(code) };
    nowhere().enter(sock, arrival);
    return codes;
  };

  const X = 'x'.repeat(ROOM_SECRET_MIN);
  const byTicket = (ticket: string | Promise<string>) => async (hello: Hello) => joinUrl(URL_DEV, await ticket, hello);
  const byToken = (code: string, secret: string) => async (hello: Hello) => resumeUrl(URL_DEV, '048291', (await newResumeToken(code, secret)).token, hello);
  it.each([
    ['입장권의 서명이 틀림', byTicket(signTicket(TICKET, X)), T0 + SEC],
    ['입장권의 때가 지남', byTicket(signTicket(TICKET, SECRET)), T0 + TICKET_LIFE_MS],
    ['입장권이 아무 글', byTicket('아무 글'), T0 + SEC],
    ['입장권이 빈 글', byTicket(''), T0 + SEC],
    ['지어낸 토큰', async (hello: Hello) => resumeUrl(URL_DEV, '048291', 'A'.repeat(43), hello), T0 + SEC],
    ['토큰의 비밀값이 다름', byToken('048291', X), T0 + SEC],
    ['다른 방의 토큰', byToken('048292', SECRET), T0 + SEC],
  ])('%s: 버전이 다르면 version, 아니면 auth로 닫힌다', async (_, url, now) => {
    const at = async (hello: Hello) => (await read(await url(hello), now))!;
    const same = await at(HELLO), newer = await at({ ...HELLO, v: ROOM_PROTOCOL + 1 });
    expect([same.code, same.arrival.pass, same.arrival.hello]).toStrictEqual(['', undefined, HELLO]);
    expect([newer.code, newer.arrival.pass, newer.arrival.hello]).toStrictEqual(['', undefined, 'version']);
    expect(closedWith(same.arrival)).toEqual([CLOSE.auth]);
    expect(closedWith(newer.arrival)).toEqual([CLOSE.version]);
  });

  it('첫인사가 없거나 틀려도 꼴이 틀린 것이 아니다: 읽어서 auth로 닫히게 한다', async () => {
    const ticket = await signTicket(TICKET, SECRET);
    for (const url of [query({ ticket }), query({ ticket, hello: '{}' })]) {
      const got = (await read(url))!;
      expect([got.code, got.arrival.hello]).toStrictEqual(['048291', undefined]);
      expect(closedWith(got.arrival)).toEqual([CLOSE.auth]);
    }
  });
});
