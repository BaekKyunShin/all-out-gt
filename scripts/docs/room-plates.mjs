// 친구 방 시안의 배경판(lab/plates/room-*.jpg): 개발 서버의 실제 게임에서 차를 출발 자리에 세우고 메뉴와 같은 얕은 심도로 찍는다.
// 실행: 개발 서버를 띄운 뒤(npx vite --config vite.agent.config.ts --port 5187 --strictPort)
//   node scripts/docs/room-plates.mjs [--url http://localhost:5187] [--only trio,full,menu,garage-rs] [--out <폴더>]
// 개발 서버여야 한다 — window.__apexGame(개발 전용)으로 Game.startRace에 차 묶음을 넘기고, 멈춘 뒤 카메라 · 초점 · 램프를 직접 놓는다.
// 맥에서는 헤드리스 크로미움을 GPU(Metal)로 돌린다(playwright.config.ts와 같은 플래그).
//
// 3차(2026-12-22)에서 바뀐 것
// - 판이 4:3(1920×1440)이다. 16:9 화면은 위아래를 잘라 쓰고(object-fit: cover) 1024×768은 통째로 쓴다 — 가로 구도(차는 화면 폭 44%부터)가 두 화면에서 같다.
// - 구도: 차 높이의 낮은 시점에서 정면 쪽 3/4. 사람은 한 줄에 네 대(3.2m 간격 — 설계 3-3), 다섯째부터 8m 뒤. AI는 그 뒤 엇갈린 줄.
// - 램프: 켜짐(준비 · 방장 · AI) · 꺼짐이 한눈에 갈리게 차마다 따로 켠다. 램프 무늬가 어두운 차(911 GT3 RS)는 게임의 램프 발광만으로는
//   켠 티가 나지 않아, 전조등 자리에 작은 빛 번짐을 더한다(게임에 붙일 때도 필요하다 — 계획 2.10).
// - 찍을 때 차마다 화면 자리(판의 %: 가운데 가로 · 지붕 위 · 앞 범퍼 아래)를 lab/plates/room-tags.json으로 내놓는다 — lab/room.ts가 이름표를 놓는 자리.
import { chromium } from '@playwright/test';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const LAB = join(dirname(fileURLToPath(import.meta.url)), '../../lab/plates');
const argv = process.argv.slice(2);
const arg = (name, fallback) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : fallback;
};
const url = arg('url', 'http://localhost:5187');
const only = arg('only', '').split(',').filter(Boolean);
const OUT = arg('out', LAB);

/** 차: [차 id, 도색]. 도색은 차고 썸네일의 기본 색에 맞춘 값(AI용 가벼운 모델은 기본 색을 스스로 갖지 않는다). 내 차(첫째)는 원본 모델이라 도색이 필요 없다. */
const CAR = {
  svj: ['lamborghini-aventador-svj'],
  rs: ['porsche-911-gt3-rs', 0xffffff],
  gtr: ['nissan-gtr-nismo', 0x8f9ca8],
  m720: ['mclaren-720s', 0xc85a1c],
  r8: ['audi-r8-v10', 0x1f4f9c],
  m4: ['bmw-m4-csl', 0x8b8e92],
  taycan: ['porsche-taycan-turbo-gt', 0x4a2a80],
  rx7: ['mazda-rx7', 0x9a9b9d],
  amg: ['mercedes-amg-gt-black-series', 0xe6e7e8],
};
/** 앞줄이 서는 자리(출발선 앞으로 m). 출발 갠트리가 화면 위를 가리지 않게 22m 넘게 뒤다. */
const ROW = -26;
/** 한 줄: 가로 3.2m 간격, 화면 왼쪽(차의 오른쪽)부터. */
const row = (keys, back = 0) => keys.map((k, i) => ({ car: k, at: [ROW - back, (i - (keys.length - 1) / 2) * 3.2] }));
const TRIO = row(['svj', 'rs', 'gtr']);
const EIGHT = [...row(['svj', 'rs', 'gtr', 'm720']), ...row(['r8', 'm4', 'taycan', 'rx7'], 8)];

