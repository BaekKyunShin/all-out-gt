// 다른 브라우저 시험이나 촬영이 없을 때만 profile.mjs로 재고, 도중에 끼어들면 버리고 다시 잰다(다른 세션과 GPU를 나눠 쓰면 가장 긴 프레임이 엉터리다). 측정 빌드를 4174에 띄운 뒤
//   node docs/plans/2026-12-25-canyon-track/quiet.mjs <이름> <품질> <장면,장면> [이름 품질 장면 …] → .shots/speed-<이름>.json
import { execSync, spawn } from 'node:child_process'; import { existsSync } from 'node:fs';
const jobs = []; for (let a = process.argv.slice(2); a.length >= 3; a = a.slice(3)) jobs.push(a.slice(0, 3));
/** 나와 내 자식이 아닌 브라우저 시험 · 촬영. */
const others = () => { const rows = execSync('ps -Ao pid=,ppid=,pcpu=,command=', { maxBuffer: 1e8 }).toString().split('\n').map((l) => /^\s*(\d+)\s+(\d+)\s+([\d.]+)\s+(.*)$/.exec(l)).filter(Boolean).map((m) => ({ pid: +m[1], ppid: +m[2], cpu: +m[3], cmd: m[4] }));
  const mine = new Set([process.pid]); for (let k = 0; k < 8; k++) for (const r of rows) if (mine.has(r.ppid)) mine.add(r.pid);
  return rows.filter((r) => !mine.has(r.pid) && ((/headless.shell|Chrome for Testing/i.test(r.cmd) && r.cpu > 12) || (/vitest run|playwright test/.test(r.cmd) && r.cpu > 12) || (/ffmpeg/.test(r.cmd) && r.cpu > 30))).map((r) => `${r.cpu}% ${r.cmd.slice(0, 60)}`); };
const wait = (ms) => new Promise((f) => setTimeout(f, ms));
for (const [name, q, scenes] of jobs) for (let tries = 1; ; tries++) {
  for (let calm = 0; calm < 4; ) { calm = others().length ? 0 : calm + 1; await wait(1500); }
  const out = `.shots/speed-${name}.json`; const from = new Date().toTimeString().slice(0, 8); let foul;
  const p = spawn('caffeinate', ['-i', 'node', 'scripts/perf/profile.mjs', '--switches', 'noop', '--serial-ab', '500', '--record', '5000', '--warm', '6000', '--quality', q, '--scenes', scenes, '--out', out], { stdio: 'ignore' });
  const done = new Promise((f) => p.on('exit', f)); let run = true; void done.then(() => (run = false));
  while (run) { const o = others(); if (o.length) { foul = o[0]; p.kill('SIGINT'); break; } await wait(1500); } await done; await wait(1000);
  console.log(`${name} ${q} ${from}~${new Date().toTimeString().slice(0, 8)} ${foul ? '끼어듦: ' + foul : '깨끗함'} (${tries}번째)`); if (!foul && existsSync(out)) break; if (tries > 25) { console.log('포기'); break; }
}
