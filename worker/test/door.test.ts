import { runInDurableObject } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { CLOSE } from '../../src/online/room/protocol';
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

it('틀린 입장권은 방 객체를 깨우지 않는다', async () => {
  const wake = vi.spyOn(env.ROOM, 'getByName');
  const res = await call('/ws', { ticket: await ticket(1, newCode(), 'create', {}, OLD), hello }, { ROOM: env.ROOM });
  const { webSocket: ws } = res;
  const closed = new Promise<number>((done) => ws!.addEventListener('close', ({ code }) => done(code)));
  ws!.accept();
  expect(await closed).toBe(CLOSE.auth);
  expect(wake).not.toHaveBeenCalled();
});

it('/status는 하루 예산의 단계만 답한다', async () => {
  const status = async () => (await ask('/status')).json();
  setClock(Date.UTC(2027, 1, 1, 23, 59));
  expect(await status()).toEqual({ stage: 'open' });
  const budget = env.BUDGET.getByName('all');
  for (const [requests, stage] of [[70_000, 'noRooms'], [15_000, 'noRaces'], [10_000, 'noEntry']] as const) {
    await budget.report({ requests, rows: 0 });
    expect(await status()).toEqual({ stage });
  }
  setClock(Date.UTC(2027, 1, 2));
  expect(await status()).toEqual({ stage: 'open' });
  await runInDurableObject(budget, (_, state) => state.storage.deleteAll());
});
