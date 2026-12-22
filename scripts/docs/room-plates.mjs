// 친구 방 대기실 시안의 배경판(lab/plates/room-*.jpg): 개발 서버의 실제 게임에서 차를 세우고 메뉴와 같은 얕은 심도로 찍는다.
// 실행: 개발 서버를 띄운 뒤(npx vite --config vite.agent.config.ts --port 5187 --strictPort)
//   node scripts/docs/room-plates.mjs [--url http://localhost:5187] [--only trio,day,solo,full]
// 개발 서버여야 한다 — window.__apexGame(개발 전용)으로 Game.startRace에 차 묶음을 넘기고, 멈춘 뒤 카메라·초점을 직접 놓는다.
// 맥에서는 헤드리스 크로미움을 GPU(Metal)로 돌린다(playwright.config.ts와 같은 플래그). 1280×720을 2배 밀도로 찍어 1600×900으로 줄인다.
// 구도(2차): 차를 트랙 폭으로 나란히(설계의 출발 줄) 세우고 관중석 쪽 앞에서 본다 — 화면 왼쪽은 직선 저 멀리(초점 밖이라 흐림),
// 차 뒤는 피트 건물, 앞은 초점 맞은 노면. 출발선에서 22m 넘게 뒤에 세운다(출발 갠트리가 화면 위를 가리지 않게).
// 찍을 때 차 지붕 위 이름표 자리(화면 %)도 같이 내놓는다 — lab/room.ts의 TAGS에 옮겨 적는다.
import { chromium } from '@playwright/test';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const OUT = join(dirname(fileURLToPath(import.meta.url)), '../../lab/plates');
const argv = process.argv.slice(2);
const arg = (name, fallback) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : fallback;
};
const url = arg('url', 'http://localhost:5187');
const only = arg('only', '').split(',').filter(Boolean);

/**
 * 좌표: cars = [출발선에서 앞으로 m, 왼쪽으로 m] 또는 { slot }(그리드 n번 칸), cam·look = 내 차 기준 [앞, 왼쪽, 위].
 * focus = [여기까지 또렷(m), 그 뒤 흐려지는 구간(m)].
 */
const TRIO = [[-22, -1.2], [-22, 2.4], [-22, 6.0]];
const LOW = { cam: [19.4, -6.7, 1.8], look: [-1.69, -0.45, 2.41], fov: 31 };
const PLATES = {
  trio: { file: 'room-sunset.jpg', tod: 'sunset', rivals: 2, cars: TRIO, ...LOW, focus: [27, 14] },
  day: { file: 'room-day.jpg', tod: 'day', rivals: 2, cars: TRIO, ...LOW, focus: [27, 14] },
  // 혼자: 그리드 칸에 선 한 대를 크게, 옆 줄의 빈 칸이 보이게 조금 위에서.
  solo: { file: 'room-sunset-solo.jpg', tod: 'sunset', rivals: 0, cars: [{ slot: 2 }], cam: [8.5, -3.2, 2.4], look: [-1.31, -1.27, 0.27], fov: 32, focus: [21, 14] },
  // 여덟 대: 네 대씩 나란히 두 줄(8m 간격), 높은 시점.
  full: {
    file: 'room-sunset-full.jpg', tod: 'sunset', rivals: 7,
    cars: [[-28, -2.2], [-28, 1.0], [-28, 4.2], [-28, 7.4], [-36, -2.2], [-36, 1.0], [-36, 4.2], [-36, 7.4]],
    cam: [26, -4.3, 6], look: [-1.72, -0.33, 2.81], fov: 30.7, focus: [40, 14],
  },
};

const gpuArgs = process.platform === 'darwin' ? ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] : [];
const browser = await chromium.launch({ args: gpuArgs });

