// 친구 방 주행 시안의 배경판(lab/plates/race-*.jpg): 개발 서버의 실제 게임을 달리게 하고 친구들의 반투명한 차를 얹어 그 프레임을 찍는다.
// 실행: 개발 서버를 띄운 뒤(npx vite --config vite.agent.config.ts --port 5187 --strictPort)
//   node scripts/docs/race-plates.mjs [--url http://localhost:5187] [--only trio,full] [--out <폴더>]
//   색 확인판(여덟 명이 다 보이는 낮 · 밤비 · 눈길 · 노을, 어두운 기본 색 셋, 검정과 흰 차)은 --only all-day,all-night,all-snow,all-sunset,dark-day,dark-night,mono-day,mono-night,mono-snow --out <저장소 밖 폴더>
// 개발 서버여야 한다 — window.__apexGame(개발 전용)에 lab/raceStage.ts가 끼어든다. 맥에서는 헤드리스 크로미움을 GPU(Metal)로 돌린다.
// 화면의 카메라 · 속도 번짐 · 모션 블러는 게임 그대로다(내 차는 자동 주행). 판은 16:9 — 1024×768은 가운데를 잘라 쓴다
// (게임도 세로 화각이 고정이라 4:3에서 양옆이 잘린다. 같은 그림이다).
// 찍을 때 친구마다 이름표 자리(화면의 %와 카메라에서의 거리)와 내 차가 차지하는 네모(me)를 lab/plates/race-tags.json으로 내놓는다 — lab/hudRoom.ts가 쓴다.
import { chromium } from '@playwright/test';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const argv = process.argv.slice(2);
const arg = (name, fallback) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : fallback;
};
const url = arg('url', 'http://localhost:5187');
const only = arg('only', '').split(',').filter(Boolean);
const OUT = arg('out', join(dirname(fileURLToPath(import.meta.url)), '../../lab/plates'));

/** 코스 위 자리(진행거리 m): 바다 옆 완만한 왼쪽 코너 · 결승선 앞 · 결승선 뒤. */
const SEA = 3000;
const LINE = 316;
const DONE = 448;
/** 가까운 셋이 모두 앞에(이름표 세 개). */
const THREE = [null, [7.5, -2.9], [15, -7.2], [27, 1.2]];
/** 색 확인: 친구 일곱이 모두 앞에. */
const ALL = [null, [8, -3.4], [15, -7], [20, 0.8], [25, -3.6], [32, -7.4], [38, 0.6], [46, -4]];

/**
 * 판 하나: who = 사람(lab/roomRacers.ts의 이름 — 첫째가 나), spots = 사람마다 내 차에서 [앞, 왼쪽(, 옅기)] m(null이면 화면에 없음),
 * solid = 단단한 차로 그릴 사람의 차례(부딪히는 레이스), bots = AI의 자리, finish = 결승 t초 뒤의 회전 카메라(지금 레이스의 결승 연출).
 */
