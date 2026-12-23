// 에셋 내려받기·출처 기록 공용 도구. 원본은 .assets-cache/(git 제외)에, 게임용 결과물은 public/assets/에 둔다.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const CACHE = join(ROOT, '.assets-cache');
export const OUT = join(ROOT, 'public', 'assets');
const CREDITS = join(OUT, 'credits.json');

/**
 * 배포용 텍스처 화질(2026-12-20 다시 압축 — docs/plans/2026-12-20-boot-loading-screen.md 「4차」).
 * 느린 망에서 첫 화면 전에 받는 양을 줄이려고 법선·ORM을 85로 낮췄다. 아스팔트 색은 잡음 같은 결이라 80에서도
 * 눈에 띄는 차이가 적고, 나머지 색은 다시 구워도 거의 줄지 않아 그대로 86이다.
 */
export const DELIVERY_Q = { color: 86, asphaltColor: 80, normal: 85, orm: 85, emit: 85, treesColor: 80 };

/**
 * 배포용 JPEG 옵션. 기준선(baseline) JPEG에 trellis 양자화·허프만 최적화를 켠다 — 같은 화질에서 약 14% 작고 풀기 시간은 같다.
 * sharp의 `mozjpeg: true`는 점진(progressive) JPEG을 강제해 브라우저 풀기가 약 1.7배 느려지므로 쓰지 않는다
 * (텍스처는 주 스레드에서 풀린다 — 빠른 망에서는 바이트보다 CPU가 첫 화면을 막는다).
 */
export function jpegOut(quality, chromaSubsampling = '4:2:0') {
  return { quality, chromaSubsampling, trellisQuantisation: true, overshootDeringing: true, optimiseCoding: true, progressive: false };
}

export function ensureDir(path) {
  mkdirSync(path, { recursive: true });
  return path;
}

/** URL을 캐시에 내려받는다(이미 있으면 그대로). 실패하면 3번까지 다시 시도. */
export async function download(url, file, headers = {}) {
  if (existsSync(file)) return file;
  ensureDir(dirname(file));
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(url, { headers });
      if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
      writeFileSync(file, Buffer.from(await res.arrayBuffer()));
      return file;
    } catch (e) {
      if (attempt >= 3) throw new Error(`download failed: ${url}: ${e.message}`);
      await new Promise((r) => setTimeout(r, 1500 * attempt));
    }
  }
}

export async function getJson(url, headers = {}) {
  const res = await fetch(url, { headers });
  if (!res.ok) throw new Error(`${res.status} ${res.statusText}: ${url}`);
  return res.json();
}

/** 크레딧 목록에 항목을 넣거나 갱신한다(key 기준). */
export function addCredit(entry) {
  ensureDir(OUT);
  const list = existsSync(CREDITS) ? JSON.parse(readFileSync(CREDITS, 'utf8')) : [];
  const i = list.findIndex((e) => e.key === entry.key);
  if (i >= 0) list[i] = entry;
  else list.push(entry);
  list.sort((a, b) => a.key.localeCompare(b.key));
  writeFileSync(CREDITS, JSON.stringify(list, null, 2) + '\n');
}

/** .env.local의 KEY=값을 읽는다(없으면 undefined). */
export function localEnv(key) {
  const file = join(ROOT, '.env.local');
  if (!existsSync(file)) return process.env[key];
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && m[1] === key) return m[2].replace(/^['"]|['"]$/g, '');
  }
  return process.env[key];
}

/** Poly Haven 에셋의 저자 이름들. */
export async function polyHavenAuthors(id) {
  const info = await getJson(`https://api.polyhaven.com/info/${id}`);
  return Object.keys(info.authors ?? {});
}

/** Poly Haven 모델(glTF + 딸린 파일)을 받아 둔 폴더. */
export async function polyHavenModel(id, res = '1k') {
  const files = await getJson(`https://api.polyhaven.com/files/${id}`);
  const e = files.gltf?.[res]?.gltf;
  if (!e) throw new Error(`${id}: gltf ${res} 없음`);
  const dir = join(CACHE, 'polyhaven', 'models', id, res);
  await download(e.url, join(dir, `${id}.gltf`));
  for (const [rel, v] of Object.entries(e.include ?? {})) await download(v.url, join(dir, rel));
  return dir;
}
