// 윈도우의 크롬 · 엣지에서 화면이 깨지지 않는지 본다. 빠르기는 재지 못한다 — 깃헙 러너에는 그래픽 카드가 없어 WARP라는 소프트웨어 D3D11로 그린다.
//   scenes  진짜 D3D11 · FXC에서 셰이더가 다 만들어지고 레이스 장면이 맥과 같은가(장면마다 캔버스 한 장)
//   screens 랜딩과 메뉴의 글꼴 · 줄 바꿈 · 스크롤 막대가 어긋나지 않는가(화면마다 한 장 — 맥에는 없는 자리 차지하는 스크롤 막대까지)
// 실행(저장소 최상위, npx vite build 뒤 — 서버는 이 스크립트가 dist를 직접 연다):
//   node scripts/windows/win-check.mjs --part scenes --out win-out [--channel msedge|chrome] [--angle d3d11-warp|d3d11|metal] [--scenes coast:sunset:clear,…] [--quality high,low] [--size 640x360] [--frames 12] [--extra <크롬 옵션,…>]
//   node scripts/windows/win-check.mjs --part screens --out win-out [--channel …] [--angle …]
// 결과: <out>/report-<part>.json + PNG. 맥에서 같은 명령(--angle metal)으로 찍은 폴더와 `node scripts/perf/shots.mjs compare <맥> <윈도우>`로 견준다.
import { createReadStream } from 'node:fs';
import { mkdir, stat, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, join, normalize, sep } from 'node:path';
import { chromium } from '@playwright/test';
import sharp from 'sharp';