const PLATES = {
  // 평소: 나는 4명 중 3위. 둘이 앞, 하나는 뒤.
  trio: { s: SEA, spots: [null, [13, -4.6], null, [31, 0.8]] },
  // 여덟 명: 넷이 앞에. 두 번째로 가까운 사람이 12자 닉네임.
  full: { s: SEA, who: 'EVERYONE', spots: [null, [9, -3], null, [30, 0.6], [18, -7], [46, -4], null, null] },
  // 사람 둘 + AI 다섯(단단한 차)
  ai: { s: SEA, who: 'DUO', spots: [null, [17, -2.8]], ai: 5, bots: [[9, -6.2], [26, -7], [36, 0.6], [50, -3]] },
  // 겹쳐 달림: 거의 같은 자리
  over: { s: SEA, spots: [null, [1.9, -0.9], null, [27, 0.6]] },
  // 방금 나를 추월한 차
  passed: { s: SEA, spots: [null, [4.6, -2.7], null, [27, 0.6]] },
  // 앞에 있던 친구가 끊겨 옅어지는 중
  lost: { s: SEA, spots: [null, [13, -4.6, 0.42], null, [31, 0.8]] },
  // 내 인터넷이 끊겼다: 친구 차가 모두 사라졌다
  alone: { s: SEA, spots: [null, null, null, null] },
  // 마지막 랩에 막 들어섰다
  lap: { s: LINE + 90, spots: [null, [13, -4.6], null, [31, 0.8]] },
  // 1등이 들어왔고, 내 앞에는 한 사람만
  last: { s: SEA, spots: [null, null, null, [31, 0.8]] },
  // 결승 연출(1.1초 뒤): 내가 맨 먼저 · 0.08초(약 5m) 차이로 졌다
  won: { s: LINE + 76, finish: 1.1, spots: [null, [-13, -4.4], [-60, 0], [-34, 0.8]] },
  beaten: { s: LINE + 76, finish: 1.1, spots: [null, [5.2, -3.6], [-44, 0], null] },
  // 시간이 다 됐다(결승선까지 남았다)
  late: { s: 60, finish: 1.1, spots: [null, null, null, null] },
  // 결과표가 뜬 뒤(4초): 차는 화면 왼쪽, 뒤따라 들어오는 친구
  done: { s: DONE, finish: 4, spots: [null, [16, -3.4], null, [34, -5.5]] },
  // 부딪히는 레이스: 모두 단단한 차 · 옆구리를 맞댄 순간 · 멎은 친구만 반투명 · 밤
  solid: { s: SEA, solid: [1, 3], spots: [null, [13, -4.6], null, [31, 0.8]] },
  bump: { s: SEA, solid: [1, 3], spots: [null, [1.6, -2.02], null, [27, 0.6]] },
  mixed: { s: SEA, solid: [2, 3], spots: [null, [8, -3.2], [14.5, 0.6], [31, -3]] },
  'mixed-night': { s: SEA, solid: [2, 3], tod: 'night', weather: 'rain', spots: [null, [8, -3.2], [14.5, 0.6], [31, -3]] },
  // 내가 막 복귀했다: 나는 모두를 지나가므로 내 화면에서는 모두 반투명
  mine: { s: SEA, spots: [null, [8, -3.2], [14.5, 0.6], [31, -3]] },
  // 친구 둘과 AI 셋이 모두 단단한 차 — 이름표가 친구를 가른다
  'solid-ai': { s: SEA, ai: 3, solid: [1, 3], spots: [null, [13, -4.6], null, [31, 0.8]], bots: [[7.5, 3.4], [22, -1.6], [40, -4]] },
  'solid-night': { s: SEA, solid: [1, 3], tod: 'night', weather: 'rain', spots: [null, [9, -3.4], null, [27, 0.8]] },
  // 같은 파랑 둘 사이에 검정 하나: 낮 · 밤 비
  'same-day': { s: SEA, who: 'TWINS', spots: THREE },
  'same-night': { s: SEA, who: 'TWINS', spots: THREE, tod: 'night', weather: 'rain' },
  // 다른 길에서도: 눈길 · 네오 시티의 밤
  snow: { s: SEA, weather: 'snow', spots: [null, [13, -4.6], null, [31, 0.8]] },
  city: { s: 640, track: 'city', tod: 'night', spots: [null, [13, -3.6], null, [31, 0.8]] },
  'all-day': { check: true, s: SEA, who: 'EVERYONE', spots: ALL },
  'all-night': { check: true, s: SEA, who: 'EVERYONE', spots: ALL, tod: 'night', weather: 'rain' },
  'all-snow': { check: true, s: SEA, who: 'EVERYONE', spots: ALL, weather: 'snow' },
  'all-sunset': { check: true, s: SEA, who: 'EVERYONE', spots: ALL, tod: 'sunset' },
  'dark-day': { check: true, s: SEA, who: 'DARKS', spots: THREE },
  'dark-night': { check: true, s: SEA, who: 'DARKS', spots: THREE, tod: 'night', weather: 'rain' },
  'mono-day': { check: true, s: SEA, who: 'MONO', spots: THREE },
  'mono-night': { check: true, s: SEA, who: 'MONO', spots: THREE, tod: 'night', weather: 'rain' },
  'mono-snow': { check: true, s: SEA, who: 'MONO', spots: THREE, weather: 'snow' },
};

