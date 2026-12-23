// 방 서버의 지연 · 순서 · 휴면에서 깨는 시간을 잰다(약 1분). 새 방을 하나 만들어 스스로 출발하고, 끝나면 모두 나가 방을 지운다.
// 실행: ROOM_SECRET=… node scripts/room/room-bench.mjs --url wss://….pages.dev [--n 8] [--seconds 30] [--sleep 20] [--origin https://all-out-gt.vercel.app]
//   ROOM_SECRET = 그 방 서버의 입장권 비밀값(명령 기록에 남지 않게 인자로는 받지 않는다). 배포에 대고 재면 그날의 무료 한도를 쓴다(끝에 찍는다).
//   지연 = 한 사람이 보낸 조작 묶음이 방의 장부를 거쳐 모두에게(보낸 사람까지) 닿기까지(같은 컴퓨터라 시계가 같다 — 방까지 한 번 갔다 온 시간이다).
import { randomInt } from 'node:crypto';
import { resolve } from 'node:path';
import { runnerImport } from 'vite';
import { WebSocket } from 'ws';

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : fallback;
};
const url = arg('url', 'ws://localhost:8788');
const origin = arg('origin', 'https://all-out-gt.vercel.app');
const n = Number(arg('n', '8'));
const seconds = Number(arg('seconds', '30'));
const sleep = Number(arg('sleep', '20'));
const secret = process.env.ROOM_SECRET;
if (!secret) {
  console.error('ROOM_SECRET 환경 변수가 없다');
  process.exit(1);
}

const root = resolve(import.meta.dirname, '../..');
const load = async (name) => (await runnerImport(resolve(root, `src/online/room/${name}.ts`), { root, logLevel: 'warn' })).module;
const [{ signTicket, TICKET_LIFE_MS }, { joinUrl }, { encodeBatch, openNews }, { PING, PONG, ROOM_PROTOCOL }] =
  await Promise.all(['ticket', 'hello', 'sheetCodec', 'protocol'].map(load));

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const pick = (sorted, q) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * q))];
const line = (name, values) => {
  const s = [...values].sort((a, b) => a - b);
  if (s.length === 0) return console.log(`${name}: 하나도 오지 않았다`);
  console.log(`${name}: 중앙값 ${pick(s, 0.5).toFixed(0)}ms · 95% ${pick(s, 0.95).toFixed(0)}ms · 99% ${pick(s, 0.99).toFixed(0)}ms · 최대 ${s.at(-1).toFixed(0)}ms (${s.length}개)`);
};

const http = url.replace(/^ws/, 'http');
const trace = await fetch(`${http}/cdn-cgi/trace`).then((r) => r.text()).catch(() => '');
console.log('접속한 곳:', /^colo=(\w+)/m.exec(trace)?.[1] ?? '모름', '· 예산:', await fetch(`${http}/status`).then((r) => r.text()));

const code = String(randomInt(1_000_000)).padStart(6, '0');
const car = { carId: 'car-a', paint: null, carClass: 'S' };
const config = { trackId: 'coast', laps: 5, timeOfDay: 'day', weather: 'clear', classes: null, bump: true };
let messages = 0;

/** 들어와 환영을 받은 사람. hear는 그 종류의 다음 메시지를 기다린다. */
async function enter(id) {
  const iat = Date.now();
  const ticket = await signTicket({ v: 1, aud: 'room', id, nick: `측정${id}`, code, use: id === 1 ? 'create' : 'join', iat, exp: iat + TICKET_LIFE_MS }, secret);
  const t0 = performance.now();
  const ws = new WebSocket(joinUrl(url, ticket, { v: ROOM_PROTOCOL, build: 'bench', car, config, win: `${id}`, again: false }), { origin });
  const waiting = [];
  const p = {
    id, ws, onSheets: () => {},
    hear: (ok) => new Promise((done, fail) => {
      waiting.push({ ok, done });
      setTimeout(() => fail(new Error('기다리던 답이 오지 않았다')), 15_000).unref();
    }),
    send(data) {
      messages++;
      ws.send(typeof data === 'object' && !ArrayBuffer.isView(data) ? JSON.stringify(data) : data);
    },
  };
  ws.on('message', (data, isBinary) => {
    if (isBinary) return p.onSheets(new Uint8Array(data));
    const text = String(data), msg = text === PONG ? { t: PONG } : JSON.parse(text);
    for (const w of waiting.filter(({ ok }) => ok(msg))) waiting.splice(waiting.indexOf(w), 1)[0].done(msg);
  });
  ws.on('error', (e) => console.error(`${id}번 소켓: ${e.message}`));
  ws.on('close', (why) => why !== 1000 && why !== 1005 && console.error(`${id}번이 닫혔다(${why})`));
  await p.hear((m) => m.t === 'welcome');
  p.ms = performance.now() - t0;
  return p;
}

