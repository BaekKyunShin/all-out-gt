// 메아리 방(worker/src/echo.ts)으로 지연 · 순서 · 휴면에서 깨는 시간을 잰다(약 1분).
// 실행: node scripts/room/echo-bench.mjs --url wss://….workers.dev --key <ECHO_KEY> [--n 8] [--hz 10] [--seconds 30] [--sleep 20]
//   지연 = 한 소켓이 보낸 자세 묶음이 방을 거쳐 다른 소켓에 닿기까지(같은 컴퓨터라 시계가 같다 — 방까지 한 번 갔다 온 시간이다).
const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : fallback;
};
const base = arg('url', 'ws://localhost:8787');
const key = arg('key', '');
const n = Number(arg('n', '8'));
const hz = Number(arg('hz', '10'));
const seconds = Number(arg('seconds', '30'));
const sleep = Number(arg('sleep', '20'));
const room = `bench-${Date.now()}`;
const query = `k=${key}&room=${room}`;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const pick = (sorted, q) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * q))];
const line = (name, values) => {
  const s = [...values].sort((a, b) => a - b);
  console.log(`${name}: 중앙값 ${pick(s, 0.5).toFixed(0)}ms · 95% ${pick(s, 0.95).toFixed(0)}ms · 99% ${pick(s, 0.99).toFixed(0)}ms · 최대 ${s.at(-1).toFixed(0)}ms (${s.length}개)`);
};

const where = await fetch(`${base.replace(/^ws/, 'http')}/where?${query}`);
console.log('위치(접속한 곳 · 방 객체):', where.ok ? JSON.stringify(await where.json()) : `실패 ${where.status}`);

const sockets = await Promise.all(
  Array.from({ length: n }, () => {
    const t0 = performance.now();
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(`${base}/ws?${query}`);
      ws.binaryType = 'arraybuffer';
      ws.onopen = () => resolve(Object.assign(ws, { openMs: performance.now() - t0 }));
      ws.onerror = () => reject(new Error('연결 실패'));
    });
  }),
);
line('연결', sockets.map((s) => s.openMs));

const delays = [];
let disorder = 0;
let sent = 0;
for (const ws of sockets) {
  const last = new Map();
  ws.onmessage = (e) => {
    const v = new DataView(e.data);
    const from = v.getUint8(0);
    const seq = v.getUint32(1);
    delays.push(performance.now() - v.getFloat64(5));
    if (seq <= (last.get(from) ?? 0)) disorder++;
    last.set(from, seq);
  };
}
const end = performance.now() + seconds * 1000;
await Promise.all(
  sockets.map(async (ws, i) => {
    await wait((1000 / hz) * (i / n));
    for (let seq = 1; performance.now() < end; seq++) {
      // 실제 자세 묶음 크기(표본 2개 = 74바이트).
      const v = new DataView(new ArrayBuffer(74));
      v.setUint8(0, i);
      v.setUint32(1, seq);
      v.setFloat64(5, performance.now());
      ws.send(v.buffer);
      sent++;
      await wait(1000 / hz);
    }
  }),
);
await wait(1000);
line(`자세 중계(${n}명 · 초당 ${hz}번)`, delays);
console.log(`보낸 묶음 ${sent} · 받은 묶음 ${delays.length}/${sent * (n - 1)} · 순서 뒤바뀜 ${disorder}`);

/** 글자 한 번의 왕복과 객체가 뜬 시각. */
const ask = (ws) =>
  new Promise((resolve) => {
    const t0 = performance.now();
    ws.onmessage = (e) => resolve({ ms: performance.now() - t0, ...JSON.parse(e.data) });
    ws.send('t');
  });
for (const ws of sockets) ws.onmessage = null;
const awake = [];
for (let i = 0; i < 10; i++) awake.push(await ask(sockets[0]));
line('깨어 있을 때 왕복', awake.map((a) => a.ms));
await wait(sleep * 1000);
const first = await ask(sockets[0]);
console.log(`${sleep}초 쉰 뒤 첫 왕복 ${first.ms.toFixed(0)}ms — ${first.born === awake[0].born ? '휴면하지 않았다' : '휴면했다가 깼다'}`);

// 자동 응답 핑: 답이 오는지와 방을 깨우지 않는지.
const pong = await new Promise((resolve) => {
  const t0 = performance.now();
  sockets[1].onmessage = (e) => resolve(`${e.data} ${(performance.now() - t0).toFixed(0)}ms`);
  sockets[1].send('p');
});
console.log('자동 응답 핑:', pong);
console.log(`들어온 메시지 합계 ${sent + 11}개(핑 1개 따로) + 연결 ${n}개 + /where 1개`);
for (const ws of sockets) ws.close(1000);