/** 카메라: cam · look = 첫 차 기준 [앞, 왼쪽, 위] m, fov = 세로 화각(4:3 판), focus = [여기까지 또렷(m), 흐려지는 구간(m), 세기]. */
const SHOT = {
  trio: { cam: [15.36, -7.56, 1.1], look: [6.19, -3.58, 1.416], fov: 38, focus: [23, 45, 0.45] },
  solo: { cam: [9.37, -6.8, 1.25], look: [0.49, -2.2, 1.085], fov: 36, focus: [14, 34, 0.5] },
  full: { cam: [19.83, -6.82, 3], look: [10.22, -4.08, 2.545], fov: 44, focus: [31, 50, 0.5] },
  ai: { cam: [16.59, -5.79, 2.4], look: [6.73, -4.09, 2.352], fov: 38, focus: [30, 60, 0.5] },
};

/** 판 하나 = 차 묶음 + 카메라 + 켠 차(on: 차 순서대로 1 · 0). road = 전조등이 노면에 만드는 빛의 세기. */
const PLATES = {
  // 방장 · 달리는거북이 준비, 민수_02는 차 고르는 중
  trio: { file: 'room-trio', tod: 'sunset', cars: TRIO, on: [1, 1, 0], ...SHOT.trio },
  'trio-all': { file: 'room-trio-all', tod: 'sunset', cars: TRIO, on: [1, 1, 1], ...SHOT.trio },
  // 손님(가운데 차)이 아직 준비 전
  'trio-guest': { file: 'room-trio-guest', tod: 'sunset', cars: TRIO, on: [1, 0, 1], ...SHOT.trio },
  'trio-night': { file: 'room-trio-night', tod: 'night', cars: TRIO, on: [1, 1, 0], ...SHOT.trio, road: 22 },
  'trio-rain': { file: 'room-trio-rain', tod: 'day', weather: 'rain', cars: TRIO, on: [1, 1, 0], ...SHOT.trio, road: 8 },
  // 혼자: 한 대 크게, 옆 줄의 빈 출발 칸이 보인다.
  solo: { file: 'room-solo', tod: 'sunset', cars: [{ car: 'svj', at: [ROW, -3] }], on: [1], ...SHOT.solo },
  // 처음 방장(첫 차)이 끊겼다: 그 차만 꺼져 있다.
  'trio-lost': { file: 'room-trio-lost', tod: 'sunset', cars: TRIO, on: [0, 1, 1], ...SHOT.trio },
  // 방장이 「A 등급 이하」로 정한 방: A · A · B.
  'trio-class': { file: 'room-trio-class', tod: 'sunset', cars: row(['r8', 'rs', 'm4']), on: [1, 1, 1], ...SHOT.trio },
  // 그 방에 S 등급 차(가운데)로 들어온 손님: 차를 바꿔야 준비할 수 있다.
  'trio-class-guest': { file: 'room-trio-class-guest', tod: 'sunset', cars: row(['r8', 'm720', 'm4']), on: [1, 0, 1], ...SHOT.trio },
  // 방장이 막 설정을 바꿨다: 모두의 준비가 풀려 방장 차만 켜져 있다.
  'trio-class-host': { file: 'room-trio-class-host', tod: 'sunset', cars: TRIO, on: [1, 0, 0], ...SHOT.trio },
  // 둘뿐이고 상대가 준비 전: 옆자리가 비어 있다.
  duo: { file: 'room-duo', tod: 'sunset', cars: row(['svj', 'rs']), on: [1, 0], ...SHOT.trio },
  // 레이스 중에 들어온 사람: 나머지는 달리는 중이라 내 차만 서 있다(아직 준비 전).
  wait: { file: 'room-wait', tod: 'sunset', cars: [{ car: 'gtr', at: [ROW, -3] }], on: [0], ...SHOT.solo },
  full: { file: 'room-full', tod: 'sunset', cars: EIGHT, on: [1, 1, 1, 1, 1, 0, 1, 0], ...SHOT.full },
  // 사람 둘 + AI 다섯: AI의 드라이버 · 차 · 팀 색은 게임이 쓰는 rivalLineup 그대로(seed).
  ai: { file: 'room-ai', tod: 'sunset', cars: row(['svj', 'rs']), ai: 5, seed: 17, on: [1, 1], ...SHOT.ai },
};

const gpuArgs = process.platform === 'darwin' ? ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] : [];
const browser = await chromium.launch({ args: gpuArgs });

