// @vitest-environment happy-dom
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { bootPhoto } from '../src/ui/bootPhotoTestKit';
import { printHtml, publicPrints } from './assetPrints';

const PUBLIC = 'public';
const read = (file: string): string => readFileSync(file, 'utf8');
const parse = (html: string): Document => new DOMParser().parseFromString(html, 'text/html');

const made: string[] = [];
afterAll(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});
/** 임시 public 폴더(파일 → 내용). */
function folder(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), 'prints-'));
  made.push(dir);
  for (const [name, body] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), body);
  }
  return dir;
}

describe('파일 내용의 지문', () => {
  it('내용이 같으면 같고, 한 글자만 달라도 다르다. 이름과는 상관없다', () => {
    const p = publicPrints(folder({ 'assets/a.bin': '산', 'assets/deep/b.bin': '산', 'assets/c.bin': '산.' }));
    expect(p.get('assets/a.bin')).toBe(p.get('assets/deep/b.bin'));
    expect(p.get('assets/a.bin')).not.toBe(p.get('assets/c.bin'));
    // 주소와 srcset에 그대로 적을 수 있는 글자만(쉼표 · 빈칸이 없다)
    for (const v of p.values()) expect(v).toMatch(/^[\w-]{6}$/);
  });

  it('게임과 랜딩이 받는 폴더(assets · site)만 — 바깥이 부르는 주소(링크 미리보기 그림 · 아이콘 · robots.txt)는 그대로다', () => {
    const p = publicPrints(folder({ 'assets/a.bin': '1', 'site/b.webp': '2', 'og.jpg': '3', 'favicon.ico': '4', 'robots.txt': '5', 'dev-assets/x.glb': '6' }));
    expect([...p.keys()].sort()).toEqual(['assets/a.bin', 'site/b.webp']);
  });
});

describe('HTML의 주소에 지문 붙이기', () => {
  const prints = new Map([
    ['assets/brand/logo.svg', 'LOGO12'],
    ['site/x-960.webp', 'AAAA11'],
    ['site/x-1920.webp', 'BBBB22'],
  ]);

  it('src · href · srcset · data-srcset의 파일마다', () => {
    expect(printHtml('<img src="/site/x-1920.webp" srcset="/site/x-960.webp 960w, /site/x-1920.webp 1920w">', prints)).toBe(
      '<img src="/site/x-1920.webp?v=BBBB22" srcset="/site/x-960.webp?v=AAAA11 960w, /site/x-1920.webp?v=BBBB22 1920w">',
    );
    expect(printHtml('<link rel="preload" href="/assets/brand/logo.svg"><img data-srcset="/site/x-960.webp 960w,/site/x-1920.webp 1920w">', prints)).toBe(
      '<link rel="preload" href="/assets/brand/logo.svg?v=LOGO12"><img data-srcset="/site/x-960.webp?v=AAAA11 960w,/site/x-1920.webp?v=BBBB22 1920w">',
    );
  });

  it('바깥에 알리는 전체 주소 · 이름에 해시가 붙은 파일 · 모르는 파일은 그대로', () => {
    for (const same of ['<meta content="https://alloutgt.com/site/x-960.webp">', '<script src="/assets/game-AbCd1234.js"></script>', '<img src="/site/y-960.webp">', "'/site/' + name"]) {
      expect(printHtml(same, prints)).toBe(same);
    }
  });
});

describe('진짜 두 쪽(index.html · site/index.html)', () => {
  const prints = publicPrints(PUBLIC);
  const game = printHtml(read('index.html'), prints);
  const site = printHtml(read('site/index.html'), prints);
  /** 쪽이 부르는 public의 파일(지문이 붙었든 아니든): [경로, 지문]. */
  const calls = (html: string): [string, string | undefined][] =>
    [...html.matchAll(/(?<=["'\s,])\/((?:assets|site)\/[\w./-]+)(?:\?v=([\w-]+))?(?=["'\s,])/g)].map((m) => [m[1]!, m[2]] as [string, string | undefined]).filter(([path]) => existsSync(join(PUBLIC, path)));

  it('부르는 파일마다 제 지문이 붙는다', () => {
    expect(calls(site).length).toBeGreaterThan(60);
    expect(calls(game).length).toBeGreaterThan(1);
    for (const html of [game, site]) for (const [path, print] of calls(html)) expect(print, path).toBe(prints.get(path));
  });

  it('게임 로딩 사진은 랜딩이 받아 둔 것과 주소까지 같다(다르면 같은 사진을 두 번 받는다)', () => {
    const slides = [...parse(site).querySelectorAll('.slide__img')];
    expect(slides).toHaveLength(3);
    for (const slide of slides) {
      const srcset = slide.getAttribute('srcset') ?? slide.getAttribute('data-srcset')!;
      const name = /\/site\/([\w-]+)-\d+\.webp/.exec(srcset)![1]!;
      const boot = bootPhoto(parse(game), name);
      expect(boot.name).toBe(name);
      expect(srcset.match(/\?v=[\w-]+ \d+w/g)).toHaveLength(5);
      expect(boot.img.srcset).toBe(srcset);
      expect(boot.preload.imagesrcset).toBe(srcset);
      expect(srcset).toContain(`${boot.img.src} 1920w`);
    }
  });

  it('개발 서버처럼 채우지 않아도 돈다(지문 없이)', () => {
    const boot = bootPhoto(parse(read('index.html')), null);
    expect(boot.img.srcset).toMatch(/^\/site\/sunset-lambo-960\.webp 960w, /);
    expect(boot.img.src).toBe('/site/sunset-lambo-1920.webp');
  });
});
