import { createHash, createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { createRng } from '../../core/rng';
import { NICK_MAX } from '../nickname';
import { hashResumeToken, isResumeToken, newResumeToken, openTicket, signTicket } from './ticket';
import type { Ticket } from './ticket';

/** 입장권: 게임 서버가 서명하고 방 서버가 서명만 보고 믿는다(방 서버는 DB를 보지 않는다). */

const NOW = Date.UTC(2026, 11, 22, 12);
const SECRET = 'room-secret-for-tests-0123456789'; // 딱 32자
const OLD = 'previous-room-secret-for-tests-01234';
const TICKET: Ticket = { v: 1, aud: 'room', id: 12_345, nick: '빨간스포츠카', code: '048291', use: 'join', iat: NOW, exp: NOW + 60_000 };

/** 만든 코드와 따로 node:crypto로 서명한 것(바르게 서명됐지만 속이 틀린 입장권도 이것으로 짓는다). */
function forge(json: string, secret = SECRET): string {
  const body = Buffer.from(json, 'utf8').toString('base64url');
  return `${body}.${createHmac('sha256', secret).update(body).digest('base64url')}`;
}
const forged = (over: object, secret?: string): string => forge(JSON.stringify({ ...TICKET, ...over }), secret);
const open = (raw: string, now = NOW, secrets: readonly string[] = [SECRET]): Promise<Ticket | undefined> => openTicket(raw, secrets, now);

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
/** 마지막 글자의 남는 비트만 바꾼 표기(느슨한 풀이로는 같은 바이트가 된다). 32바이트 = 43자라 두 비트가 남는다. */
const sameBytes = (text: string): string => text.slice(0, -1) + ALPHABET[ALPHABET.indexOf(text.at(-1)!) ^ 1]!;

describe('입장권', () => {
  it.each(['create', 'join', 'peek'] as const)('서명한 그대로 읽는다(한글 닉네임, %s)', async (use) => {
    const ticket: Ticket = { ...TICKET, use };
    expect(await open(await signTicket(ticket, SECRET))).toStrictEqual(ticket);
  });

  it('알려진 값: 몸통의 글과 HMAC-SHA256이 따로 계산한 것과 글자까지 같다', async () => {
    const json = `{"v":1,"aud":"room","id":12345,"nick":"빨간스포츠카","code":"048291","use":"join","iat":${NOW},"exp":${NOW + 60_000}}`;
    expect(await signTicket(TICKET, SECRET)).toBe(forge(json));
  });

  it('가장 긴 입장권도 읽는다', async () => {
    for (const nick of ['힣'.repeat(NICK_MAX), '😀'.repeat(NICK_MAX), '\u0001'.repeat(NICK_MAX)]) {
      const ticket: Ticket = { ...TICKET, id: Number.MAX_SAFE_INTEGER, nick, use: 'create' };
      expect(await open(await signTicket(ticket, SECRET))).toStrictEqual(ticket);
    }
  });

  it('어느 글자든 하나만 바꾸면 거절한다', async () => {
    const raw = await signTicket(TICKET, SECRET);
    for (let i = 0; i < raw.length; i++) {
      const bad = raw.slice(0, i) + (raw[i] === 'A' ? 'B' : 'A') + raw.slice(i + 1);
      expect(await open(bad), `${i}번째`).toBeUndefined();
    }
  });

  it('몸통과 서명을 서로 다른 입장권에서 가져오면 거절한다', async () => {
    const [body] = (await signTicket({ ...TICKET, id: 1 }, SECRET)).split('.');
    const [, mark] = (await signTicket(TICKET, SECRET)).split('.');
    expect(await open(`${body}.${mark}`)).toBeUndefined();
  });

  it('서명은 한 가지 표기만 받는다(덧붙은 = · 공백 · 남는 비트 · 잘린 서명)', async () => {
    const raw = await signTicket(TICKET, SECRET);
    for (const bad of [`${raw}=`, `${raw} `, `${raw}\n`, sameBytes(raw), raw.slice(0, -1), raw.slice(0, raw.indexOf('.') + 1)]) {
      expect(await open(bad), JSON.stringify(bad.slice(-6))).toBeUndefined();
    }
  });

  it('60초 동안만 쓴다: 만료 직전까지 되고 그 순간부터 안 된다', async () => {
    const raw = await signTicket(TICKET, SECRET);
    expect(await open(raw, TICKET.exp - 1)).toStrictEqual(TICKET);
    expect(await open(raw, TICKET.exp)).toBeUndefined();
    expect(await open(raw, TICKET.exp + 86_400_000)).toBeUndefined();
  });

  it('발급 시각이 앞서 있으면 5초까지만 봐준다(두 서버의 시계 차)', async () => {
    const raw = await signTicket(TICKET, SECRET);
    expect(await open(raw, NOW - 5000)).toStrictEqual(TICKET);
    expect(await open(raw, NOW - 5001)).toBeUndefined();
  });

  it('지금 시각을 모르면(NaN) 거절한다', async () => {
    expect(await open(await signTicket(TICKET, SECRET), Number.NaN)).toBeUndefined();
  });

  it('비밀값을 바꾸는 동안 이전 비밀값으로 서명한 것도 받는다', async () => {
    const raw = await signTicket(TICKET, OLD);
    expect(await open(raw, NOW, [SECRET, OLD])).toStrictEqual(TICKET);
    expect(await open(raw, NOW, [SECRET])).toBeUndefined();
  });

  it('비밀값이 없거나 짧으면 아무것도 통과시키지 않는다', async () => {
    const short = SECRET.slice(1);
    const missing = undefined as unknown as string; // 환경 변수가 빠진 채 넘어온 꼴
    for (const secrets of [[], [''], [short], [missing], ['', short, missing]]) {
      for (const raw of [forged({}), forged({}, ''), forged({}, short), forged({}, 'undefined')]) {
        expect(await open(raw, NOW, secrets)).toBeUndefined();
      }
    }
    // 이전 비밀값 칸이 비어 있어도 현재 것은 그대로 듣는다
    expect(await open(forged({}), NOW, ['', missing, SECRET])).toStrictEqual(TICKET);
    expect(await open(forged({}, ''), NOW, ['', missing, SECRET])).toBeUndefined();
  });

  const LONG_NICK = '가'.repeat(NICK_MAX + 1);
  const BAD: [string, object][] = [
    ['버전이 다름', { v: 2 }],
    ['버전이 글자', { v: '1' }],
    ['쓰는 곳이 다름', { aud: 'game' }],
    ['쓰는 곳이 없음', { aud: undefined }],
    ['선수 번호 0', { id: 0 }],
    ['선수 번호 음수', { id: -3 }],
    ['선수 번호 소수', { id: 1.5 }],
    ['선수 번호가 글자', { id: '12345' }],
    ['선수 번호가 너무 큼', { id: 2 ** 53 }],
    ['빈 닉네임', { nick: '' }],
    ['긴 닉네임', { nick: LONG_NICK }],
    ['닉네임이 글자가 아님', { nick: 7 }],
    ['다섯 자리 코드', { code: '04829' }],
    ['일곱 자리 코드', { code: '0482911' }],
    ['숫자가 아닌 코드', { code: '04829a' }],
    ['전각 숫자 코드', { code: '０４８２９１' }],
    ['줄바꿈이 붙은 코드', { code: '048291\n' }],
    ['코드가 수', { code: 482_913 }],
    ['모르는 용도', { use: 'admin' }],
    ['용도가 없음', { use: undefined }],
    ['60초를 넘는 기한', { exp: NOW + 60_001 }],
    ['기한이 발급보다 앞', { iat: NOW + 2000, exp: NOW + 1000 }],
    ['발급과 만료가 같음', { iat: NOW + 1000, exp: NOW + 1000 }],
    ['발급 시각이 없음', { iat: undefined }],
    ['만료가 없음', { exp: undefined }],
    ['만료가 글자', { exp: String(NOW + 60_000) }],
  ];
  it.each(BAD)('바르게 서명됐어도 거절한다: %s', async (_, over) => {
    expect(await open(forged(over))).toBeUndefined();
  });
  it.each(BAD)('발급도 하지 않는다: %s', async (_, over) => {
    await expect(signTicket({ ...TICKET, ...over } as Ticket, SECRET)).rejects.toThrow();
  });

  it('32자보다 짧은 비밀값으로는 발급하지 않고, 까닭에 비밀값을 적지 않는다', async () => {
    for (const secret of ['', SECRET.slice(1), undefined as unknown as string]) {
      const error = await signTicket(TICKET, secret).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(Error);
      if (secret) expect((error as Error).message).not.toContain(secret);
    }
  });

  it('모르는 칸은 버린다(발급 · 확인 모두)', async () => {
    expect(await open(forged({ admin: true }))).toStrictEqual(TICKET);
    expect(await signTicket({ ...TICKET, admin: true } as Ticket, SECRET)).toBe(await signTicket(TICKET, SECRET));
  });

  it('지나치게 긴 글은 바르게 서명됐어도 거절한다', async () => {
    expect(await open(forged({ pad: 'x'.repeat(2000) }))).toBeUndefined();
  });

  it('바르게 서명됐지만 JSON 객체가 아니면 거절한다', async () => {
    const mark = (body: string): string => `${body}.${createHmac('sha256', SECRET).update(body).digest('base64url')}`;
    for (const raw of [forge(''), forge('{'), forge('null'), forge('[]'), forge('"room"'), mark('A'), mark('한글'), mark('%%%')]) {
      expect(await open(raw), raw).toBeUndefined();
    }
  });

  it('틀린 꼴이 와도 던지지 않는다', async () => {
    const raw = await signTicket(TICKET, SECRET);
    const dotless = raw.replace('.', '');
    const cases = ['', '.', '..', '...', 'a', 'a.b', '한글', '한글.입장권', '\uD800.\uDFFF', '\0', '=.=', dotless, `.${raw}`, `${raw}.`, `${raw}.${raw}`, raw.replace('.', '..'), 'A'.repeat(1_000_000)];
    for (const bad of cases) expect(await open(bad), JSON.stringify(bad.slice(0, 40))).toBeUndefined();
  });

  it('무작위 글 수백 개에 던지지 않고 모두 거절한다', async () => {
    const rng = createRng(17);
    const raw = await signTicket(TICKET, SECRET);
    const letters = [...ALPHABET, '.', '.', '.', '=', '+', '/', ' ', '\n', '\0', '가', '힣', '😀', '\uD83D', '%'];
    const random = (max: number): string => Array.from({ length: rng.int(0, max) }, () => rng.pick(letters)).join('');
    for (let i = 0; i < 600; i++) {
      const at = rng.int(0, raw.length);
      // 셋 중 하나는 진짜 입장권에 글자를 끼워 넣거나 뺀 것
      const bad = i % 3 === 0 ? raw.slice(0, at) + rng.pick(letters) + raw.slice(at + rng.int(0, 1)) : random(i % 3 === 1 ? 20 : 300);
      if (bad !== raw) expect(await open(bad), JSON.stringify(bad)).toBeUndefined();
    }
  });
});

describe('재입장 토큰', () => {
  const CODE = '048291';
  const make = (secret = SECRET): Promise<{ token: string; hash: string }> => newResumeToken(CODE, secret);

  it('매번 다르고, 해시로 이어진다(방에는 해시만 둔다)', async () => {
    const made = await Promise.all(Array.from({ length: 50 }, () => make()));
    expect(new Set(made.map((m) => m.token)).size).toBe(50);
    for (const { token, hash } of made) {
      expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(await hashResumeToken(token)).toBe(hash);
      expect(await isResumeToken(token, CODE, [SECRET])).toBe(true);
    }
  });

  it('알려진 값: 앞 16바이트는 무작위, 뒤 16바이트는 용도 · 방 코드 · 앞쪽에 건 HMAC이다', async () => {
    const bytes = Buffer.from((await make()).token, 'base64url');
    const nonce = bytes.subarray(0, 16);
    const mark = createHmac('sha256', SECRET).update(`resume:${CODE}:${nonce.toString('base64url')}`).digest();
    expect(bytes.subarray(16)).toEqual(mark.subarray(0, 16));
  });

  it('알려진 값: 해시는 32바이트의 SHA-256이다', async () => {
    const bytes = Buffer.from(Array.from({ length: 32 }, (_, i) => 255 - i));
    expect(await hashResumeToken(bytes.toString('base64url'))).toBe(createHash('sha256').update(bytes).digest('base64url'));
  });

  it('지어낸 토큰 · 다른 방의 토큰 · 다른 비밀값의 토큰은 이 방의 것이 아니다', async () => {
    const { token } = await make();
    expect(await isResumeToken(token, '048292', [SECRET])).toBe(false);
    expect(await isResumeToken((await make(OLD)).token, CODE, [SECRET])).toBe(false);
    expect(await isResumeToken('A'.repeat(43), CODE, [SECRET])).toBe(false);
    const bytes = Buffer.from(token, 'base64url');
    for (let i = 0; i < 32; i++) {
      const bad = Buffer.from(bytes);
      bad[i]! ^= 1;
      expect(await isResumeToken(bad.toString('base64url'), CODE, [SECRET]), `${i}번째 바이트`).toBe(false);
    }
  });

  it('비밀값을 바꾸는 동안에는 이전 비밀값의 토큰도 받는다', async () => {
    expect(await isResumeToken((await make(OLD)).token, CODE, [SECRET, OLD])).toBe(true);
  });

  it('비밀값이 없거나 짧으면 만들지도 통과시키지도 않는다', async () => {
    const { token } = await make();
    for (const secret of ['', SECRET.slice(1), undefined as unknown as string]) {
      await expect(newResumeToken(CODE, secret)).rejects.toThrow();
      expect(await isResumeToken(token, CODE, [secret])).toBe(false);
    }
    expect(await isResumeToken(token, CODE, [])).toBe(false);
  });

  it('틀린 꼴이 와도 던지지 않는다', async () => {
    const { token } = await make();
    const cases = ['', '한글', '.', '%'.repeat(43), '가'.repeat(43), token.slice(1), `${token}A`, `${token}=`, ` ${token}`, `${token}\n`, sameBytes(token), 'A'.repeat(1_000_000)];
    for (const bad of cases) {
      expect(await hashResumeToken(bad), JSON.stringify(bad.slice(0, 50))).toBeUndefined();
      expect(await isResumeToken(bad, CODE, [SECRET]), JSON.stringify(bad.slice(0, 50))).toBe(false);
    }
  });
});
