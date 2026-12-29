import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Plugin } from 'vite';

/**
 * 받는 자료의 주소에 그 파일 내용의 지문을 붙인다(`/assets/sky/day.webp?v=aB3_-9`) — 배포 빌드에서만.
 * 지문이 붙은 요청만 1년 캐시다(vercel.json `has: query v` — 배포 빌드의 끝에 scripts/build/cacheRules.mjs가 그 배포에 실린 지문으로 좁힌다): 다시 올 때 파일마다 「바뀌었나」를 되묻지 않고, 내용이 바뀐 파일은 주소가 바뀌어 저절로 새로 받는다.
 * 파일 이름은 그대로 둔다 — 이름을 바꾸면 배포 때 열려 있던 탭이 옛 이름을 불러 404를 받는다.
 *
 * - 게임과 랜딩의 코드: src/core/assetUrl.ts가 읽을 목록을 `import.meta.env.ASSET_PRINTS`로 넣는다.
 * - HTML 두 장: 적힌 주소마다 붙이고(printHtml), 로딩 사진을 고르는 인라인 스크립트에는 그 사진들의 지문을 채운다.
 * 바깥이 부르는 주소(링크 미리보기 그림 · 아이콘 · robots.txt · 구조화 데이터의 전체 주소)는 그대로다.
 */

/** 지문의 길이(글자마다 6비트): 바뀐 파일의 지문이 옛것과 우연히 같을 일이 없을 만큼(2의 36제곱분의 1). 목록이 게임 JS에 실리므로 짧게. */
const LENGTH = 6;
/** 지문을 붙이는 public의 폴더. */
const FOLDERS = ['assets', 'site'];

/** public 안의 경로 → 지문. */
type Prints = ReadonlyMap<string, string>;

export function publicPrints(dir: string): Map<string, string> {
  const out = new Map<string, string>();
  const walk = (folder: string): void => {
    for (const e of readdirSync(join(dir, folder), { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const path = `${folder}/${e.name}`;
      if (e.isDirectory()) walk(path);
      else if (!e.name.startsWith('.')) out.set(path, createHash('sha256').update(readFileSync(join(dir, path))).digest('base64url').slice(0, LENGTH));
    }
  };
  for (const folder of FOLDERS) if (existsSync(join(dir, folder))) walk(folder);
  return out;
}

/** 따옴표 · 빈칸 · 쉼표 사이에 적힌 주소만: 바깥에 알리는 전체 주소(https://…/site/…)는 걸리지 않는다. */
const ADDRESS = /(?<=["'\s,])\/((?:assets|site)\/[\w./-]+)(?=["'\s,])/g;

export function printHtml(html: string, prints: Prints): string {
  return html
    .replace(ADDRESS, (all, path: string) => {
      const print = prints.get(path);
      return print ? `${all}?v=${print}` : all;
    })
    .replace('/*@photo-prints*/', () => photoPrints(html, prints));
}

/** 인라인 스크립트가 이름을 골라 주소를 짓는 사진들(그 이름이 따옴표 안에 적혀 있다): `"sunset-lambo-960":"aB3_-9",…`. */
function photoPrints(html: string, prints: Prints): string {
  return [...prints]
    .map(([path, print]) => ({ photo: /^site\/((.+)-\d+)\.webp$/.exec(path), print }))
    .filter(({ photo }) => photo && html.includes(`'${photo[2]}'`))
    .map(({ photo, print }) => `${JSON.stringify(photo![1])}:${JSON.stringify(print)}`)
    .join();
}

export function assetPrints(): Plugin {
  let prints: Prints = new Map();
  return {
    name: 'asset-prints',
    apply: 'build',
    enforce: 'post',
    config(config) {
      prints = publicPrints(join(config.root ?? process.cwd(), 'public'));
      const assets = [...prints].filter(([path]) => path.startsWith('assets/')).map(([path, print]) => [path.slice('assets/'.length), print]);
      return { define: { 'import.meta.env.ASSET_PRINTS': JSON.stringify(Object.fromEntries(assets)) } };
    },
    // HTML은 다 만들어진 뒤에 고친다: Vite는 srcset의 주소를 자리표로 바꿔 두었다가 transformIndexHtml이 모두 끝난 뒤에 되돌린다.
    generateBundle(_options, bundle) {
      for (const file of Object.values(bundle)) if (file.type === 'asset' && file.fileName.endsWith('.html')) file.source = printHtml(String(file.source), prints);
    },
  };
}
