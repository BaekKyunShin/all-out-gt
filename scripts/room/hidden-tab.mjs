// 창을 가렸을 때 타이머가 얼마나 느려지는지 크로미움에서 잰다(lab/room-probe.html, 약 50초).
// Playwright는 모든 탭을 보이는 것으로 꾸미므로 크로미움을 직접 띄워 CDP로 탭을 바꾼다. 5분 뒤부터 걸리는 더 센 제한은 유예를 10초로 줄여 본다.
// (맥 키체인을 기다리다 멈추지 않게 mock keychain을 쓴다.)
// 실행: node scripts/room/hidden-tab.mjs [--url http://localhost:5187]
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from '@playwright/test';

const i = process.argv.indexOf('--url');
const base = i >= 0 ? process.argv[i + 1] : 'http://localhost:5187';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function run(name, args, seconds) {
  const dir = await mkdtemp(join(tmpdir(), 'hidden-tab-'));
  const proc = spawn(chromium.executablePath(), ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${dir}`, '--no-first-run', '--use-mock-keychain', '--password-store=basic', ...args, 'about:blank'], { stdio: 'ignore' });
  try {
    let port;
    for (let k = 0; k < 60 && !port; k++) {
      await wait(200);
      port = (await readFile(join(dir, 'DevToolsActivePort'), 'utf8').catch(() => '')).split('\n')[0];
    }
    const http = `http://127.0.0.1:${port}`;
    const tab = async (url) => (await fetch(`${http}/json/new?${encodeURIComponent(url)}`, { method: 'PUT' })).json();
    const probe = await tab('about:blank');
    const ws = new WebSocket(probe.webSocketDebuggerUrl);
    await new Promise((r) => (ws.onopen = r));
    let id = 0;
    const cdp = (method, params) =>
      new Promise((r) => {
        const mine = ++id;
        ws.addEventListener('message', (e) => {
          const m = JSON.parse(e.data);
          if (m.id === mine) r(m.result ?? m.error);
        });
        ws.send(JSON.stringify({ id: mine, method, params }));
      });
    const nav = await cdp('Page.navigate', { url: `${base}/lab/room-probe.html` });
    if (nav.errorText) throw new Error(nav.errorText);
    await wait(2500);
    const cover = await tab('about:blank');
    await fetch(`${http}/json/activate/${cover.id}`);
    await wait(seconds * 1000);
    const { result } = await cdp('Runtime.evaluate', { returnByValue: true, expression: 'JSON.stringify({ state: __probe.state(), ...__probe.report() })' });
    const value = result.value ?? JSON.stringify(result);
    console.log(name, value);
    ws.close();
  } finally {
    const closed = new Promise((r) => proc.once('exit', r));
    proc.kill();
    await closed;
    await rm(dir, { recursive: true, force: true, maxRetries: 5 });
  }
}
await Promise.all([run('가린 직후 20초', [], 20), run('오래 가림(유예 10초로 줄임) 40초', ['--enable-features=IntensiveWakeUpThrottling:grace_period_seconds/10'], 40)]);
