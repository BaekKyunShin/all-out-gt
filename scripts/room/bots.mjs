// 떠 있는 개발 서버의 친구 방에 봇을 앉힌다 — 대기실과 주행 화면을 친구 없이 볼 때 쓴다. Ctrl+C로 모두 나간다.
// 실행: node scripts/room/bots.mjs --code 482913 [--n 3] [--url http://localhost:5173]
//   봇은 준비하고, 방장이 출발시키면 게임과 같은 판을 화면 없이 달리고(부딪히기도 한다), 판이 끝나면 다시 준비한다.
//   --lobby       대기실에 앉아만 있는다. --mix를 더하면 준비 · 차고 · 불러오는 중 · 끊김을 저마다 돌아가며 보인다.
//   --code를 빼면 봇이 방장이 되어 방을 만들고 코드를 찍는다. 모두 준비하면 출발시킨다. 이때만 방의 설정을 고른다:
//     --laps(기본 1) · --track(기본 coast) · --tod(기본 day) · --weather(기본 clear) · --ai(AI 수, 기본 0) · --pass(친구 차가 부딪히지 않고 통과한다)
//   너무 자주 부르면 한도에 걸린다(같은 봇의 로그인 15분에 10번 · 방 만들기 한 시간에 10번). 그만큼 기다리면 풀린다.
import { resolve } from 'node:path';
import { runnerImport } from 'vite';

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : fallback;
};
const has = (name) => process.argv.includes(`--${name}`);
const fail = (why) => {
  console.error(why);
  process.exit(1);
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// 부를 때마다 같은 계정을 쓴다(개발 DB에 계정이 쌓이지 않게)
const HOST = '봇방장';
const NICKS = ['봇하나', '봇둘', '봇셋', '봇넷', '봇다섯', '봇여섯', '봇일곱'];

const code = arg('code');
const n = Number(arg('n', '3'));
const url = new URL(arg('url', 'http://localhost:5173'));
if (!['localhost', '127.0.0.1'].includes(url.hostname)) fail(`이 컴퓨터의 개발 서버에만 쓴다: ${url.origin}`); // 배포 DB에 봇 계정을 만들지 않게
if (code !== undefined && !/^\d{6}$/.test(code)) fail('방 코드는 숫자 여섯 자리다');
if (!Number.isInteger(n) || n < (code ? 1 : 0) || n > NICKS.length) fail(`--n은 ${NICKS.length}까지다`);
if (has('mix') && !has('lobby')) fail('--mix는 --lobby와 같이 쓴다');
if (code !== undefined && ['laps', 'track', 'tod', 'weather', 'ai', 'pass'].some(has)) fail('방의 설정(--laps 등)은 봇이 방을 만들 때만 고른다. 들어간 방의 설정은 방장이 정한다');
const page = url.origin;

const root = resolve(import.meta.dirname, '../..');
const { module } = await runnerImport(resolve(root, 'server/roomBots.ts'), { root, logLevel: 'warn' });
const { carOf, headless, keepRacing, RoomBot, roomConfig, signIn, troubleOf } = module;

let config;
try {
  config = roomConfig(arg('track', 'coast'), Number(arg('laps', '1')), { timeOfDay: arg('tod'), weather: arg('weather'), bump: !has('pass') });
} catch (e) {
  fail(e.message);
}
const login = (nick) => signIn(page, nick).catch((e) => fail(e.message));
const bots = [];
process.on('SIGINT', async () => {
  for (const bot of bots) bot.leave();
  await wait(300); // 나간다는 말이 닿을 틈
  process.exit(0);
});

/** 방에 앉을 때까지 기다린다. 들어가지 못하면 그 까닭을 찍고 끝낸다. */
const seated = (bot) =>
  new Promise((done) => {
    const look = () => {
      const { link } = bot.client.state();
      if (link.at === 'on') done(bot);
      if (link.at === 'off') fail(`${bot.account.nick}: ${link.why === 'missing' ? '없는 방이다' : troubleOf(link.why, link.retryAfterSec)}`);
    };
    bot.client.subscribe(look);
    look();
  });
const sit = (account, want, k) =>
  seated(new RoomBot({
    account, want, page, config, car: carOf(k, null),
    drive: (race, client, room) => headless(race, client, room, 0.72 + Math.random() * 0.14),
  }));

let want = { code };
if (code === undefined) {
  const boss = await sit(await login(HOST), { create: true }, 0);
  bots.push(boss);
  want = { code: boss.room.code };
  for (let k = 0; k < Number(arg('ai', '0')); k++) boss.client.send({ t: 'ai', add: true });
  console.log(`방을 만들었다: ${want.code}`);
}
for (let k = 0; k < n; k++) bots.push(await sit(await login(NICKS[k]), want, k + 1));
console.log(`앉았다: ${bots.map((b) => b.account.nick).join(' · ')}`);

/** 방이 거절한 까닭(protocol.ts의 no). */
const NO = {
  unready: '준비하지 않은 사람이 있다',
  build: '게임 버전이 다른 사람이 있다(모두 새로 고친다)',
  class: '차가 방의 등급 제한에 걸린다',
  budget: '방 서버의 오늘 한도가 다 찼다',
  alone: '같이 달릴 사람이 없다',
};
for (const bot of bots) {
  bot.client.on((news) => {
    if (news.t === 'no') console.log(`${bot.account.nick}: 방이 받지 않았다 — ${NO[news.why] ?? news.why}`);
  });
  let was = 'on';
  bot.client.subscribe(() => {
    const { at, why } = bot.client.state().link;
    if (at === 'off' && was !== 'off') console.log(`${bot.account.nick}: 방에서 나왔다(${why})`);
    was = at;
    if (bots.every((b) => b.client.state().link.at === 'off')) process.exit(0);
  });
}
bots[0].client.on((news) => {
  if (news.t === 'go') console.log(`출발: ${news.race.runners.map((r) => r.nick).join(' · ')}`);
  if (news.t === 'finish') console.log(`결승: ${bots[0].room.race?.runners.find((r) => r.id === news.id)?.nick} ${(news.ms / 1000).toFixed(3)}초`);
});

if (!has('lobby')) bots.forEach((bot, k) => keepRacing(bot, k, code === undefined && k === 0));
else if (has('mix')) {
  const looks = [
    (bot) => bot.ready(),
    (bot) => bot.client.send({ t: 'away', what: 'garage' }),
    (bot) => bot.client.send({ t: 'away', what: 'loading', pct: 60 }),
    (bot) => bot.offline(),
  ];
  for (let turn = 0; ; turn++) {
    for (const [k, bot] of bots.entries()) {
      bot.online();
      bot.client.send({ t: 'away', what: null });
      looks[(turn + k) % looks.length](bot);
    }
    await wait(8000);
  }
}
