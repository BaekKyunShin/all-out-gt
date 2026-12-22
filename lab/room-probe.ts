/**
 * 친구 방 실험: 창을 가렸을 때 무엇이 얼마나 자주 도는가(rAF · setInterval · 전용 Web Worker의 타이머).
 * 이 탭을 연 채 다른 탭으로 갔다가 돌아오면 가린 동안의 간격이 나온다. 주소에 ?ws=ws://… 를 주면 소켓을 열어 둔 채로 잰다.
 */
const PERIOD = 100;
type Source = 'raf' | 'timer' | 'worker';
const last: Record<Source, number> = { raf: performance.now(), timer: performance.now(), worker: performance.now() };
const gaps: Record<Source, number[]> = { raf: [], timer: [], worker: [] };
let hiddenAt: number | undefined;

function beat(source: Source): void {
  const now = performance.now();
  if (document.visibilityState === 'hidden' && hiddenAt !== undefined && last[source] >= hiddenAt) gaps[source].push(now - last[source]);
  last[source] = now;
}

const raf = (): void => {
  beat('raf');
  requestAnimationFrame(raf);
};
requestAnimationFrame(raf);
setInterval(() => beat('timer'), PERIOD);
const worker = new Worker(URL.createObjectURL(new Blob([`setInterval(() => postMessage(0), ${PERIOD})`], { type: 'text/javascript' })));
worker.onmessage = () => beat('worker');
const url = new URLSearchParams(location.search).get('ws');
if (url) new WebSocket(url);

function report(): Record<string, unknown> {
  const out: Record<string, unknown> = { hiddenSeconds: hiddenAt === undefined ? 0 : Math.round((performance.now() - hiddenAt) / 1000) };
  for (const k of Object.keys(gaps) as Source[]) {
    const s = [...gaps[k]].sort((a, b) => a - b);
    out[k] = s.length ? { 횟수: s.length, 중앙값: Math.round(s[s.length >> 1]!), 최대: Math.round(s.at(-1)!) } : '돌지 않음';
  }
  return out;
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') {
    hiddenAt = performance.now();
    for (const k of Object.keys(gaps) as Source[]) gaps[k].length = 0;
  } else document.body.textContent = `가린 동안(${PERIOD}ms마다 부르게 했다)\n${JSON.stringify(report(), null, 2)}`;
});
document.body.textContent = '다른 탭으로 갔다가 돌아오세요.';
(window as unknown as { __probe: unknown }).__probe = { report, state: () => document.visibilityState };
