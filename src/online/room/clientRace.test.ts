import { describe, expect, it } from 'vitest';
import { roomWorld } from './clientWorld';
import type { Person } from './clientWorld';
import { SEC } from './roomTestKit';

/**
 * 달리다 끊긴 사람을 진짜 방에서 본다: 인터넷이 돌아왔으면 판이 끝나기 전에 이어져 그 사람의 기록이 결과에 들어야 한다.
 * 브라우저의 online 이벤트는 오지 않는 것으로 친다(와이파이는 붙어 있고 그 너머만 끊기면 오지 않는다).
 */

const HOST = 1, FRIEND = 2, ME = 3;
/** 흔들기의 난수들. */
const RANDOMS = [0, 0.25, 0.5, 0.75, 0.999];

/** 셋이 달린다. 시각은 GO부터 센 초. */
async function race(random = 0.5) {
  const w = roomWorld(() => random);
  const [host, friend, me] = [await w.enter(HOST), await w.enter(FRIEND), await w.enter(ME)];
  for (const p of [friend, me]) p.client.send({ t: 'ready', on: true });
  await w.pass(100);
  host.client.send({ t: 'start', without: [] });
  await w.pass(100);
  const { goAt } = me.room().race!;
  const at = (sec: number): Promise<void> => w.pass(Math.round(goAt + sec * SEC) - w.now());
  return {
    w, host, friend, me, goAt, at,
    link: () => me.client.state().link,
    async finish(p: Person, sec: number): Promise<void> {
      await at(sec);
      p.client.send({ t: 'finish', ms: sec * SEC, bestLapMs: 27_000 });
    },
    /** 이제 풀린다. 내가 새 소켓으로 이어질 때까지 민다(길어야 90초). 그 시각을 준다. */
    async again(): Promise<number> {
      me.net('ok');
      const healed = w.now(), { heardAt } = me.client;
      while (w.now() < healed + 90 * SEC && (me.client.heardAt === heardAt || me.client.state().link.at !== 'on')) await w.pass(10);
      return (w.now() - goAt) / SEC;
    },
  };
}
type Race = Awaited<ReturnType<typeof race>>;

/** 나는 40초에 끊기고 55.8초에 결승한다. 인터넷은 57초에 돌아오고 판은 65.2초에 끝난다. */
async function comeBack(r: Race, how: 'down' | 'stuck'): Promise<void> {
  await r.at(39.9);
  r.friend.client.send({ t: 'chat', text: '간다' }); // 끊기기 바로 전까지 방의 소식이 온다
  await r.at(40);
  r.me.net(how);
}

describe('레이스 중에 40초부터 57초까지 끊기고, 그사이 55.8초에 결승했다. 판이 65.2초에 끝나기 전에 이어져 내 기록이 든다', () => {
  it.each(RANDOMS)('끊긴 것을 브라우저가 안다(흔들기 %f)', async (random) => {
    const r = await race(random);
    await comeBack(r, 'down');
    await r.finish(r.host, 50);
    await r.finish(r.me, 55.8);
    await r.at(57);
    r.me.net('ok');
    await r.finish(r.friend, 65.2);
    await r.at(65.3);
    expect(r.host.room().results).toMatchObject([{ id: HOST, rank: 1 }, { id: ME, rank: 2, ms: 55_800 }, { id: FRIEND, rank: 3 }]);
    expect(r.me.room().phase).toBe('results');
  });

  it.each(RANDOMS)('회선만 멎어 끊긴 소식이 없다(흔들기 %f)', async (random) => {
    const r = await race(random);
    await r.finish(r.host, 30.2); // 마감 60.2초 + 늦은 보고 5초
    await comeBack(r, 'stuck');
    await r.finish(r.me, 55.8);
    await r.at(57);
    r.me.net('ok');
    await r.finish(r.friend, 58);
    await r.at(65.3);
    expect(r.host.room().results).toMatchObject([{ id: HOST, rank: 1 }, { id: ME, rank: 2, ms: 55_800 }, { id: FRIEND, rank: 3 }]);
    expect(r.me.room().phase).toBe('results');
  });
});