for (const [name, p] of Object.entries(PLATES)) {
  if (only.length && !only.includes(name)) continue;
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 2 });
  const page = await context.newPage();
  let inflight = 0;
  let lastNet = Date.now();
  page.on('request', () => { inflight++; lastNet = Date.now(); });
  const settle = () => { inflight = Math.max(0, inflight - 1); lastNet = Date.now(); };
  page.on('requestfinished', settle);
  page.on('requestfailed', settle);
  page.on('pageerror', (e) => console.warn('페이지 오류:', e.message));
  await page.goto(`${url}/?track=coast&tod=${p.tod}&weather=clear&ai=${p.rivals}&laps=1&cine=0&hud=0&quality=high&drs=0&perfcheck=0&car=lamborghini-aventador-svj&seed=7`);
  await page.waitForFunction(() => document.documentElement.dataset.ready === '1' && !!window.__apexGame, undefined, { timeout: 60_000 });
  await page.waitForTimeout(800);
  // 차 묶음: 앞의 둘은 911 GT3 RS(모델 기본 색) · GT-R(은색), 나머지는 시드가 뽑은 대로.
  await page.evaluate(async ({ rivals, cars }) => {
    const g = window.__apexGame;
    const { CARS } = await import('/src/data/cars.ts');
    const { rivalLineup } = await import('/src/app/lineup.ts');
    const me = CARS.find((c) => c.id === 'lamborghini-aventador-svj');
    const force = [['porsche-911-gt3-rs', undefined], ['nissan-gtr-nismo', 0xa8adb5]];
    const lineup = rivalLineup(me, rivals, 7).map((e, i) => (force[i] ? { ...e, spec: CARS.find((c) => c.id === force[i][0]), paint: force[i][1], color: '#c0c4ca' } : e));
    g.startRace(rivals, lineup);
    const { gridSlots } = await import('/src/sim/race/session.ts');
    const slots = gridSlots(8, g.def.startS, g.track.length);
    const place = (v, c) => (Array.isArray(c) ? v.placeAt(g.track, g.def.startS + c[0], c[1]) : v.placeAt(g.track, slots[c.slot].s, slots[c.slot].lateral));
    place(g.vehicle, cars[0]);
    g.rivals.list.forEach((r, i) => place(r.vehicle, cars[i + 1]));
  }, p);
  const idle = async () => {
    const t0 = Date.now();
    while (Date.now() - t0 < 60_000) {
      await page.waitForTimeout(300);
      if (inflight === 0 && Date.now() - lastNet > 2500) break;
    }
  };
  await page.waitForTimeout(600);
  await page.evaluate(() => window.__apexGame.setPaused(true));
  await idle();
  // 실사 모델이 늦게 들어왔으면 자리를 다시 잡게 잠깐 풀었다 멈춘다(멈춘 동안 카운트다운은 흐르지 않는다).
  await page.evaluate(() => window.__apexGame.setPaused(false));
  await page.waitForTimeout(250);
  await page.evaluate((o) => {
    const g = window.__apexGame;
    g.setPaused(true);
    const q = g.vehicle;
    const fx = Math.sin(q.yaw);
    const fz = Math.cos(q.yaw);
    const w = (v) => [q.x + fx * v[0] + fz * v[1], (q.y ?? 0) + v[2], q.z + fz * v[0] - fx * v[1]];
    g.camera.position.set(...w(o.cam));
    g.camera.fov = o.fov;
    g.camera.lookAt(...w(o.look));
    g.camera.updateProjectionMatrix();
    g.camera.updateMatrixWorld(true);
    // 전조등이 노면에 만드는 빛은 줄인다(낮은 시점에서 하얗게 뜬다). 초점: 차 끝까지 또렷하게, 그 뒤 range m에 걸쳐 흐려진다.
    for (const l of g.headLights) l.intensity = 20;
    g.pipeline.setFocus(o.focus[0], o.focus[1], 1);
  }, p);
  await page.waitForTimeout(1600);
  const tags = await page.evaluate(() => {
    const g = window.__apexGame;
    const at = (v, height) => {
      const p = g.camera.position.clone().set(v.x, (v.y ?? 0) + height + 0.42, v.z).project(g.camera);
      return [Math.round(((p.x + 1) / 2) * 1000) / 10, Math.round(((1 - p.y) / 2) * 1000) / 10];
    };
    return [at(g.vehicle, 1.14), ...g.rivals.list.map((r) => at(r.vehicle, r.spec.dims.height))];
  });
  console.log('이름표 자리', name, JSON.stringify(tags));
  const png = await page.locator('canvas').first().screenshot({ type: 'png' });
  await sharp(png).resize(1600, 900).jpeg({ quality: 82, progressive: true, mozjpeg: true }).toFile(join(OUT, p.file));
  console.log('저장', p.file);
  await context.close();
}
await browser.close();
