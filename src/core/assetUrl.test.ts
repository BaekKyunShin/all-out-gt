import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { assetUrl, withPrint } from './assetUrl';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

describe('받는 자료의 주소', () => {
  it('배포 빌드: 그 파일의 지문을 붙인다', () => {
    const prints = { 'sky/day.webp': 'aB3_-9' };
    expect(withPrint('assets/sky/day.webp', prints)).toBe('/assets/sky/day.webp?v=aB3_-9');
  });

  it('지문을 모르는 파일은 그대로(개발 서버와 시험에는 지문이 하나도 없다)', () => {
    expect(withPrint('assets/sky/new.webp', { 'sky/day.webp': 'aB3_-9' })).toBe('/assets/sky/new.webp');
    expect(assetUrl('assets/sky/day.webp')).toBe('/assets/sky/day.webp');
  });
});

/** 주소를 짓는 곳. */
const HOME = 'src/core/assetUrl.ts';
/** 빌드할 때 Node에서만 도는 파일(브라우저에 실리지 않는다). */
const BUILD_ONLY = new Set(['site/plugin.ts', 'site/assetPrints.ts']);
/** 파일의 자리를 따로 적어 두고 assetUrl에 넘기는 곳(Node 스크립트와 시험도 읽거나, 화면에 그 자리를 알려 준다). */
const PATH_ONLY = new Set(['src/core/brand/logo.ts', 'src/data/carFiles.ts', 'src/data/credits.ts']);

function files(dir: string, ext: RegExp): string[] {
  return readdirSync(join(ROOT, dir), { withFileTypes: true }).flatMap((e) => {
    const path = join(dir, e.name);
    if (e.isDirectory()) return files(path, ext);
    return ext.test(e.name) && !/\.test\.ts$|TestKit\.ts$/.test(e.name) ? [relative(ROOT, join(ROOT, path))] : [];
  });
}

/** 옛 방식으로 지은 주소: 손으로 붙인 기준 경로, 글자로 적은 `/assets/…` · `/site/…`, assetUrl을 거치지 않은 `assets/…`. */
function rawAddresses(code: string, file: string): string[] {
  const sf = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const out: string[] = [];
  const flag = (n: ts.Node, what: string): void => void out.push(`${file}:${sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1}  ${what}`);
  /** `assetUrl(…)`의 인자 안인가. */
  const wrapped = (n: ts.Node): boolean => {
    for (let p = n.parent; p; p = p.parent) if (ts.isCallExpression(p)) return ts.isIdentifier(p.expression) && p.expression.text === 'assetUrl';
    return false;
  };
  const text = (n: ts.Node, s: string): void => {
    if (/^\/(assets|site)\/./.test(s)) flag(n, `글자로 적은 주소 ${s}`);
    else if (/^assets\//.test(s) && !wrapped(n) && !PATH_ONLY.has(file)) flag(n, `assetUrl을 거치지 않은 ${s}`);
  };
  const visit = (n: ts.Node): void => {
    if (ts.isPropertyAccessExpression(n) && n.name.text === 'BASE_URL') flag(n, '손으로 붙인 BASE_URL');
    else if (ts.isStringLiteralLike(n)) text(n, n.text);
    else if (ts.isTemplateExpression(n)) {
      // 앞에 무엇을 끼워도(`${base}assets/…`) 잡는다.
      text(n, n.head.text);
      for (const span of n.templateSpans) if (/^\/?(assets|site)\/./.test(span.literal.text)) flag(n, `글자로 적은 주소 …${span.literal.text}`);
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return out;
}

describe('주소는 한 곳에서만 짓는다 — 같은 파일을 두 주소로 부르면 두 번 받고, 지문이 없으면 다시 올 때마다 되묻는다', () => {
  it('지킴이 옛 방식을 알아본다', () => {
    const found = (code: string): number => rawAddresses(code, 'x.ts').length;
    expect(found("fetch('/assets/sky/day.webp')")).toBe(1);
    expect(found('fetch(`/assets/sky/${key}.webp`)')).toBe(1);
    expect(found('fetch(`${import.meta.env.BASE_URL}assets/sky/${key}.webp`)')).toBe(2);
    expect(found("const base = import.meta.env.BASE_URL; load(base + 'assets/a.jpg')")).toBe(2);
    expect(found("img.src = '/site/sunset-lambo-960.webp'")).toBe(1);
    expect(found("fetch(assetUrl('assets/sky/day.webp'))")).toBe(0);
    expect(found('assetUrl(`assets/sky/${key}.webp`)')).toBe(0);
    // 쪽의 주소와 개발 확인용 모델(배포하지 않는다)
    expect(found("const home = '/site/'; const dev = '/dev-assets/ferrari.opt.glb'")).toBe(0);
  });

  it('src · site의 코드', () => {
    const list = [...files('src', /\.ts$/), ...files('site', /\.ts$/)].filter((f) => f !== HOME && !BUILD_ONLY.has(f));
    expect(list.length).toBeGreaterThan(200);
    expect(list.flatMap((f) => rawAddresses(readFileSync(join(ROOT, f), 'utf8'), f))).toEqual([]);
  });

  it('스타일: 그림을 public의 주소로 부르지 않는다(지문을 붙일 길이 없다 — 필요하면 상대 경로로 적어 빌드가 이름에 해시를 붙이게 한다)', () => {
    const list = [...files('src', /\.css$/), ...files('site', /\.css$/)];
    expect(list.length).toBeGreaterThan(5);
    const raw = list.flatMap((f) => [...readFileSync(join(ROOT, f), 'utf8').matchAll(/url\(\s*['"]?(\/(?:assets|site)\/[^)'"]+)/g)].map((m) => `${f}  ${m[1]}`));
    expect(raw).toEqual([]);
  });
});