const argv = process.argv.slice(2);
const arg = (name, fallback) => (argv.includes(`--${name}`) ? argv[argv.indexOf(`--${name}`) + 1] : fallback);
const PART = arg('part', 'scenes');
const OUT = arg('out', 'win-out');
const DIST = arg('dist', 'dist');
const CHANNEL = arg('channel', '');
const ANGLE = arg('angle', process.platform === 'win32' ? 'd3d11-warp' : 'metal');
const [W, H] = arg('size', '640x360').split('x').map(Number);
const QUALITIES = arg('quality', 'high,low').split(',');
const FRAMES = Number(arg('frames', '12'));
const SCENES = arg('scenes', 'coast:sunset:clear,alpine:day:snow,canyon:day:clear,city:night:rain').split(',');
const t0 = Date.now();
const say = (...a) => console.log(`${((Date.now() - t0) / 1000).toFixed(0)}s`, ...a);

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.png': 'image/png', '.woff2': 'font/woff2', '.flac': 'audio/flac', '.txt': 'text/plain', '.xml': 'text/xml' };
/** dist를 그대로 여는 서버. /api는 없다(로그인하지 않은 사람의 화면만 본다). */
async function serve() {
  const server = createServer(async (req, res) => {
    const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    let file = normalize(join(DIST, path));
    const inside = file === normalize(DIST) || file.startsWith(normalize(DIST) + sep);
    const info = inside && (await stat(file).catch(() => null));
    if (info?.isDirectory()) file = join(file, 'index.html');
    const found = inside && (info?.isFile() || (await stat(file).catch(() => null))?.isFile());
    if (!found) return void res.writeHead(404).end();
    res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' });
    createReadStream(file).pipe(res);
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  return { url: `http://localhost:${server.address().port}`, close: () => server.close() };
}

/** 페이지 스크립트보다 먼저: 프로그램마다 링크 결과와 걸린 시간을 적고, 시계와 난수를 고정한다(맥과 같은 프레임을 찍으려고 — scripts/perf/frameClock.mjs와 같은 뜻). */
function spy() {
  const P = WebGL2RenderingContext.prototype;
  const real = performance.now.bind(performance), realRaf = requestAnimationFrame.bind(window);
  const programs = [];
  // 화면을 그리는 문맥을 잃으면(그래픽 프로세스가 죽거나 멈춤) 그 뒤의 그리기는 모두 아무 일도 하지 않고 오류도 남지 않는다 → 잃은 때를 적는다
  const lost = [];
  const getContext = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (kind, ...rest) {
    if (/webgl/.test(kind) && !this.__watched) {
      this.__watched = true;
      // 이름 없는 캔버스는 그래픽카드를 알아보려고 만들어 바로 놓는 것이다(src/app/graphics.ts)
      this.addEventListener('webglcontextlost', (e) => this.id && lost.push({ at: Math.round(real()), canvas: this.id, why: e.statusMessage, made: programs.length, waiting: programs.filter((p) => !p.done).length, frame: window.__win.frame }));
    }
    return getContext.call(this, kind, ...rest);
  };
  const link = P.linkProgram;
  P.linkProgram = function (p) {
    const rec = { at: real(), done: 0, ok: null, log: '', name: '' };
    for (const s of this.getAttachedShaders(p) ?? []) rec.name ||= /#define SHADER_NAME (.*)/.exec(this.getShaderSource(s) ?? '')?.[1] ?? '';
    programs.push(rec);
    const r = link.call(this, p);
    const watch = () => {
      if (rec.done) return;
      if (!this.isProgram(p)) return void (rec.done = real()); // 쓰고 바로 버린 것(반사맵 굽기)
      // 이 확장이 없는 뒷단(SwiftShader)에 물으면 그 물음이 GL 오류로 남는다
      if (this.getExtension('KHR_parallel_shader_compile') && this.getProgramParameter(p, 0x91b1) === false) return void setTimeout(watch, 5);
      rec.done = real();
      rec.ok = this.getProgramParameter(p, this.LINK_STATUS);
      if (!rec.ok) rec.log = [this.getProgramInfoLog(p), ...(this.getAttachedShaders(p) ?? []).map((s) => this.getShaderInfoLog(s))].join('\n').slice(0, 2000);
    };
    setTimeout(watch, 5);
    return r;
  };
  let now = 1000, seed = 0x9e3779b9, id = 1, queue = [];
  Math.random = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  performance.now = () => now;
  Date.now = () => 1764547200000 + now;
  window.requestAnimationFrame = (cb) => (queue.push([id, cb]), id++);
  window.cancelAnimationFrame = (i) => (queue = queue.filter(([k]) => k !== i));
  window.__win = {
    programs,
    lost,
    frame: 0,
    reseed: (s) => (seed = s),
    run: (n) =>
      new Promise((done) => {
        const t = [];
        const pump = () => {
          const a = real(), cbs = queue;
          queue = [];
          window.__win.frame++;
          now += 1000 / 60;
          for (const [, cb] of cbs) cb(now);
          const c = document.querySelector('#game-canvas'), gl = c.getContext('webgl2');
          gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
          t.push(real() - a);
          if (t.length < n) realRaf(pump);
          else done({ png: c.toDataURL('image/png'), first: t[0], ms: [...t].sort((x, y) => x - y)[t.length >> 1], error: gl.getError(), gone: gl.isContextLost() });
        };
        realRaf(pump);
      }),
  };
}

/** 이 브라우저가 무엇으로 그리나. */
const glInfo = () => {
  const gl = document.createElement('canvas').getContext('webgl2');
  if (!gl) return null;
  const d = gl.getExtension('WEBGL_debug_renderer_info');
  const float = !!gl.getExtension('EXT_color_buffer_float'); // 켜야 RGBA16F의 표본 수를 물을 수 있다
  const strict = document.createElement('canvas').getContext('webgl2', { failIfMajorPerformanceCaveat: true });
  const has = (name) => !!gl.getExtension(name);
  return { renderer: d && gl.getParameter(d.UNMASKED_RENDERER_WEBGL), slowCaveat: !strict, parallel: has('KHR_parallel_shader_compile'), multiDraw: has('WEBGL_multi_draw'), rgtc: has('EXT_texture_compression_rgtc'), s3tc: has('WEBGL_compressed_texture_s3tc_srgb'), units: gl.getParameter(gl.MAX_TEXTURE_IMAGE_UNITS), float, samples: [...(gl.getInternalformatParameter(gl.RENDERBUFFER, gl.RGBA16F, gl.SAMPLES) ?? [])] };
};

/** 깃헙의 윈도우는 CPU로 그린다: 「그래픽 가속이 꺼져 있습니다」 안내에서 멈추지 않게 「그래도 열기」를 누른 것으로 친다(src/app/graphics.ts). */
const DRAW_ANYWAY = () => sessionStorage.setItem('apex-overdrive:software', '1');
const EXTRA = arg('extra', '').split(',').filter(Boolean).map((x) => `--${x}`);
const angleArgs = [...EXTRA, `--use-angle=${ANGLE}`, '--ignore-gpu-blocklist', ...(ANGLE === 'metal' ? ['--enable-gpu'] : []), ...(ANGLE === 'swiftshader' ? ['--enable-unsafe-swiftshader'] : [])];
const launch = (extra = {}) => chromium.launch({ ...(CHANNEL ? { channel: CHANNEL } : {}), args: angleArgs, ...extra });
const probe = async (browser) => {
  const page = await browser.newPage();
  const info = await page.evaluate(glInfo);
  await page.close();
  return info;
};
const errorsOf = (page) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text().slice(0, 1500)));
  return errors;
};