describe('57초에 인터넷이 돌아온 뒤 다시 이어지는 때(끊긴 때와 흔들기를 바꿔 가며)', () => {
  async function each(how: 'down' | 'stuck', look: (backAt: number, cutAt: number) => void, back: (r: Race) => void = () => {}): Promise<void> {
    for (const random of RANDOMS) {
      for (let cut = 20; cut < 57; cut += 0.7) {
        const r = await race(random);
        await r.at(cut);
        r.me.net(how);
        await r.at(57);
        const again = r.again();
        back(r);
        look(await again, cut);
        expect(r.me.knocks()).toBe(2); // 끊긴 동안의 시도는 방에 닿지 않는다: 두드린 것은 들어올 때와 이때뿐이다
      }
    }
  }

  it('끊긴 것을 브라우저가 알면 2.4초 안', async () => {
    await each('down', (at) => expect(at).toBeLessThan(57 + 2.4 + 0.1));
  });

  it('회선만 멎었으면 7.4초 안. 멎은 지 얼마 안 되어 풀렸으면 옛 소켓이 죽은 것을 아는 데 12초, 첫 시도까지 1.2초', async () => {
    await each('stuck', (at, cut) => {
      const long = 57 - cut > 21; // 오래 멎었으면 넉넉히 기다리는 셋째 시도에 걸릴 수 있다
      expect(at).toBeLessThan(Math.max(57 + (long ? 12.4 : 7.4), cut + 12 + 1.2) + 0.1);
    });
  });

  it('돌아온 것을 누가 알려 주면(online 이벤트 → retryNow) 바로', async () => {
    await each('down', (at) => expect(at).toBeLessThan(57.1), (r) => r.me.client.retryNow());
  });
});

describe('느리지만 산 회선(새 연결은 환영까지 세 번 오간다)', () => {
  /** 돌아온 뒤 이어지기까지(초). 끊긴 때와 흔들기를 바꿔 가며 가장 오래 걸린 것. */
  async function worst(rtt: number, how: 'down' | 'stuck'): Promise<number> {
    let most = 0;
    for (const random of [0, 0.5, 0.999]) {
      for (let cut = 20; cut < 57; cut += 2.3) {
        const r = await race(random);
        await r.at(10);
        r.me.slow(rtt);
        await r.at(cut);
        r.me.net(how);
        await r.at(57);
        most = Math.max(most, (await r.again()) - 57);
        expect(r.link(), `${rtt}ms ${how} ${cut}초 ${random}`).toEqual({ at: 'on' });
      }
    }
    return most;
  }

  // 왕복이 1.7초를 넘으면 넉넉히 기다리는 셋째 시도에서 이어진다. 그 앞의 시도가 방에 닿기만 하고 그쳤으면 토큰이 이미 바뀌어 한 번 더 오간다
  it.each([[500, 5, 14], [1600, 8, 18], [2000, 30, 39], [3000, 36, 45]])('왕복 %ims: 끊겼다 돌아오면 %i초, 회선만 멎었으면 %i초 안에 이어진다', async (rtt, down, stuck) => {
    expect(await worst(rtt, 'down')).toBeLessThan(down);
    expect(await worst(rtt, 'stuck')).toBeLessThan(stuck);
  });
});

it('이어지자마자 끊기기를 2분 동안 되풀이해도 도배로 쫓겨나지 않고, 풀리면 이어져 기록이 든다', async () => {
  const r = await race(0); // 가장 잦게
  await r.at(5);
  r.me.client.send({ t: 'lap', laps: 1, distance: 3500 });
  while (r.w.now() < r.goAt + 125 * SEC) {
    if (r.link().at === 'on') {
      await r.w.pass(100);
      r.me.net('down');
      r.me.net('ok');
    }
    await r.w.pass(50);
  }
  expect(r.me.knocks()).toBeGreaterThan(60);
  expect(r.w.codes().filter((c) => c !== null && c !== 1006)).toEqual([]);
  await r.w.pass(3 * SEC);
  expect(r.link()).toEqual({ at: 'on' });
  r.me.client.send({ t: 'finish', ms: 55_800, bestLapMs: 27_000 });
  await r.w.pass(100);
  expect(r.host.room().race!.runners.find((v) => v.id === ME)).toMatchObject({ laps: 2, ms: 55_800 });
});