/** 들어가기 시안의 메인 메뉴 · 계정 카드 뒤(room-menu.jpg): 실제 게임의 메인 메뉴에서 UI만 걷은 16:9 장면. */
if (!only.length || only.includes('menu')) {
  const page = await (await browser.newContext({ viewport: { width: 1920, height: 1080 } })).newPage();
  await page.goto(`${url}/?perfcheck=0`);
  await page.waitForFunction(() => document.documentElement.dataset.ready === '1', undefined, { timeout: 90_000 });
  await page.waitForTimeout(9000);
  await page.keyboard.press('Enter');
  await page.waitForTimeout(3500);
  await page.addStyleTag({ content: '#ui-root { visibility: hidden !important; }' });
  await sharp(await page.screenshot({ type: 'png' })).jpeg({ quality: 80, progressive: true, mozjpeg: true }).toFile(join(OUT, 'room-menu.jpg'));
  console.log('저장 room-menu');
  await page.context().close();
}

/** 차고 시안의 뒤(room-garage-<차>.jpg): 처음 온 사람의 저장(타는 차 = SVJ)으로 연 실제 게임의 차고에서 그 차를 둘러보고 UI만 걷은 16:9 장면. */
const GARAGE = { 'garage-rs': 'rs', 'garage-svj': 'svj' };
for (const [name, car] of Object.entries(GARAGE)) {
  if (only.length && !only.includes(name)) continue;
  // 차고의 카메라는 천천히 돈다 → 판마다 새로 열어 같은 때에 찍는다.
  const page = await (await browser.newContext({ viewport: { width: 1920, height: 1080 } })).newPage();
  await page.goto(`${url}/?perfcheck=0`);
  await page.waitForFunction(() => document.documentElement.dataset.ready === '1', undefined, { timeout: 90_000 });
  await page.waitForTimeout(9000);
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: '싱글 레이스' }).click();
  await page.getByRole('button', { name: '차 바꾸기' }).click();
  await page.addStyleTag({ content: '#ui-root { opacity: 0 !important; }' });
  await page.locator(`.mn-strip__car[data-car="${CAR[car][0]}"]`).evaluate((b) => b.click());
  await page.waitForTimeout(6000);
  await sharp(await page.screenshot({ type: 'png' })).jpeg({ quality: 80, progressive: true, mozjpeg: true }).toFile(join(OUT, `room-${name}.jpg`));
  console.log('저장', `room-${name}`);
  await page.context().close();
}

const tagFile = join(OUT, 'room-tags.json');
let tags = {};
try {
  tags = JSON.parse(readFileSync(tagFile, 'utf8'));
} catch {
  // 처음 찍는 폴더
}

