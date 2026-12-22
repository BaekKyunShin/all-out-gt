import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { WebSocket } from 'ws';
import { RoomLink } from '../src/app/room/roomLink';
import { AccountState } from '../src/online/account';
import type { RoomNews } from '../src/online/room/client';
import { readInvite } from '../src/online/room/invite';
import { SaveStore } from '../src/save/store';
import { apiMiddleware, DEV_ONLY_ROOM_SECRET, DEV_ONLY_SALT, roomUpgrade } from './devApi';
import { openDevRooms, type DevRooms } from './devRoom';
import { handle, MAX_BODY } from './http/handlers';
import { signIn, type BotAccount } from './roomBots';
import { useMemoryDb } from './testKit';

/**
 * 게임이 쥐는 방 연결(RoomLink)을 진짜 서버에 물려 본다: 로그인 → 입장권 → 소켓 → 방까지 한 길로 이어지는지. 경우 하나하나는
 * src/app/room/roomLink.test.ts의 일이다. src는 server를 가져오지 못해 여기에 둔다.
 */

vi.setConfig({ testTimeout: 30_000 }); // 바쁜 컴퓨터에서도 until이 먼저 끝나게

const { db } = useMemoryDb();
let server: Server, rooms: DevRooms, page: string;
const links: RoomLink[] = [];

beforeEach(async () => {
  const api = apiMiddleware(async () => ({ handle, maxBody: MAX_BODY, deps: { db, ipSalt: DEV_ONLY_SALT, room: rooms.server } }));
  server = createServer((req, res) => api(req, res, () => void res.writeHead(404).end()));
  server.on('upgrade', roomUpgrade(async () => rooms));
  await new Promise<void>((done) => server.listen(0, 'localhost', done));
  const { port } = server.address() as AddressInfo;
  rooms = openDevRooms({ port, secret: DEV_ONLY_ROOM_SECRET });
  page = `http://localhost:${port}`;
});
afterEach(async () => {
  for (const link of links.splice(0)) link.leave();
  rooms.close();
  const shut = new Promise((done) => server.close(done));
  server.closeAllConnections();
  await shut;
});

async function until(done: () => boolean): Promise<void> {
  const end = performance.now() + 20_000;
  while (!done()) {
    if (performance.now() > end) throw new Error('기다리던 일이 일어나지 않았다');
    await new Promise((next) => setImmediate(next));
  }
}

/** 게임을 연 창 하나. */
function openGame({ id, nick, api }: BotAccount, carId: string) {
  const account = new AccountState(null), save = new SaveStore(null);
  account.set({ id, nickname: nick });
  save.update((d) => { d.last.carId = carId; });
  const link = new RoomLink(api, account, save, {
    open: (url) => new WebSocket(url, { origin: page }),
    now: () => performance.now(),
    later(fn, ms) {
      const timer = setTimeout(fn, ms);
      return () => clearTimeout(timer);
    },
    random: Math.random,
  });
  links.push(link);
  const news: RoomNews[] = [];
  link.on((n) => news.push(n));
  return {
    id, account, save, link, news,
    /** 이어져 있으면 'on', 끝났으면 그 까닭. */
    get at() {
      const at = link.view()?.link;
      return at?.at === 'off' ? at.why : at?.at;
    },
    seatOf: (who: number) => link.view()?.room?.seats.find((s) => s.id === who),
  };
}

it('방을 만들고 링크로 들어와 서로의 차와 상태를 보다가, 로그아웃하면 나간다', async () => {
  const a = openGame(await signIn(page, '방만든이'), 'lamborghini-aventador-svj');
  const b = openGame(await signIn(page, '놀러온이'), 'mazda-rx7');
  b.link.setLoading(true, 40);
  a.link.create();
  await until(() => a.at === 'on');
  b.link.enter(readInvite(`${page}/?room=${a.link.view()!.code}`)!);
  await until(() => a.seatOf(b.id)?.pct === 40);
  expect(a.seatOf(b.id)).toMatchObject({ nick: '놀러온이', carId: 'mazda-rx7', carClass: 'B', away: 'loading' });
  expect(b.link.view()!.room).toMatchObject({ hostId: a.id, config: { trackId: 'coast', laps: 2 } });

  b.link.setLoading(false);
  b.link.setGarage(true);
  await until(() => a.seatOf(b.id)?.away === 'garage');
  b.save.update((d) => { d.last.carId = 'audi-r8-v10'; });
  b.link.setGarage(false);
  await until(() => a.seatOf(b.id)?.away === null);
  expect(a.seatOf(b.id)).toMatchObject({ carId: 'audi-r8-v10' });

  a.link.send({ t: 'chat', text: '차 멋지다' });
  await until(() => b.news.some((n) => n.t === 'chat' && n.text === '차 멋지다'));

  b.account.clear();
  expect(b.at).toBe('login');
  await until(() => a.seatOf(b.id) === undefined);
  expect(a.at).toBe('on');
});

it('같은 계정의 다른 창이 이어받으면 까닭이 남고, 다시 하면 이 창으로 돌아온다. 끝난 로그인과 없는 방도 까닭이 남는다', async () => {
  const me = await signIn(page, '창둘연이');
  const first = openGame(me, 'mazda-rx7'), second = openGame(me, 'mazda-rx7');
  first.link.create();
  await until(() => first.at === 'on');
  const { code } = first.link.view()!;
  second.link.enter(code!);
  await until(() => first.at === 'replaced' && second.at === 'on');
  first.link.retry();
  await until(() => first.at === 'on' && second.at === 'replaced');
  expect(first.link.view()!.code).toBe(code);

  second.link.enter(code === '000000' ? '000001' : '000000');
  await until(() => second.at === 'missing');
  await me.api.logout();
  second.link.retry();
  await until(() => second.at === 'login');
  expect(second.account.id).toBeUndefined();
});
