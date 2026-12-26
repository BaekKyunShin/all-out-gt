// 서킷을 여러 번 오가며 GPU 자원(살아 있는 텍스처·버퍼 수와 추정 용량)·JS 힙·프레임 간격이 쌓이는지 잰다.
// 실행(저장소 안으로 베껴서): node swap-leak.mjs http://localhost:4175 <바퀴 수> [쉬는 ms] — 한 바퀴에 네 서킷을 한 번씩.
import { createRequire } from 'node:module';
const { chromium } = createRequire('<저장소>/package.json')('@playwright/test');
const URL_ = process.argv[2], CYCLES = Number(process.argv[3] ?? 4);
const REST = Number(process.argv[4] ?? 3000);
const TRACKS = ['coast', 'canyon', 'alpine', 'city'];
function hook() {
  localStorage.setItem('apex-overdrive:save', JSON.stringify({ version: 4, settings: { quality: 'high', assists: 0, volume: 0, qualityCheck: 'answered' }, last: { carId: 'lamborghini-aventador-svj', trackId: 'coast', timeOfDay: 'day', weather: 'clear', laps: 3, opponents: 7 }, seen: { challengeIntro: true } }));
  performance.setResourceTimingBufferSize(9000);
  const P = WebGL2RenderingContext.prototype, G = WebGL2RenderingContext;
  const tex = new Map(), buf = new Map(), bound = {}, rb = new Map(); let curB = {}, curR = null, unit = 0;
  const bpp = (f) => ({ [G.RGBA8]: 4, [G.SRGB8_ALPHA8]: 4, [G.RGBA]: 4, [G.RGBA16F]: 8, [G.RGBA32F]: 16, [G.R11F_G11F_B10F]: 4, [G.R8]: 1, [G.RG8]: 2, [G.RG16F]: 4, [G.R16F]: 2, [G.R32F]: 4, [G.DEPTH_COMPONENT24]: 4, [G.DEPTH24_STENCIL8]: 4, [G.DEPTH_COMPONENT32F]: 4, [G.DEPTH_COMPONENT16]: 2 }[f] ?? (f >= 0x83f0 && f <= 0x83f1 || f === 0x8c4c || f === 0x8c4d ? 0.5 : f >= 0x83f2 && f <= 0x83f3 || f >= 0x8c4e && f <= 0x8c4f || (f >= 0x8dbb && f <= 0x8dbe) || (f >= 0x8e8c && f <= 0x8e8f) ? 1 : 4));
  const w = (n, f) => { const o = P[n]; P[n] = function (...a) { const r = o.apply(this, a); f(a, r); return r; }; };
  w('createTexture', (a, r) => tex.set(r, 0)); w('deleteTexture', (a) => tex.delete(a[0]));
  w('createBuffer', (a, r) => buf.set(r, 0)); w('deleteBuffer', (a) => buf.delete(a[0]));
  w('createRenderbuffer', (a, r) => rb.set(r, 0)); w('deleteRenderbuffer', (a) => rb.delete(a[0]));
  w('activeTexture', (a) => (unit = a[0]));
  w('bindTexture', (a) => (bound[unit + ':' + a[0]] = a[1])); w('bindBuffer', (a) => (curB[a[0]] = a[1])); w('bindRenderbuffer', (a) => (curR = a[1]));
  const target = (t) => (t >= G.TEXTURE_CUBE_MAP_POSITIVE_X && t <= G.TEXTURE_CUBE_MAP_NEGATIVE_Z ? G.TEXTURE_CUBE_MAP : t);
  w('texStorage2D', ([t, l, f, x, y]) => { const o = bound[unit + ':' + t]; if (o) tex.set(o, x * y * bpp(f) * (l > 1 ? 4 / 3 : 1) * (t === G.TEXTURE_CUBE_MAP ? 6 : 1)); });
  w('texStorage3D', ([t, l, f, x, y, z]) => { const o = bound[unit + ':' + t]; if (o) tex.set(o, x * y * z * bpp(f) * (l > 1 ? 4 / 3 : 1)); });
  w('texImage2D', (a) => { const o = bound[unit + ':' + target(a[0])]; if (o && a.length >= 9) tex.set(o, (tex.get(o) ?? 0) + a[3] * a[4] * bpp(a[2])); });
  w('bufferData', (a) => { const o = curB[a[0]]; if (o) buf.set(o, typeof a[1] === 'number' ? a[1] : a[1]?.byteLength ?? 0); });
  const rs = (x, y, f, s) => curR && rb.set(curR, x * y * bpp(f) * Math.max(1, s));
  w('renderbufferStorage', ([, f, x, y]) => rs(x, y, f, 1)); w('renderbufferStorageMultisample', ([, s, f, x, y]) => rs(x, y, f, s));
  const sum = (m) => [...m.values()].reduce((a, b) => a + b, 0) / 1048576;
  window.__gpu = () => ({ tex: tex.size, texMB: sum(tex), buf: buf.size, bufMB: sum(buf), rbMB: sum(rb) });
  window.__f = []; const tick = () => { const c = document.querySelector('.curtain'), v = document.querySelector('.scene-veil'); const op = (e, n) => (!e || e.hidden ? n : Number(e.style.opacity || '1')); window.__f.push([performance.now(), op(v, document.documentElement.dataset.ready === '1' ? 0 : 1), op(c, 0)]); if (window.__f.length > 40000) window.__f.splice(0, 20000); requestAnimationFrame(tick); }; requestAnimationFrame(tick);
}
const b = await chromium.launch({ args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--disable-gpu-vsync', '--disable-frame-rate-limit', '--js-flags=--expose-gc', '--enable-precise-memory-info'] });
const ctx = await b.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
const p = await ctx.newPage(); await p.addInitScript(hook);
p.on('pageerror', (e) => console.log('pageerror', e.message));
await p.goto(`${URL_}/play/?perfcheck=0&drs=0`);
await p.waitForFunction(() => window.__f.some((f) => f[1] < 0.999), undefined, { timeout: 120000 });
await p.waitForTimeout(4000);
const alps = () => p.evaluate(() => performance.getEntriesByType('resource').filter((e) => e.name.includes('/assets/alps/')).length);
console.log('해안만 연 동안 알프스 자료 요청:', await alps(), '건');
await p.keyboard.press('Enter'); await p.getByRole('button', { name: '싱글 레이스' }).first().click(); await p.waitForTimeout(3000);
const snap = async (label) => {
  await p.waitForTimeout(REST); await p.evaluate(() => { window.gc?.(); window.gc?.(); }); await p.waitForTimeout(500);
  const r = await p.evaluate(async () => { const t0 = performance.now(); await new Promise((r) => setTimeout(r, 1000)); const f = window.__f.filter((x) => x[0] > t0); return { ...window.__gpu(), heap: performance.memory.usedJSHeapSize / 1048576, ms: (f.at(-1)[0] - f[0][0]) / (f.length - 1) }; });
  console.log(label.padEnd(12), `텍스처 ${r.tex}개 ${r.texMB.toFixed(0)}MB · 버퍼 ${r.buf}개 ${r.bufMB.toFixed(0)}MB · 렌더버퍼 ${r.rbMB.toFixed(0)}MB · JS힙 ${r.heap.toFixed(0)}MB · 프레임 ${r.ms.toFixed(2)}ms`);
};
await snap('0 coast');
for (let i = 1; i <= CYCLES; i++) for (const t of ['canyon', 'alpine', 'city', 'coast']) {
  const t0 = await p.evaluate(() => performance.now());
  await p.locator('.k-seg').first().locator('button').nth(TRACKS.indexOf(t)).click();
  await p.waitForFunction((t) => window.__f.some((f) => f[0] > t && f[2] >= 1) && window.__f.at(-1)[2] === 0, t0, { timeout: 60000 });
  if (t === 'canyon' || t === 'coast') await snap(`${i} ${t}`);
}
await b.close();
