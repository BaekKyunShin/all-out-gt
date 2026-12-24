// Sketchfab 모델 받기(토큰: .env.local의 SKETCHFAB_TOKEN). 원본은 .assets-cache/sketchfab/<key>/, 출처는 credits.json.
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { CACHE, addCredit, download, ensureDir, getJson, localEnv } from './lib.mjs';

/** 받아서 GLB(또는 scene.gltf) 경로를 돌려준다. 이미 받았으면 그대로. */
export async function sketchfabModel(key, uid) {
  const dir = ensureDir(join(CACHE, 'sketchfab', key));
  const found = () => readdirSync(dir).map((f) => join(dir, f)).find((f) => /\.gl(b|tf)$/.test(f));
  const info = await getJson(`https://api.sketchfab.com/v3/models/${uid}`);
  addCredit({ key: `model-${key}`, title: info.name, authors: [info.user?.displayName ?? info.user?.username ?? 'unknown'], source: info.viewerUrl ?? `https://sketchfab.com/3d-models/${uid}`, license: info.license?.label ?? 'unknown' });
  if (found()) return found();
  const token = localEnv('SKETCHFAB_TOKEN');
  if (!token) throw new Error('SKETCHFAB_TOKEN이 없습니다(.env.local).');
  const dl = await getJson(`https://api.sketchfab.com/v3/models/${uid}/download`, { Authorization: `Token ${token}` });
  if (dl.glb?.url) await download(dl.glb.url, join(dir, 'model.glb'));
  else {
    const zip = await download(dl.gltf.url, join(CACHE, 'sketchfab', `${key}.zip`));
    execFileSync('unzip', ['-q', '-o', zip, '-d', dir]);
  }
  if (!found() || !existsSync(found())) throw new Error(`${key}: 모델 파일이 없다`);
  return found();
}
