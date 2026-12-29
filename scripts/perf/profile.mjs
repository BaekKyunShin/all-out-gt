// 패스·장면 묶음별 프레임 비용을 잰다: 수직 동기를 끈(상한 없는) 크로미움에서 같은 주행 구간을 250ms마다 번갈아 켜고 끄며 비교한다(GPU 타이머는 쓰지 않는다).
// 두 가지로 잰다 — 직렬(프레임마다 끝에서 GPU를 기다려 프레임이 겹치지 않는다: JS + GPU 일의 양)과 상한 없는 간격(프레임이 겹친 실제 처리량).
// 측정 빌드(배포 빌드 + 성능 실험실 src/app/perfLab)를 먼저 띄운다:
//   npx vite build --mode perf --outDir dist-perf && npx vite preview --outDir dist-perf --port 4174 --strictPort
// 실행: node scripts/perf/profile.mjs [--url http://localhost:4174] [--scenes coast,alpine,city] [--quality high,medium,low]
//        [--viewport 1920x1080] [--dpr 1] [--switches shadow,probe,...] [--slice 250] [--serial-ab 3000] [--free] [--ab 4000] [--record 8000] [--warm 7000] [--out 결과.json] [--headed]
// --free: 상한 없는 간격 A/B도 잰다(흐름 제어로 5프레임마다 막혀 잡음이 크다 — 후보 검증 때 --slice 1000 --ab 20000처럼 길게).
// 맥이 잠들면 GPU가 멈춰 측정이 걸린다: caffeinate -i node scripts/perf/profile.mjs …
// 결과: 표(마크다운)를 출력하고 --out이 있으면 JSON으로도 쓴다.
import { chromium } from '@playwright/test';
import { writeFile } from 'node:fs/promises';

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : fallback;
};
const flag = (name) => process.argv.includes(`--${name}`);

const URL_BASE = arg('url', 'http://localhost:4174');
const SCENES = {
  coast: { label: '해안 노을 맑음', query: 'track=coast&tod=sunset&weather=clear' },
  city: { label: '도심 밤 비', query: 'track=city&tod=night&weather=rain' },
  cityDay: { label: '도심 낮 맑음', query: 'track=city&tod=day&weather=clear' },
  coastDay: { label: '해안 낮 맑음', query: 'track=coast&tod=day&weather=clear' },
  alpine: { label: '알프스 낮 맑음', query: 'track=alpine&tod=day&weather=clear' },
  alpineSnow: { label: '알프스 낮 눈', query: 'track=alpine&tod=day&weather=snow' },
  alpineNight: { label: '알프스 밤 맑음', query: 'track=alpine&tod=night&weather=clear' },
  alpineRain: { label: '알프스 밤 비', query: 'track=alpine&tod=night&weather=rain' },
  alpineSunset: { label: '알프스 노을 맑음', query: 'track=alpine&tod=sunset&weather=clear' },
  alpineFog: { label: '알프스 낮 안개', query: 'track=alpine&tod=day&weather=fog' },
  canyonDay: { label: '협곡 낮 맑음', query: 'track=canyon&tod=day&weather=clear' },
  canyonNight: { label: '협곡 밤 맑음', query: 'track=canyon&tod=night&weather=clear' },
  canyonRain: { label: '협곡 밤 비', query: 'track=canyon&tod=night&weather=rain' },
  canyonSunset: { label: '협곡 노을 맑음', query: 'track=canyon&tod=sunset&weather=clear' },
  cityFog: { label: '도심 낮 안개', query: 'track=city&tod=day&weather=fog' },
};
const scenes = arg('scenes', 'coast,alpine,city').split(',');
const qualities = arg('quality', 'high,medium,low').split(',');
/** 끄며 비교할 것: 패스 + 장면 묶음(경로 정규식 — 이름 없는 메시는 부모 안 번호로 부른다, inventory 참고). */
const DEFAULT_SWITCHES = [
  ['noop', 'hide:^이런경로없음$'],
  ['shadow', 'shadow'],
  ['staticshadow', 'staticshadow'],
  ['depthsort', 'depthsort'],
  ['probe', 'probe'],
  ['probefaces', 'probefaces'],
  ['probefilter', 'probefilter'],
  ['ao', 'ao'],
  ['ssr', 'ssr'],
  ['ae', 'ae'],
  ['bloom', 'bloom'],
  ['precip', 'precip'],
  ['rivals', 'rivals'],
  ['seawall', 'hide:/seawall/'],
  ['ocean', 'hide:/ocean$'],
  ['terrain', 'hide:/city/#1:MeshStandardMaterial$'],
  ['buildings', 'hide:/city/(#([4-9]|1[0-2]):MeshStandardMaterial|roofProps)'],
  ['venue', 'hide:venue:'],
  ['crowd', 'hide:venue:(crowd|flags)'],
  ['props', 'hide:street-props'],
  ['trees', 'hide:street-trees'],
  ['alps', 'hide:/alpine'],
  ['alpsfar', 'hide:/alpine/far'],
  ['alpsnear', 'hide:/alpine/near'],
  ['alpsverge', 'hide:/alpine/verge'],
  ['alpsforest', 'hide:/alpine/forest'],
  ['alpsgrass', 'hide:/alpine/grass'],
  ['alpsrocks', 'hide:/alpine/rocks'],
  ['alpshouses', 'hide:/alpine/houses'],
  ['alpslow', 'hide:/alpine/low'],
  ['canyonbrush', 'hide:/canyon/brush'],
  ['canyonrocks', 'hide:/canyon/rocks'],
  ['canyoncliff', 'hide:/canyon/(cliff|farCliff)'],
  ['canyonnear', 'hide:/canyon/near'],
  ['canyonverge', 'hide:/canyon/verge'],
  ['canyonfar', 'hide:/canyon/far$'],
  ['canyonunder', 'hide:/canyon/(backing|farFloor)'],
  ['canyonpeaks', 'hide:/canyon/skyline'],
  ['guardrail', 'hide:/guardrail'],
];
const only = arg('switches', '');
const switches = only ? DEFAULT_SWITCHES.filter(([k]) => only.split(',').includes(k)) : DEFAULT_SWITCHES;
const SLICE = Number(arg('slice', '250'));
const AB_MS = Number(arg('ab', '4000'));
const RECORD_MS = Number(arg('record', '8000'));
const SERIAL_AB_MS = Number(arg('serial-ab', '3000'));
/** 돌림 수: 스위치마다 짧은 A/B(serial-ab)를 이만큼 돌아가며 해 한 바퀴의 여러 곳을 고르게 잰다(평균·돌림 사이 표준오차). */
const ROUNDS = Number(arg('rounds', '1'));
const WARM_MS = Number(arg('warm', '7000'));
/** 화면 크기(가로x세로). 작게 하면 픽셀 비용이 거의 빠져 정점·그리기 몫이 보인다. */
const [VW, VH] = arg('viewport', '1920x1080').split('x').map(Number);
/** 화면 배율(높음은 1.5까지 그대로 그린다 — 레티나 맥). */
const DPR = Number(arg('dpr', '1'));