async function shoot(name, p, context) {
  const page = await context.newPage();
  let inflight = 0;
  let lastNet = Date.now();
  page.on('request', () => { inflight++; lastNet = Date.now(); });
  const settle = () => { inflight = Math.max(0, inflight - 1); lastNet = Date.now(); };
  page.on('requestfinished', settle);
  page.on('requestfailed', settle);
  page.on('pageerror', (e) => console.warn('페이지 오류:', e.message));
  const people = p.cars.map((c) => ({ id: CAR[c.car][0], paint: CAR[c.car][1], at: c.at }));
  await page.goto(`${url}/?track=coast&tod=${p.tod}&weather=${p.weather ?? 'clear'}&ai=0&laps=1&cine=0&hud=0&quality=high&drs=0&perfcheck=0&car=${people[0].id}&seed=7`);
  await page.waitForFunction(() => document.documentElement.dataset.ready === '1' && !!window.__apexGame, undefined, { timeout: 60_000 });
  await page.waitForTimeout(800);

  // 차 묶음: 사람(첫째는 플레이어 차) 뒤에 AI. AI는 마지막 사람 줄의 8m 뒤부터 좌우로 엇갈린 줄(칸당 8m).
  const lineup = await page.evaluate(async ({ people, ai, seed }) => {
    const g = window.__apexGame;
    const { CARS } = await import('/src/data/cars.ts');
    const { rivalLineup } = await import('/src/app/lineup.ts');
    const spec = (id) => CARS.find((c) => c.id === id);
    const me = spec(people[0].id);
    const base = rivalLineup(me, 7, 7);
    const humans = people.slice(1).map((c, i) => ({ ...base[i], spec: spec(c.id), paint: c.paint }));
    const bots = ai ? rivalLineup(me, ai, seed) : [];
    const entries = [...humans, ...bots];
    g.startRace(entries.length, entries);
    const last = Math.min(...people.map((c) => c.at[0]));
    window.__spots = [...people.map((c) => c.at), ...bots.map((_, k) => [last - 8 - k * 8, k % 2 === 0 ? -3 : 3])];
    window.__place = () => [g.vehicle, ...g.rivals.list.map((r) => r.vehicle)].forEach((v, i) => v.placeAt(g.track, g.def.startS + window.__spots[i][0], window.__spots[i][1]));
    window.__place();
    return bots.map((b) => ({ driver: b.driver.name, car: b.spec.id, color: b.color }));
  }, { people, ai: p.ai ?? 0, seed: p.seed ?? 7 });
  if (lineup.length) console.log('AI', JSON.stringify(lineup));

  await page.waitForTimeout(600);
  await page.evaluate(() => window.__apexGame.setPaused(true));
  const t0 = Date.now();
  while (Date.now() - t0 < 60_000) {
    await page.waitForTimeout(300);
    if (inflight === 0 && Date.now() - lastNet > 2500) break;
  }
  // 실사 모델이 늦게 들어왔으면 자리를 다시 잡게 잠깐 풀었다 멈춘다(그동안 카운트다운이 흘러도 출발 전이다).
  await page.evaluate(async () => {
    window.__apexGame.setPaused(false);
    await new Promise((r) => setTimeout(r, 900));
    window.__place();
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    window.__apexGame.setPaused(true);
  });

  tags[name] = await page.evaluate(async (o) => {
    const g = window.__apexGame;
    const T = await import('/@id/three');
    const q = g.vehicle;
    const fx = Math.sin(q.yaw);
    const fz = Math.cos(q.yaw);
    const w = (v) => [q.x + fx * v[0] + fz * v[1], (q.y ?? 0) + v[2], q.z + fz * v[0] - fx * v[1]];
    g.camera.position.set(...w(o.cam));
    g.camera.fov = o.fov;
    g.camera.lookAt(...w(o.look));
    g.camera.updateProjectionMatrix();
    g.camera.updateMatrixWorld(true);
    // 초점: 차 끝까지 또렷하게, 그 뒤로 서서히 흐려진다.
    g.pipeline.setFocus(...o.focus);
    // 차를 겹쳐 세우던 순간의 불꽃 · 연기를 걷는다.
    g.fx.settle(10);

    const models = [g.carView.model, ...g.rivals.list.map((r) => r.view.model)];
    const isOn = (i) => (o.on[i] ?? 1) === 1; // AI는 늘 준비되어 있다
    // 전조등이 노면에 만드는 빛: 게임은 내 차에만 있다 → 켠 차마다 하나씩(가장자리를 부드럽게).
    const rigs = models.map((m, i) => {
      const rig = i === 0 ? g.headRig : g.headRig.clone(true);
      if (i > 0) {
        g.scene.add(rig);
        const lights = rig.children.filter((c) => c.isSpotLight);
        const targets = rig.children.filter((c) => !c.isSpotLight);
        lights.forEach((l, k) => { l.target = targets[k]; });
      }
      rig.position.copy(m.root.position);
      rig.quaternion.copy(m.root.quaternion);
      return rig;
    });
    rigs.forEach((rig, i) => rig.traverse((c) => {
      if (!c.isSpotLight) return;
      c.penumbra = 1;
      c.angle = 0.5;
      c.intensity = isOn(i) ? (o.road ?? 3) : 0;
    }));

    const cv = document.createElement('canvas');
    cv.width = cv.height = 128;
    const ctx = cv.getContext('2d');
    const grad = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
    for (const [t, a] of [[0, 1], [0.12, 0.75], [0.3, 0.28], [0.6, 0.06], [1, 0]]) grad.addColorStop(t, `rgba(255,255,255,${a})`);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 128, 128);
    const map = new T.CanvasTexture(cv);
    const v = new T.Vector3();
    /** 전조등 두 개의 자리(차 기준): 램프 재질의 앞쪽 정점들의 가운데. */
    const lampsOf = (root) => {
      root.updateMatrixWorld(true);
      const inv = new T.Matrix4().copy(root.matrixWorld).invert();
      const side = [[], []];
      root.traverse((c) => {
        if (!c.isMesh || !/light/i.test([].concat(c.material)[0].name)) return;
        const at = c.geometry.attributes.position;
        for (let i = 0; i < at.count; i += 3) {
          v.fromBufferAttribute(at, i).applyMatrix4(c.matrixWorld).applyMatrix4(inv);
          if (v.z > 0.5 && v.y > 0.45 && v.y < 1 && Math.abs(v.x) > 0.45) side[v.x > 0 ? 0 : 1].push(v.toArray());
        }
      });
      const mid = (list, k) => list.map((a) => a[k]).sort((a, b) => a - b)[Math.floor(list.length / 2)];
      return side.filter((l) => l.length).map((l) => {
        const z = l.map((a) => a[2]).sort((a, b) => a - b)[Math.floor(l.length * 0.6)];
        const near = l.filter((a) => Math.abs(a[2] - z) < 0.3);
        return [mid(near, 0), mid(near, 1), mid(near, 2)];
      });
    };
    models.forEach((m, i) => {
      // 가까운 버전(원본 텍스처)으로, 바퀴는 똑바로.
      m.setNear?.(true);
      m.updateWheels([0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]);
      m.setLights({ headlights: isOn(i) ? 1 : 0, brake: 0, reverse: 0, drl: isOn(i) ? 1 : 0 });
      if (!isOn(i)) return;
      for (const [x, y, z] of lampsOf(m.root)) {
        const p = m.root.localToWorld(new T.Vector3(x, y, z + 0.05));
        p.addScaledVector(g.camera.position.clone().sub(p).normalize(), 0.3);
        for (const [size, k] of [[0.3, 4], [1.2, 0.26]]) {
          const mat = new T.SpriteMaterial({ map, blending: T.AdditiveBlending, depthWrite: false, transparent: true, toneMapped: false });
          mat.color.setRGB(k, k * 0.96, k * 0.88);
          const s = new T.Sprite(mat);
          s.scale.setScalar(size);
          s.position.copy(p);
          s.userData.treatAsOpaque = true;
          g.scene.add(s);
        }
      }
    });

    // 차마다 화면 자리(판의 %): [가운데 가로, 위 끝, 아래 끝].
    const { CARS } = await import('/src/data/cars.ts');
    const dims = [CARS.find((c) => c.id === o.me).dims, ...g.rivals.list.map((r) => r.spec.dims)];
    return models.map((m, i) => {
      const d = dims[i];
      const xs = [];
      const ys = [];
      for (const a of [-1, 1]) for (const l of [-1, 1]) for (const u of [0, d.height]) {
        const p = m.root.localToWorld(new T.Vector3((l * d.width) / 2, u, (a * d.length) / 2)).project(g.camera);
        xs.push((p.x + 1) / 2);
        ys.push((1 - p.y) / 2);
      }
      const pct = (n) => Math.round(n * 1000) / 10;
      return [pct((Math.min(...xs) + Math.max(...xs)) / 2), pct(Math.min(...ys)), pct(Math.max(...ys)), pct(Math.min(...xs)), pct(Math.max(...xs))];
    });
  }, { cam: p.cam, look: p.look, fov: p.fov, focus: p.focus, on: p.on, road: p.road, me: people[0].id });
  await page.waitForTimeout(1800);
  const png = await page.locator('canvas').first().screenshot({ type: 'png' });
  await sharp(png).resize(1920, 1440).jpeg({ quality: 80, progressive: true, mozjpeg: true }).toFile(join(OUT, `${p.file}.jpg`));
  console.log('저장', p.file, JSON.stringify(tags[name]));
}

for (const [name, p] of Object.entries(PLATES)) {
  if (only.length && !only.includes(name)) continue;
  // 개발 서버는 다른 파일이 바뀌면 페이지를 다시 연다 → 그 판만 다시 찍는다.
  for (let tries = 1; ; tries++) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 1080 }, deviceScaleFactor: 2 });
    try {
      await shoot(name, p, context);
      break;
    } catch (e) {
      if (tries === 4) throw e;
      console.warn('다시', p.file, String(e.message).split('\n')[0]);
    } finally {
      await context.close();
    }
  }
}
await browser.close();
writeFileSync(tagFile, `${JSON.stringify(tags).replace(/\]\],/g, ']],\n ').replace(/^\{/, '{\n ').replace(/\}$/, '\n}')}\n`);