async function scenes(site, report) {
  let bad = 0;
  const browser = await launch();
  /** 브라우저가 스스로 적는 그래픽 기록(chrome://gpu의 Log Messages · Problems) — 그래픽 프로세스가 왜 죽었는지는 여기에만 남는다. */
  const gpuLog = async () => {
    const page = await browser.newPage();
    try {
      await page.goto('chrome://gpu');
      await page.waitForTimeout(3000);
      const text = await page.evaluate(() => {
        const all = [];
        const walk = (n) => { for (const c of n.childNodes) { if (c.nodeType === 3) all.push(c.textContent); if (c.shadowRoot) walk(c.shadowRoot); walk(c); } };
        walk(document.body);
        return all.join(' ').replace(/[ \t]+/g, ' ');
      });
      await writeFile(join(OUT, 'chrome-gpu.txt'), text);
      const i = text.search(/Log Messages/);
      say('chrome://gpu', i < 0 ? '기록 없음' : text.slice(i, i + 1500));
    } catch (e) {
      say('chrome://gpu를 읽지 못했다', e.message.slice(0, 200));
    }
    await page.close();
  };
  for (const scene of SCENES) {
    for (const quality of QUALITIES) {
      const [track, tod, weather] = scene.split(':');
      const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
      await page.addInitScript(DRAW_ANYWAY);
      const errors = errorsOf(page);
      let inflight = 0, last = Date.now();
      page.on('request', () => (inflight++, (last = Date.now())));
      for (const e of ['requestfinished', 'requestfailed']) page.on(e, () => (inflight--, (last = Date.now())));
      await page.addInitScript(spy);
      const row = { scene, quality };
      try {
        await page.goto(`${site}/play/?track=${track}&tod=${tod}&weather=${weather}&quality=${quality}&cine=0&drs=0&autopilot=1&ai=7&laps=3&seed=7&perfcheck=0`);
        await page.waitForFunction(() => document.documentElement.dataset.ready === '1', undefined, { timeout: 300_000, polling: 250 });
        say(scene, quality, '장면이 섰다');
        // 다 받고 셰이더가 다 만들어질 때까지 프레임 없이 기다린다.
        for (const from = Date.now(); Date.now() - from < 300_000; ) {
          await page.waitForTimeout(500);
          const left = await page.evaluate(() => window.__win.programs.filter((p) => !p.done).length);
          if (inflight <= 0 && Date.now() - last > 3000 && left === 0) break;
        }
        say(scene, quality, '셰이더가 다 섰다');
        // 맨 첫 프레임은 게임이 셰이더를 미리 짓기 시작하는 프레임이다(Game.start) → 그것이 끝나 그리기 고리가 돌 때까지(data-phase) 한 프레임씩 민다
        for (const from = Date.now(); !(await page.evaluate(() => document.documentElement.dataset.phase)); ) {
          if (Date.now() - from > 300_000) throw new Error('그리기를 시작하지 않는다');
          await page.evaluate(() => window.__win.run(1));
          await page.waitForTimeout(250);
        }
        say(scene, quality, '그리기 시작');
        await page.waitForFunction(() => window.__win.programs.every((p) => p.done), undefined, { timeout: 300_000, polling: 250 });
        await page.evaluate(() => window.__win.reseed(12345));
        const shot = await page.evaluate((n) => window.__win.run(n), FRAMES);
        const png = Buffer.from(shot.png.split(',')[1], 'base64');
        await writeFile(join(OUT, `${scene.replaceAll(':', '-')}-${quality}-f${FRAMES}.png`), png);
        // 아무것도 그리지 않은 화면은 색이 한 가지다(오류는 남지 않는다)
        row.blank = (await sharp(png).flatten({ background: '#000' }).stats()).channels.every((c) => c.stdev < 2);
        const p = await page.evaluate(() => window.__win.programs.map((x) => ({ ...x })));
        const ms = p.map((x) => x.done - x.at).filter((x) => x > 0);
        Object.assign(row, { programs: p.length, failed: p.filter((x) => x.ok === false).map((x) => ({ name: x.name, log: x.log })), compileWall: Math.round(Math.max(...p.map((x) => x.done)) - Math.min(...p.map((x) => x.at))), slowest: Math.round(Math.max(...ms)), firstMs: Math.round(shot.first), frameMs: Math.round(shot.ms), glError: shot.error, gone: shot.gone });
      } catch (e) {
        row.crash = e.message.slice(0, 500);
      }
      row.lost = await page.evaluate(() => window.__win.lost).catch(() => []);
      row.errors = errors.slice(0, 5);
      if (row.crash || row.blank || row.failed?.length || row.glError || row.gone || row.lost.length || errors.length) bad++;
      report.rows.push(row);
      say(JSON.stringify({ ...row, failed: row.failed?.length }));
      await page.close();
    }
  }
  if (bad) await gpuLog();
  await browser.close();
  return bad;
}

