// 온라인 기록의 크기를 잰다(vite runnerImport로 게임 코드를 그대로 돌린다).
//   node docs/plans/2026-12-25-canyon-track/logs.mjs laps [canyon]        한 바퀴의 조작 변화 수 · 글자 수(차 12 × 노면 3 × 버릇 4)
//   node docs/plans/2026-12-25-canyon-track/logs.mjs copy <파일.json>      다 찬 계정(서킷 넷 × 노면 셋 × 차 12 = 144판)을 이 PC에서 모두 달렸을 때의 사본
import { fork } from 'node:child_process'; import { writeFileSync } from 'node:fs'; import { resolve } from 'node:path'; import { fileURLToPath } from 'node:url'; import { runnerImport } from 'vite';
const load = async () => (await runnerImport(resolve('docs/plans/2026-12-25-canyon-track/logs.ts'), { root: process.cwd(), logLevel: 'error' })).module;
if (process.send) { const m = await load(); process.on('message', ({ track, cars, all }) => { process.send(m.measure(track, cars, all)); }); process.send('ready'); }
else {
  const [what, arg] = process.argv.slice(2), all = what === 'laps', tracks = all ? [arg ?? 'canyon'] : ['coast', 'canyon', 'alpine', 'city'];
  const jobs = tracks.flatMap((track) => Array.from({ length: 12 }, (_, i) => ({ track, cars: [i], all }))), rows = [];
  await Promise.all(Array.from({ length: 6 }, () => new Promise((done) => { const w = fork(fileURLToPath(import.meta.url)); const next = () => { const j = jobs.shift(); if (j) w.send(j); else { w.kill(); done(); } }; w.on('message', (m) => { if (m !== 'ready') rows.push(...m); next(); }); })));
  const by = (k) => rows.map((r) => r[k]).sort((a, b) => a - b), top = (k) => rows.reduce((a, r) => (r[k] > a[k] ? r : a)), say = (r) => `${r.car} ${r.surface} ${r.style} ${(r.ticks / 120).toFixed(0)}초`;
  console.log(`${rows.length}판, 완주 ${rows.filter((r) => r.lapMs !== null).length}, 검사에 걸린 판 ${rows.filter((r) => r.problem).length}`);
  console.log(`변화 ${by('changes')[0]}~${top('changes').changes}개(가장 많은 판: ${say(top('changes'))}), 글자 ${by('chars')[0]}~${top('chars').chars}자, 초당 ${Math.min(...rows.map((r) => r.changes / (r.ticks / 120))).toFixed(1)}~${Math.max(...rows.map((r) => r.changes / (r.ticks / 120))).toFixed(1)}번, 복귀 많아야 ${top('recovers').recovers}번`);
  for (const t of tracks) { const l = rows.filter((r) => r.trackId === t).map((r) => r.chars); console.log(t, `글자 ${Math.min(...l)}~${Math.max(...l)}`); }
  if (!all) { const { text, pending } = (await load()).copyOf(rows.map((r) => r.entry).filter(Boolean)); writeFileSync(arg, text); console.log(`다 찬 사본 ${text.length.toLocaleString()}자, 올릴 차례 ${pending}판`); }
  process.exit(0);
}
