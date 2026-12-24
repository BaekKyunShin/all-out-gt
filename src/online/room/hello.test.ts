import { describe, expect, it } from 'vitest';
import { joinUrl, readHello, resumeUrl, writeHello } from './hello';
import type { Hello } from './hello';
import { MSG_MAX_BYTES } from './parse';
import { ROOM_PROTOCOL } from './protocol';

/** 소켓을 열 때 주소에 싣는 첫인사(방 서버는 낯선 주소에서 읽는다). */

const HELLO: Hello = {
  v: ROOM_PROTOCOL,
  build: '3.1',
  car: { carId: 'porsche-911-gt3-rs', paint: 0x2366c4, carClass: 'S' },
  config: { trackId: 'coast', laps: 2, timeOfDay: 'sunset', weather: 'clear', classes: null, bump: true },
  win: '0.8414709848078965',
  again: false,
};
const read = (v: unknown) => readHello(JSON.stringify(v));

describe('첫인사 읽기', () => {
  it('쓴 그대로 읽는다', () => {
    expect(readHello(writeHello(HELLO))).toStrictEqual(HELLO);
    const plain: Hello = { ...HELLO, again: true, car: { ...HELLO.car, paint: null }, config: { ...HELLO.config, classes: ['A', 'B'] } };
    expect(readHello(writeHello(plain))).toStrictEqual(plain);
  });

  it('모르는 칸은 버린다', () => {
    expect(read({ ...HELLO, admin: true, car: { ...HELLO.car, wins: 9 }, config: { ...HELLO.config, ai: 7 } })).toStrictEqual(HELLO);
  });

  it.each(['', '{', 'null', '[]', '"hello"', '{}', '{"v":null}', '{"v":"1"}', '{"v":1e999}', '{"__proto__":{"v":1}}'])('첫인사가 아님: %s', (text) => {
    expect(readHello(text)).toBeUndefined();
  });

  it.each([
    ['버전 없음', { ...HELLO, v: undefined }],
    ['게임 버전이 빈 글', { ...HELLO, build: '' }],
    ['게임 버전이 너무 긺', { ...HELLO, build: 'x'.repeat(25) }],
    ['차 없음', { ...HELLO, car: undefined }],
    ['차가 배열', { ...HELLO, car: [] }],
    ['차 id가 너무 긺', { ...HELLO, car: { ...HELLO.car, carId: 'x'.repeat(33) } }],
    ['색이 소수', { ...HELLO, car: { ...HELLO.car, paint: 1.5 } }],
    ['설정 없음', { ...HELLO, config: undefined }],
    ['부딪히기 칸 없음', { ...HELLO, config: { ...HELLO.config, bump: undefined } }],
    ['랩 수가 범위 밖', { ...HELLO, config: { ...HELLO.config, laps: 6 } }],
    ['창 번호 없음', { ...HELLO, win: undefined }],
    ['창 번호가 빈 글', { ...HELLO, win: '' }],
    ['창 번호가 너무 긺', { ...HELLO, win: 'x'.repeat(25) }],
    ['들어온 적 있는지 모름', { ...HELLO, again: undefined }],
    ['들어온 적 있는지가 참거짓이 아님', { ...HELLO, again: 1 }],
  ])('틀린 칸이 하나라도 있으면 받지 않는다: %s', (_, v) => {
    expect(read(v)).toBeUndefined();
  });

  it('전송 규칙의 버전이 다르면 나머지 꼴이 어떻든 「버전이 다름」이다(버리면 새로 고침을 안내할 수 없다)', () => {
    expect(read({ ...HELLO, v: ROOM_PROTOCOL + 1 })).toBe('version');
    expect(read({ v: ROOM_PROTOCOL + 1 })).toBe('version');
    expect(read({ v: ROOM_PROTOCOL - 1, car: 'porsche', config: [1] })).toBe('version');
  });

  it('1KB를 넘으면 읽지 않는다', () => {
    const room = MSG_MAX_BYTES - JSON.stringify({ ...HELLO, pad: '' }).length;
    expect(read({ ...HELLO, pad: 'x'.repeat(room) })).toStrictEqual(HELLO);
    expect(read({ ...HELLO, pad: 'x'.repeat(room + 1) })).toBeUndefined();
    expect(read({ v: ROOM_PROTOCOL + 1, pad: 'x'.repeat(MSG_MAX_BYTES) })).toBeUndefined();
  });
});

describe('소켓 주소', () => {
  const URL_DEV = 'ws://localhost:5173/room-ws';

  it('첫 입장은 입장권, 다시 잇기는 방 코드와 재입장 토큰을 싣는다', () => {
    const join = new URL(joinUrl(URL_DEV, 'aGk.c2ln-_', HELLO));
    expect(`${join.origin}${join.pathname}`).toBe('ws://localhost:5173/room-ws/ws');
    expect([...join.searchParams.keys()]).toEqual(['ticket', 'hello']);
    expect(join.searchParams.get('ticket')).toBe('aGk.c2ln-_');
    expect(readHello(join.searchParams.get('hello')!)).toStrictEqual(HELLO);

    const resume = new URL(resumeUrl('wss://room.example.dev', '048291', 'tok-_en', HELLO));
    expect(`${resume.protocol}//${resume.host}${resume.pathname}`).toBe('wss://room.example.dev/ws');
    expect([...resume.searchParams.keys()]).toEqual(['code', 'resume', 'hello']);
    expect([resume.searchParams.get('code'), resume.searchParams.get('resume')]).toEqual(['048291', 'tok-_en']);
    expect(readHello(resume.searchParams.get('hello')!)).toStrictEqual(HELLO);
  });

  it('주소에서 뜻이 있는 글자(& # % +)가 끼어도 그대로 돌아온다', () => {
    const odd: Hello = { ...HELLO, build: '1&2#3%4+5 6' };
    expect(readHello(new URL(joinUrl(URL_DEV, 't', odd)).searchParams.get('hello')!)).toStrictEqual(odd);
  });
});