const GPU_ARGS = ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--disable-gpu-vsync', '--disable-frame-rate-limit', '--enable-precise-memory-info'];

try {
  await fetch(URL_BASE);
} catch {
  console.error(`${URL_BASE}에 측정 빌드가 없다. 먼저:\n  npx vite build --mode perf --outDir dist-perf && npx vite preview --outDir dist-perf --port 4174 --strictPort`);
  process.exit(1);
}

const f = (v, d = 2) => (Number.isFinite(v) ? v.toFixed(d) : '-');
const FREE = flag('free');
const results = [];
/** 페이지 안 약속이 끝나지 않으면(GPU 멈춤 등) 실패로 친다. */
const within = (p, ms, what) => {
  let timer;
  // 남은 타이머가 다 잰 뒤에도 프로세스를 2분 붙잡지 않게 푼다.
  return Promise.race([p, new Promise((_, no) => (timer = setTimeout(() => no(new Error(`시간 초과: ${what}`)), ms)))]).finally(() => clearTimeout(timer));
};

async function measure(sceneKey, quality) {
  const scene = SCENES[sceneKey];
  const browser = await chromium.launch({ args: GPU_ARGS, headless: !flag('headed') });
  try {
    const page = await browser.newPage({ viewport: { width: VW, height: VH }, deviceScaleFactor: DPR });
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    const url = `${URL_BASE}/play/?lab=1&${scene.query}&quality=${quality}&drs=0&autopilot=1&cine=0&ai=7&laps=9&seed=7&perfcheck=0`;
    await page.goto(url);
    await page.waitForFunction(() => window.__apexLab, undefined, { timeout: 60_000 });
    await page.waitForTimeout(WARM_MS);
    const ev = (fn, a, what) => within(page.evaluate(fn, a), 120_000, what);
    const base = await ev((ms) => window.__apexLab.record(ms).then((r) => ({ ...r, raw: undefined })), RECORD_MS, 'record');
    await ev(() => window.__apexLab.setSerial(true), undefined, 'serial');
    const serial = await ev((ms) => window.__apexLab.record(ms).then((r) => ({ ...r, raw: undefined })), Math.min(RECORD_MS, 5000), 'serial record');
    const runs = new Map(switches.map(([key]) => [key, []]));
    const frees = new Map();
    for (let round = 0; round < ROUNDS; round++) {
      for (const [key, spec] of switches) {
        await ev(() => window.__apexLab.setSerial(true), undefined, 'serial');
        const w = await ev(([s, slice, total]) => window.__apexLab.ab(s, { sliceMs: slice, totalMs: total }), [spec, SLICE, SERIAL_AB_MS], `ab ${key}`);
        runs.get(key).push(w);
        if (FREE && round === 0) {
          await ev(() => window.__apexLab.setSerial(false), undefined, 'free');
          frees.set(key, await ev(([s, slice, total]) => window.__apexLab.ab(s, { sliceMs: slice, totalMs: total }), [spec, SLICE, AB_MS], `free ab ${key}`));
        }
      }
    }
    const mean = (v) => v.reduce((a, b) => a + b, 0) / Math.max(1, v.length);
    const ab = switches.map(([key]) => {
      const list = runs.get(key);
      const saved = list.map((w) => w.work.saved);
      const m = mean(saved);
      // 돌림이 하나면 그 A/B의 표준오차, 여럿이면 돌림 사이 흩어짐(자리마다 다른 비용 포함)
      const se = list.length > 1 ? Math.sqrt(saved.reduce((a, v) => a + (v - m) ** 2, 0) / (list.length - 1) / list.length) : list[0].work.stderr;
      return {
        key,
        serial: { saved: m, stderr: se, min: Math.min(...saved), max: Math.max(...saved) },
        serialJs: { on: mean(list.map((w) => w.cpu.on)), off: mean(list.map((w) => w.cpu.off)) },
        calls: { on: mean(list.map((w) => w.calls.on)), off: mean(list.map((w) => w.calls.off)) },
        triangles: { on: mean(list.map((w) => w.triangles.on)), off: mean(list.map((w) => w.triangles.off)) },
        free: frees.get(key),
      };
    });
    const res = await ev(() => window.__apex?.drs, undefined, 'drs');
    return { scene: sceneKey, quality, url, base, serial, ab, res, errors };
  } finally {
    await browser.close();
  }
}

