// swisstopo 지형·항공사진 받기(알프스 밸리 서킷). 받은 것은 .assets-cache/alps/에만 두고 커밋하지 않는다(© swisstopo — 이용 조건은 credits.json).
//   base:   산 전체(19 × 19km)의 높이 2m · 보이는 구역의 세 해 사진 2m
//   detail: 코스에서 크게 보이는 칸(work/view.json — alps.mjs의 view 단계가 쓴다)의 높이 0.5m · 세 해 사진 0.1m → 0.25m로 줄여 저장
// 실행: node scripts/assets/alps.mjs fetch-base | fetch-detail
import { existsSync } from 'node:fs';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import sharp from 'sharp';

export const DIR = '.assets-cache/alps';
const HOST = 'https://data.geo.admin.ch';
const COL = { photo: 'ch.swisstopo.swissimage-dop10', height: 'ch.swisstopo.swissalti3d', surface: 'ch.swisstopo.swisssurface3d-raster' };
/** 산의 색을 되찾을 때 견주는 세 해(없으면 옆 해로 대신한다). */
export const YEARS = [2018, 2021, 2024];
const YEAR_ALT = { 2018: [2018, 2017], 2021: [2021, 2020], 2024: [2024, 2023] };
/** 나무 높이를 재는 골짜기(표면 높이 0.5m). */
const SURFACE = { e0: 2645, e1: 2649, n0: 1163, n1: 1166 };
export const AREA = { e0: 2638, e1: 2656, n0: 1156, n1: 1174 };

/** 칸(km) → 자료별로 있는 해. */
export async function catalog() {
  const file = join(DIR, 'work/stac.json');
  if (existsSync(file)) return JSON.parse(await readFile(file, 'utf8'));
  const out = {};
  for (const [kind, col] of Object.entries(COL)) {
    const m = (out[kind] = {});
    let url = `${HOST}/api/stac/v0.9/collections/${col}/items?bbox=7.90,46.53,8.18,46.73&limit=100`;
    while (url) {
      const d = await (await fetch(url)).json();
      for (const f of d.features) {
        const r = /_(\d{4})_(\d+)-(\d+)/.exec(f.id);
        if (r) (m[`${r[2]}_${r[3]}`] ??= []).push(Number(r[1]));
      }
      url = d.links.find((l) => l.rel === 'next')?.href;
    }
  }
  await writeFile(file, JSON.stringify(out));
  return out;
}

const photoUrl = (y, t, res) => `${HOST}/${COL.photo}/swissimage-dop10_${y}_${t.replace('_', '-')}/swissimage-dop10_${y}_${t.replace('_', '-')}_${res}_2056.tif`;
const surfaceUrl = (y, t) => `${HOST}/${COL.surface}/swisssurface3d-raster_${y}_${t.replace('_', '-')}/swisssurface3d-raster_${y}_${t.replace('_', '-')}_0.5_2056_5728.tif`;
const heightUrl = (y, t, res) => `${HOST}/${COL.height}/swissalti3d_${y}_${t.replace('_', '-')}/swissalti3d_${y}_${t.replace('_', '-')}_${res}_2056_5728.tif`;

/** 일을 여러 개씩 나눠 한다. */
export async function pool(jobs, n, run) {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, jobs.length) }, async () => {
    while (i < jobs.length) await run(jobs[i++]);
  }));
}

async function get(url) {
  for (let k = 0; ; k++) {
    try {
      const r = await fetch(url);
      if (!r.ok) throw new Error(`${r.status} ${url}`);
      return Buffer.from(await r.arrayBuffer());
    } catch (e) {
      if (k === 3) throw e;
      await new Promise((ok) => setTimeout(ok, 1000 * (k + 1)));
    }
  }
}

async function save(file, buf) {
  await writeFile(`${file}.part`, buf);
  await rename(`${file}.part`, file);
}