const all = [];
for (let id = 1; id <= n; id++) all.push(await enter(id));
line('입장(연결부터 환영까지)', all.map((p) => p.ms));
const [host, second] = all;
const ready = host.hear((m) => m.t === 'room' && m.room.seats.filter((s) => s.ready).length === n - 1);
for (const p of all.slice(1)) p.send({ t: 'ready', on: true });
await ready;
const started = host.hear((m) => m.t === 'go');
host.send({ t: 'start', without: [] });
const { race, now } = await started;
await wait(race.goAt - now);

/** 여덟 명이 붙어 달릴 때의 박자(틱): 한 사람이 1초에 8.5개쯤. */
const GAP = 14, gap = GAP / 0.12;
const delays = [], sentAt = new Map();
let disorder = 0, sent = 0;
for (const p of all) {
  const last = new Map();
  p.onSheets = (bytes) => {
    const news = openNews(bytes);
    if (!news) return; // 통째로 온 장부
    const { runner, cov } = news;
    delays.push(performance.now() - sentAt.get(`${runner} ${cov}`));
    if (cov <= (last.get(runner) ?? 0)) disorder++;
    last.set(runner, cov);
  };
}
const start = performance.now(), end = start + seconds * 1000;
await Promise.all(all.map(async (p, k) => {
  const runner = race.runners.findIndex((r) => r.id === p.id);
  let cov = 0;
  for (let n = 1; performance.now() < end; n++) {
    await wait(start + gap * (n + k / all.length) - performance.now());
    const from = cov;
    cov = n * GAP;
    sentAt.set(`${runner} ${cov}`, performance.now());
    p.send(encodeBatch({ from, cov, assists: 0, mark: null, lines: [{ tick: from, kind: 0, value: 1 + (n % 2) }] }));
    sent++;
  }
}));
await wait(1000);
line(`조작 중계(${n}명 · 초당 ${(1000 / gap).toFixed(1)}번)`, delays);
console.log(`보낸 묶음 ${sent} · 받은 묶음 ${delays.length}/${sent * n} · 순서 뒤바뀜 ${disorder}`);

const ask = async (p, data, ok) => {
  const t0 = performance.now(), answer = p.hear(ok);
  p.send(data);
  await answer;
  return performance.now() - t0;
};
const time = () => ask(host, { t: 'time', c: 0 }, (m) => m.t === 'time');
const awake = [];
for (let k = 0; k < 10; k++) awake.push(await time());
line('깨어 있을 때 왕복', awake);
// 달리는 판의 방은 쉬지 않는다: 모두 그만두고 대기실로 돌아온 뒤에 잰다
const lobby = host.hear((m) => m.t === 'room' && m.room.phase === 'lobby');
for (const p of all) p.send({ t: 'stop', distance: 0 });
await lobby;
await wait(sleep * 1000);
console.log(`자동 응답 핑 ${(await ask(second, PING, (m) => m.t === PONG)).toFixed(0)}ms`);
console.log(`${sleep}초 쉰 뒤 첫 왕복 ${(await time()).toFixed(0)}ms`);

for (const p of all) p.send({ t: 'leave' });
await wait(500);
for (const p of all) p.ws.close();
console.log(`쓴 요청 약 ${(n + messages / 20 + 6).toFixed(0)}개(연결 ${n} · 메시지 ${messages}개를 20으로 나눔 · 예산과 알람)`);
