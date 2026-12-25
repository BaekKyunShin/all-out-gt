// 차끼리 부딪히는 모양: public/assets/cars/<id>.glb.z를 게임과 같은 로더로 불러, 범퍼 높이(0.2~0.7m)에서 위에서 본 볼록한 윤곽을 잰다(src/render/car/bodyOutline.ts).
// 결과: src/data/carOutlineMeta.json(차마다 왼쪽 반 — 앞 가운데 → 뒤 가운데, [앞으로, 왼쪽으로] m) → src/sim/vehicle/params.ts가 읽는다.
// 실행: node scripts/assets/car-outlines.mjs   (차 모델이나 크기를 바꾸면 다시 잰다 — src/render/car/bodyOutline.browser.test.ts가 낡은 값을 알려 준다)
//       값이 바뀌면 친구 방의 판이 달라진다 → ROOM_RULES(src/online/room/version.ts)를 올리고 방 기준값을 다시 만든다. 기록 도전은 다른 차가 없어 그대로다.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from '@playwright/test';
import { createServer } from 'vite';
import { CACHE, ROOT } from './lib.mjs';

const vite = await createServer({
  root: ROOT, cacheDir: join(CACHE, 'vite-car-outlines'), logLevel: 'warn', clearScreen: false,
  server: { host: '127.0.0.1', port: 0, strictPort: false, hmr: false, watch: null, open: false },
  plugins: [{
    name: 'car-outlines-page',
    configureServer: (server) => void server.middlewares.use((req, res, next) => {
      if (req.url !== '/__car-outlines') return next();
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end('<!doctype html><title>car outlines</title>');
    }),
  }],
});
await vite.listen();
const browser = await chromium.launch({ args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
try {
  const page = await browser.newPage();
  page.on('pageerror', (e) => console.error(e));
  await page.goto(`http://127.0.0.1:${vite.httpServer.address().port}/__car-outlines`);
  const cars = await page.evaluate(async () => {
    const [{ CARS }, { modelFitFor }, { loadModelCar }, { bodyOutline }] = await Promise.all(
      ['data/cars', 'render/car/carModels', 'render/car/modelCar', 'render/car/bodyOutline'].map((m) => import(`/src/${m}.ts`)));
    const out = [];
    for (const car of CARS) out.push([car.id, bodyOutline((await loadModelCar(car, modelFitFor(car, false))).root)]);
    return out;
  });
  const file = join(ROOT, 'src/data/carOutlineMeta.json');
  writeFileSync(file, `{\n${cars.map(([id, half]) => `  ${JSON.stringify(id)}: ${JSON.stringify(half)}`).join(',\n')}\n}\n`);
  for (const [id, half] of cars) console.log(id.padEnd(30), `꼭짓점 ${half.length}`, `앞 ${half[0][0]}`, `뒤 ${half.at(-1)[0]}`, `옆 ${Math.max(...half.map((p) => p[1]))}`);
} finally {
  await browser.close();
  await vite.close();
}
