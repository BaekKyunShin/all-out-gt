import { chromium } from '@playwright/test';import { writeFileSync } from 'node:fs';import { clockScript } from '<저장소>/scripts/perf/frameClock.mjs';
const S='<작업 폴더>/',out=S+'px/';import('node:fs').then(f=>f.mkdirSync(out,{recursive:true}));
const [frames,extra,...list]=process.argv.slice(2);
const b=await chromium.launch({args:['--use-angle=metal','--enable-gpu','--ignore-gpu-blocklist']});
try{await Promise.all(list.map(async it=>{const [name,q]=it.split('::');const pg=await b.newPage({viewport:{width:1600,height:900},deviceScaleFactor:1});pg.on('pageerror',e=>console.log('ERR',e.message.slice(0,600)));pg.on('console',m=>{const t=m.text();if(/alps|rror|WARN/i.test(t))console.log(t.slice(0,700))});
await pg.addInitScript(clockScript);let fl=0,last=Date.now();pg.on('request',()=>{fl++;last=Date.now()});const st=()=>{fl--;last=Date.now()};pg.on('requestfinished',st);pg.on('requestfailed',st);
await pg.goto(`http://localhost:5231/?${q}&quality=high&drs=0&autopilot=1&ai=0&laps=3&seed=7&perfcheck=0&cine=0&hud=0&car=porsche-911-gt3-rs&${extra}`);
await pg.waitForFunction(()=>document.documentElement.dataset.ready==='1',undefined,{timeout:25000,polling:200});const t0=Date.now();while(Date.now()-t0<20000){await pg.waitForTimeout(300);if(fl<=0&&Date.now()-last>2000)break}
await pg.evaluate(()=>{window.__shots.reseed(12345);const g=window.__apexGame;if(g?.air)g.air.update=()=>{}});let done=0;for(const n of frames.split(',').map(Number)){const u=await pg.evaluate(k=>window.__shots.run(k),n-done);done=n;writeFileSync(out+`${name}-${n}.png`,Buffer.from(u.split(',')[1],'base64'))}
console.log('ok',name,await pg.evaluate(()=>{const i=window.__apexGame?.renderer?.info?.render;return i?`draws ${i.calls} tri ${(i.triangles/1e6).toFixed(2)}M`:''}));await pg.close()}))}finally{await b.close();}