const tagFile = join(OUT, 'race-tags.json');
let tags = {};
try {
  tags = JSON.parse(readFileSync(tagFile, 'utf8'));
} catch {
  // 처음 찍는 폴더
}

const browser = await chromium.launch({ args: process.platform === 'darwin' ? ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] : [] });
for (const [name, p] of Object.entries(PLATES)) {
  if (only.length ? !only.includes(name) : p.check) continue;
  // 개발 서버는 다른 파일이 바뀌면 페이지를 다시 연다 → 그 판만 다시 찍는다.
  for (let tries = 1; ; tries++) {
    const context = await browser.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 2 });
    const page = await context.newPage();
    page.on('pageerror', (e) => console.warn('페이지 오류:', e.message));
    try {
      await page.goto(`${url}/?track=${p.track ?? 'coast'}&tod=${p.tod ?? 'day'}&weather=${p.weather ?? 'clear'}&ai=0&laps=3&cine=0&hud=0&quality=high&drs=0&perfcheck=0&autopilot=1&car=lamborghini-aventador-svj&seed=7`);
      await page.waitForFunction(() => document.documentElement.dataset.ready === '1' && !!window.__apexGame, undefined, { timeout: 60_000 });
      const shot = await page.evaluate(async (o) => {
        const { RaceStage } = await import('/lab/raceStage.ts');
        const R = await import('/lab/roomRacers.ts');
        const g = window.__apexGame;
        const who = o.who === 'DUO' ? [R.KYUN, R.TURTLE] : o.who ? R[o.who] : [R.KYUN, R.TURTLE, R.MINSU, R.DAWN];
        const stage = new RaceStage(who, 0, o.ai ?? 0, '482913', o.solid ?? []);
        await stage.load();
        // 상대 차 실사 모델이 올 때까지(카운트다운은 그동안 흐른다)
        await new Promise((r) => setTimeout(r, o.ai || o.solid ? 9000 : 3500));
        await stage.follow(o.s, 46, o.spots, o.bots ?? []);
        if (o.finish) stage.aim({ finish: o.finish });
        for (let i = 0; i < 3; i++) await new Promise(requestAnimationFrame);
        const png = await stage.capture();
        const pct = (n) => Math.round(n * 1000) / 10;
        return { png, kmh: Math.round(g.vehicle.speed * 3.6), tags: stage.tags.map((t) => ({ nick: who[t.i].nick, x: pct(t.x), y: pct(t.y), d: Math.round(t.d) })), me: [stage.mine.l, stage.mine.t, stage.mine.r, stage.mine.b].map(pct) };
      }, p);
      await sharp(Buffer.from(shot.png.split(',')[1], 'base64')).resize(1920, 1080).jpeg({ quality: 78, progressive: true, mozjpeg: true }).toFile(join(OUT, `race-${name}.jpg`));
      tags[name] = { kmh: shot.kmh, me: shot.me, tags: shot.tags };
      console.log('저장', name, JSON.stringify(tags[name]));
      break;
    } catch (e) {
      if (tries === 4) throw e;
      console.warn('다시', name, String(e.message).split('\n')[0]);
    } finally {
      await context.close();
    }
  }
}
await browser.close();
writeFileSync(tagFile, `{\n${Object.entries(tags).map(([k, v]) => ` ${JSON.stringify(k)}: ${JSON.stringify(v)}`).join(',\n')}\n}\n`);