for (const sceneKey of scenes) {
  for (const quality of qualities) {
    let r;
    for (let attempt = 0; attempt < 2 && !r; attempt++) {
      try {
        r = await measure(sceneKey, quality);
      } catch (e) {
        console.error(`(${sceneKey} ${quality} 실패, ${attempt ? '건너뜀' : '다시'}: ${e.message})`);
      }
    }
    if (!r) continue;
    results.push(r);
    const { base, serial, ab, res, errors } = r;
    console.log(`\n### ${SCENES[sceneKey].label} · ${quality}  (${res?.width}×${res?.height}, MSAA ${res?.msaa})`);
    const b = base.interval;
    console.log(`상한 없는 간격: 평균 ${f(b.mean)}ms · 중앙값 ${f(b.median)} · p95 ${f(b.p95)} · p99 ${f(b.p99)} · JS ${f(base.cpu.mean)}ms(렌더 호출 ${f(base.renderJs)}, 프로브 ${f(base.probeJs)}) · 그리기 ${f(base.calls, 0)} · 삼각형 ${f(base.triangles / 1e6, 2)}M · 프레임 ${base.frames}`);
    const s = base.spikes;
    console.log(`  튐(>${f(s.threshold, 1)}ms): ${s.count}개 ${f(s.rate * 100, 1)}% · 가장 흔한 간격 ${s.period}프레임(${f(s.periodShare * 100, 0)}%) · 늘린 시간 ${f(s.excessShare * 100, 1)}% · 튄 프레임 JS ${f(base.spikeCpu.mean)}ms`);
    const l = base.lift;
    console.log(`  원인 겹침(튐 비율 표시 있음/없음): 프로브 광원 훑기 ${f(l.probeSync.withMarker * 100, 0)}%/${f(l.probeSync.without * 100, 0)}% · 측광 ${f(l.aeMeter.withMarker * 100, 0)}%/${f(l.aeMeter.without * 100, 0)}% · GC ${f(l.gc.withMarker * 100, 0)}%/${f(l.gc.without * 100, 0)}%`);
    const w = serial.work;
    const ws = serial.workSpikes;
    console.log(`직렬(프레임마다 GPU 기다림): 일 평균 ${f(w.mean)}ms · 중앙값 ${f(w.median)} · p95 ${f(w.p95)} · p99 ${f(w.p99)} · 최대 ${f(w.max, 1)} · JS ${f(serial.cpu.mean)} · GPU 기다림 ${f(serial.sync.mean)} · 튐(>${f(ws.threshold, 1)}) ${ws.count}개`);
    console.log(`| 끈 것 | 직렬 일 감소(ms) | ±SE | 몫 | 자리별 최소~최대 | 그리기 차 | 삼각형 차(만) | JS 차 |${FREE ? ' 상한 없는 간격 감소 | ±SE |' : ''}`);
    console.log(`|---|---:|---:|---:|---:|---:|---:|---:|${FREE ? '---:|---:|' : ''}`);
    for (const a of ab) {
      const fr = a.free ? ` ${f(a.free.saved)} | ${f(a.free.stderr)} |` : '';
      console.log(`| ${a.key} | ${f(a.serial.saved)} | ${f(a.serial.stderr)} | ${f((a.serial.saved / w.mean) * 100, 1)}% | ${f(a.serial.min)}~${f(a.serial.max)} | ${f(a.calls.on - a.calls.off, 0)} | ${f((a.triangles.on - a.triangles.off) / 1e4, 1)} | ${f(a.serialJs.on - a.serialJs.off)} |${fr}`);
    }
    if (errors.length) console.log('오류:', errors);
  }
}
const out = arg('out', '');
if (out) await writeFile(out, JSON.stringify(results, null, 1));
