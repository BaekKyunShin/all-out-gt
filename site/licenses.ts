import { existsSync, readFileSync } from 'node:fs';
import { readFile, rm, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import type { Plugin } from 'vite';

/**
 * 오픈소스(라이브러리와 글꼴) 라이선스 한 장(/licenses.txt — 「에셋 출처·라이선스」 창에서 연다). 누를 때만 받는다.
 * 묶음에 든 패키지는 Vite가 모으고(vite.config.ts build.license), 여기서 두 가지를 채운다: 패키지에 글이 없는 것, Vite가 모르는 것(아래 MORE).
 * 채우는 글은 site/licenses/에 있다 — 만든 곳이 낸 그대로다.
 */
export interface LicenseEntry {
  name: string;
  version?: string;
  identifier?: string;
  text?: string;
}

/** vite.config.ts의 build.license가 이 이름으로 낸다. 한 장을 만들고 나면 지운다. */
export const COLLECTED = 'licenses.json';

/** 묶음에 들었지만 제 패키지로 오지 않은 것: three 안에 복사돼 든 두 라이브러리와 직접 내는 글꼴(site/fonts). */
const MORE: readonly LicenseEntry[] = [
  { name: 'fflate', version: '0.8.2', identifier: 'MIT' },
  { name: 'meshoptimizer', version: '1.1', identifier: 'MIT' },
  { name: 'nanum-square-neo', identifier: 'OFL-1.1' },
  { name: 'zalando-sans-expanded', identifier: 'OFL-1.1' },
];

function textOf(e: LicenseEntry): string {
  if (e.text) return e.text;
  const file = resolve(import.meta.dirname, 'licenses', `${e.name}.txt`);
  if (!existsSync(file)) throw new Error(`라이선스 글이 없다: ${e.name} — 만든 곳의 글을 site/licenses/${e.name}.txt로 둔다`);
  return readFileSync(file, 'utf8').trim();
}

export function renderLicenses(collected: readonly LicenseEntry[]): string {
  const line = '='.repeat(80);
  const parts = [...collected, ...MORE].map((e) => `${line}\n${[e.name, e.version, e.identifier && `(${e.identifier})`].filter(Boolean).join(' ')}\n${line}\n\n${textOf(e)}\n`);
  // 맨 앞의 표시(BOM)로 브라우저가 늘 UTF-8로 읽는다(글자 파일에 문자 집합을 알리지 않는 서버도 있다)
  return `\ufeffALL OUT GT가 쓰는 오픈소스 라이선스(라이브러리와 글꼴)\n\n${parts.join('\n')}`;
}

export function licenseSheet(): Plugin {
  let outDir = '';
  return {
    name: 'license-sheet',
    apply: 'build',
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir);
    },
    async writeBundle() {
      const collected = resolve(outDir, COLLECTED);
      await writeFile(resolve(outDir, 'licenses.txt'), renderLicenses(JSON.parse(await readFile(collected, 'utf8')) as LicenseEntry[]));
      await rm(collected);
    },
  };
}
