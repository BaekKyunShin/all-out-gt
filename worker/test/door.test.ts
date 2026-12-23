import { runInDurableObject } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { CLOSE } from '../../src/online/room/protocol';
import { newResumeToken } from '../../src/online/room/ticket';
import { Budget } from '../src/budget';
import type { Env } from '../src/env';
import door from '../src/index';
import { ask, hello, newCode, PAGE, SECRET, setClock, startClock, ticket } from './kit';

/** 앞단의 설정: 비밀값과 하루 예산 단계. */

beforeEach(startClock);
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const OLD = 'test-only-old-room-secret-0123456789abc';
const call = (path: string, query: Record<string, string>, more: Partial<Env> = {}, headers: Record<string, string> = { Origin: PAGE }): Promise<Response> =>
  door.fetch(new Request(`https://room.example${path}?${new URLSearchParams(query)}`, { headers: { Upgrade: 'websocket', ...headers } }) as never, { ...env, ...more });

it('비밀값이 없거나 짧거나 빈칸이 딸려 왔으면 열지 않는다(값은 찍지 않는다)', async () => {
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  const code = newCode(), pass = await ticket(1, code, 'create'), peek = await ticket(1, code, 'peek');
  for (const more of [{ ROOM_SECRET: undefined }, { ROOM_SECRET: '' }, { ROOM_SECRET: 'x'.repeat(31) }, { ROOM_SECRET: `${SECRET}\n` }, { ROOM_SECRET_OLD: 'short' }] as Partial<Env>[]) {
    expect((await call('/ws', { ticket: pass, hello }, more)).status).toBe(503);
    expect((await call('/peek', { ticket: peek }, more)).status).toBe(503);
    expect((await call('/status', {}, more)).status).toBe(503);
  }
  expect(JSON.stringify(log.mock.calls)).not.toContain(SECRET);
});

it('허용 출처가 비었거나 쉼표 · 빈칸이 남아 있어도 출처 없는 요청은 받지 않는다', async () => {
  const query = { ticket: await ticket(1, newCode(), 'create'), hello };
  for (const ALLOWED_ORIGINS of ['', ',', `${PAGE},`]) {
    expect((await call('/ws', query, { ALLOWED_ORIGINS }, {})).status, ALLOWED_ORIGINS).toBe(403);
    expect((await call('/ws', query, { ALLOWED_ORIGINS }, { Origin: '' })).status, ALLOWED_ORIGINS).toBe(403);
  }
  const res = await call('/ws', query, { ALLOWED_ORIGINS: `https://other.example, ${PAGE} ` });
  expect(res.status).toBe(101);
  res.webSocket!.accept();
});

it('비밀값을 바꾸는 동안은 옛 값으로 서명한 것도 받는다', async () => {
  const code = newCode(), old = await ticket(1, code, 'peek', {}, OLD);
  expect((await call('/peek', { ticket: old })).status).toBe(401);
  expect((await call('/peek', { ticket: old }, { ROOM_SECRET_OLD: OLD })).status).toBe(410);
  expect((await call('/peek', { ticket: old }, { ROOM_SECRET_OLD: '' })).status).toBe(401);
});

/** 소켓을 받자마자 닫힌 코드. */
async function why(query: Record<string, string>): Promise<number> {
  const { webSocket: ws } = await call('/ws', { hello, ...query });
  const closed = new Promise<number>((done) => ws!.addEventListener('close', ({ code }) => done(code)));
  ws!.accept();
  return closed;
}

it('틀린 입장권과 지어낸 재입장 토큰은 방 객체도 예산 객체도 깨우지 않는다', async () => {
  const wakes = [vi.spyOn(env.ROOM, 'getByName'), vi.spyOn(env.BUDGET, 'getByName')];
  const code = newCode();
  expect(await why({ ticket: await ticket(1, code, 'create', {}, OLD) })).toBe(CLOSE.auth);
  for (const resume of ['A'.repeat(43), (await newResumeToken(code, OLD)).token, (await newResumeToken(newCode(), SECRET)).token]) {
    expect(await why({ code, resume })).toBe(CLOSE.auth);
  }
  for (const wake of wakes) expect(wake).not.toHaveBeenCalled();
});

it('방 객체가 던지면 까닭을 말하며 닫는다: 잠깐의 일이면 다시 잇게, 아니면(하루 한도) 예산으로', async () => {
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  const code = newCode(), pass = await ticket(1, code, 'create');
  for (const [more, reason] of [[{}, CLOSE.budget], [{ retryable: true }, CLOSE.retry], [{ overloaded: true }, CLOSE.retry], [{ durableObjectReset: true }, CLOSE.retry]] as const) {
    vi.spyOn(env.ROOM, 'getByName').mockReturnValue({ fetch: async () => { throw Object.assign(new Error('Exceeded allowed volume'), more); } } as never);
    expect(await why({ ticket: pass })).toBe(reason);
  }
  expect(log).toHaveBeenCalledTimes(4);
  expect(JSON.stringify(log.mock.calls.map((c) => c.map(String)))).not.toContain(pass);
});

it('/status는 하루 예산의 단계만 답한다. 예산 객체에는 1분에 한 번만 묻는다', async () => {
  const status = async () => {
    setClock(Date.now() + 60_000);
    return (await ask('/status')).json();
  };
  setClock(Date.UTC(2027, 1, 1, 12));
  expect(await status()).toEqual({ stage: 'open' });
  const budget = env.BUDGET.getByName('all');
  for (const [requests, stage] of [[70_000, 'noRooms'], [15_000, 'noRaces'], [10_000, 'noEntry']] as const) {
    await budget.report({ requests, rows: 0 });
    expect(await status()).toEqual({ stage });
  }
  setClock(Date.UTC(2027, 1, 2));
  const stage = vi.spyOn(Budget.prototype, 'stage');
  expect(await status()).toEqual({ stage: 'open' });
  setClock(Date.now() + 59_000);
  for (let k = 0; k < 20; k++) expect(await (await ask('/status')).json()).toEqual({ stage: 'open' });
  expect(stage).toHaveBeenCalledOnce();
  await runInDurableObject(budget, (_, state) => state.storage.deleteAll());
});