async function screens(site, report) {
  let bad = 0;
  // Playwright는 스크롤 막대를 감춘다 → 윈도우의 자리 차지하는 막대가 보이게 그 옵션을 뺀다.
  const browser = await launch({ ignoreDefaultArgs: ['--hide-scrollbars'] });
  /** 한 장 찍고, 가로로 넘친 페이지와 창 밖으로 나간 글자를 적는다. */
  const shoot = async (page, name, options = {}) => {
    const row = { name };
    try {
      row.wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      row.bar = await page.evaluate(() => innerWidth - document.documentElement.clientWidth);
      row.fonts = await page.evaluate(() => [...document.fonts].filter((f) => f.status === 'error').map((f) => f.family));
      await page.screenshot({ path: join(OUT, `${name}.png`), timeout: 240_000, ...options });
    } catch (e) {
      row.crash = e.message.slice(0, 300);
    }
    if (row.crash || row.wide > 0 || row.fonts?.length) bad++;
    report.rows.push(row);
    say(JSON.stringify(row));
  };

  for (const [w, h] of [[1536, 864], [1920, 1080]]) {
    const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: 1, locale: 'ko-KR' });
    const errors = errorsOf(page);
    await page.goto(`${site}/`);
    await page.waitForTimeout(4000);
    await shoot(page, `landing-${w}-top`);
    const total = await page.evaluate(() => document.documentElement.scrollHeight);
    for (let y = 0, i = 1; y < total - h; i++) {
      y = Math.min(total - h, y + Math.round(h * 0.9));
      await page.evaluate((to) => scrollTo({ top: to, behavior: 'instant' }), y);
      await page.waitForTimeout(1200);
      await shoot(page, `landing-${w}-${i}`);
    }
    for (const info of ['bug', 'log', 'credits']) {
      await page.locator(`.foot__links [data-info-open="${info}"]`).click();
      await page.waitForTimeout(900);
      await shoot(page, `landing-${w}-${info}`);
      await page.keyboard.press('Escape');
      await page.waitForTimeout(500);
    }
    await page.evaluate(() => scrollTo({ top: 0, behavior: 'instant' }));
    await page.locator('.gnb__login').click();
    await page.waitForTimeout(900);
    await shoot(page, `landing-${w}-login`);
    report.rows.push({ name: `landing-${w}`, errors });
    bad += errors.length ? 1 : 0;
    await page.close();
  }

  {
    const page = await browser.newPage({ viewport: { width: 1536, height: 864 }, deviceScaleFactor: 1, locale: 'ko-KR' });
    await page.addInitScript(DRAW_ANYWAY);
    page.setDefaultTimeout(240_000);
    const errors = errorsOf(page);
    // 느린 그림이라 화면 전환을 넉넉히 기다린다. 가림막이 걷힌 뒤에 찍는다.
    const settled = async (ms = 6000) => {
      await page.waitForFunction(() => {
        const shown = (e) => e && !e.hidden && Number(getComputedStyle(e).opacity) > 0.01 && getComputedStyle(e).display !== 'none';
        return document.documentElement.dataset.ready === '1' && !shown(document.querySelector('.scene-veil')) && !shown(document.querySelector('.curtain'));
      }, undefined, { timeout: 300_000, polling: 500 });
      await page.waitForTimeout(ms);
    };
    try {
      await page.goto(`${site}/play/?quality=low&perfcheck=0`);
      await settled();
      await shoot(page, 'game-title');
      await page.keyboard.press('Enter');
      await page.getByRole('button', { name: '싱글 레이스' }).waitFor();
      await settled(4000);
      await shoot(page, 'game-main');
      for (const [name, shot] of [['설정', 'game-settings'], ['크레딧', 'game-credits'], ['기록 도전', 'game-account']]) {
        await page.getByRole('button', { name, exact: true }).click();
        await settled(4000);
        await shoot(page, shot);
        await page.keyboard.press('Escape');
        await page.getByRole('button', { name: '싱글 레이스' }).waitFor();
        await settled(2000);
      }
      await page.getByRole('button', { name: '싱글 레이스' }).click();
      await settled(4000);
      await shoot(page, 'game-setup');
      await page.getByRole('button', { name: /차 바꾸기/ }).first().click();
      await settled(6000);
      await shoot(page, 'game-cars');
      await page.keyboard.press('Escape');
      await settled(3000);
      await page.getByRole('button', { name: '출발', exact: true }).click();
      await page.waitForFunction(() => document.documentElement.dataset.phase === 'intro', undefined, { polling: 250 });
      await page.waitForTimeout(3000);
      await shoot(page, 'game-intro');
      await page.keyboard.press('Space');
      await page.waitForFunction(() => ['grid', 'race'].includes(document.documentElement.dataset.phase), undefined, { polling: 250 });
      await page.waitForTimeout(6000);
      await shoot(page, 'game-race');
      await page.keyboard.press('Escape');
      await page.waitForTimeout(4000);
      await shoot(page, 'game-pause');
    } catch (e) {
      bad++;
      report.rows.push({ name: 'game', crash: e.message.slice(0, 500) });
      say('멈춤', e.message.slice(0, 500));
      await page.screenshot({ path: join(OUT, 'game-stuck.png'), timeout: 240_000 }).catch(() => {});
    }
    report.rows.push({ name: 'game', errors });
    bad += errors.length ? 1 : 0;
    await page.close();
  }
  await browser.close();
  return bad;
}

await mkdir(OUT, { recursive: true });
const site = await serve();
const report = { platform: process.platform, channel: CHANNEL || 'chromium', angle: ANGLE, rows: [] };
{
  // 사람이 그냥 켠 브라우저는 무엇으로 그리나(그래픽 가속이 없는 PC의 처음 모습) · 시험이 쓰는 뒷단
  const plain = await chromium.launch({ ...(CHANNEL ? { channel: CHANNEL } : {}) });
  report.browser = plain.version();
  report.plain = await probe(plain);
  await plain.close();
  const used = await launch();
  report.gl = await probe(used);
  await used.close();
  say(JSON.stringify({ browser: report.browser, plain: report.plain, used: report.gl }));
}
const bad = await (PART === 'screens' ? screens : scenes)(site.url, report);
site.close();
await writeFile(join(OUT, `report-${PART}${PART === 'scenes' ? '-' + SCENES.map((s) => s.split(':')[0]).join('-') : ''}.json`), JSON.stringify(report, null, 1));
if (bad) {
  console.error(`살펴볼 것 ${bad}개 — ${OUT}`);
  process.exitCode = 1;
}