export const files = {
  h2: (t) => join(DIR, `h2m/${t}.tif`),
  h05: (t) => join(DIR, `h05/${t}.tif`),
  surface: (t) => join(DIR, `s05/${t}.tif`),
  surfaceArea: () => ({ x0: SURFACE.e0, x1: SURFACE.e1 + 1, z0: 0, z1: SURFACE.n1 - SURFACE.n0 + 1 }),
  surfaceTiles: () => {
    const out = [];
    for (let e = SURFACE.e0; e <= SURFACE.e1; e++) for (let n = SURFACE.n0; n <= SURFACE.n1; n++) out.push({ tile: `${e}_${n}`, i: e - SURFACE.e0, j: SURFACE.n1 - n });
    return out;
  },
  p2: (y, t) => join(DIR, `p2m/${y}_${t}.tif`),
  p025: (y, t) => join(DIR, `p025/${y}_${t}.jpg`),
};

async function run(jobs, parallel, label) {
  const todo = jobs.filter((j) => !existsSync(j.file));
  console.log(`${label}: ${jobs.length}개 중 ${todo.length}개 받기`);
  let done = 0;
  const failed = [];
  const t0 = Date.now();
  await pool(todo, parallel, async (j) => {
    try {
      const buf = await get(j.url);
      await save(j.file, j.convert ? await j.convert(buf) : buf);
    } catch (e) {
      failed.push(`${j.file}: ${e.message}`);
    }
    if (++done % 10 === 0) console.log(`  ${label} ${done}/${todo.length} · ${((Date.now() - t0) / 1000).toFixed(0)}s`);
  });
  if (failed.length > 0) throw new Error(`못 받은 것 ${failed.length}개\n${failed.join('\n')}`);
}

const yearOf = (years, want) => YEAR_ALT[want].find((y) => years?.includes(y));

export async function fetchBase() {
  await Promise.all(['work', 'h2m', 'p2m', 's05'].map((d) => mkdir(join(DIR, d), { recursive: true })));
  const cat = await catalog();
  const jobs = [];
  for (let e = AREA.e0; e <= AREA.e1; e++) {
    for (let n = AREA.n0; n <= AREA.n1; n++) {
      const t = `${e}_${n}`;
      jobs.push({ file: files.h2(t), url: heightUrl(Math.max(...cat.height[t]), t, 2) });
      for (const y of YEARS) {
        const have = yearOf(cat.photo[t], y);
        if (have) jobs.push({ file: files.p2(y, t), url: photoUrl(have, t, 2) });
      }
    }
  }
  for (const { tile: t } of files.surfaceTiles()) jobs.push({ file: files.surface(t), url: surfaceUrl(Math.max(...cat.surface[t]), t) });
  await run(jobs, 16, '산 전체 2m · 골짜기 표면');
}

/** tiles: [{ tile, photo }] — 높이 0.5m는 모두, 사진 0.1m는 photo인 칸만. */
export async function fetchDetail(tiles) {
  await Promise.all(['h05', 'p025'].map((d) => mkdir(join(DIR, d), { recursive: true })));
  const cat = await catalog();
  const small = (buf) => sharp(buf, { limitInputPixels: false }).removeAlpha().resize(4000, 4000, { kernel: 'lanczos3' }).jpeg({ quality: 96, chromaSubsampling: '4:4:4' }).toBuffer();
  const h = tiles.map(({ tile: t }) => ({ file: files.h05(t), url: heightUrl(Math.max(...cat.height[t]), t, 0.5) }));
  const p = tiles.filter((t) => t.photo).flatMap(({ tile: t }) => YEARS.map((y) => {
    const have = yearOf(cat.photo[t], y);
    return have && { file: files.p025(y, t), url: photoUrl(have, t, 0.1), convert: small };
  })).filter(Boolean);
  await run(h, 8, '높이 0.5m');
  await run(p, 8, '사진 0.1m → 0.25m');
}
