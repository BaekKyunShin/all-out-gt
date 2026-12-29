import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { build, type Rolldown } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { assetPrints, publicPrints } from './assetPrints';

/** 아주 작은 프로젝트를 진짜로 빌드해 본다: Vite가 HTML의 주소를 다루는 차례에 따라 지문이 빠지는 자리가 있다(srcset). */
describe('빌드한 결과', () => {
  const root = mkdtempSync(join(tmpdir(), 'prints-build-'));
  const put = (name: string, body: string): void => {
    mkdirSync(dirname(join(root, name)), { recursive: true });
    writeFileSync(join(root, name), body);
  };
  let html = '';
  let js = '';
  beforeAll(async () => {
    put('public/site/x-960.webp', '작은 사진');
    put('public/site/x-1920.webp', '큰 사진');
    put('public/assets/sky/day.webp', '하늘');
    put('main.js', "document.title = JSON.stringify(import.meta.env.ASSET_PRINTS['sky/day.webp']);");
    put(
      'index.html',
      `<!doctype html><html><head>
        <link rel="preload" as="image" imagesrcset="/site/x-960.webp 960w, /site/x-1920.webp 1920w">
        <script>var name = 'x'; var prints = {/*@photo-prints*/};</script>
      </head><body>
        <img src="/site/x-1920.webp" srcset="/site/x-960.webp 960w, /site/x-1920.webp 1920w">
        <img data-src="/site/x-1920.webp" data-srcset="/site/x-960.webp 960w, /site/x-1920.webp 1920w">
        <script type="module" src="/main.js"></script>
      </body></html>`,
    );
    const { output } = (await build({ root, configFile: false, logLevel: 'silent', build: { write: false }, plugins: [assetPrints()] })) as Rolldown.RolldownOutput;
    html = String(output.find((o): o is Rolldown.OutputAsset => o.type === 'asset' && o.fileName === 'index.html')!.source);
    js = output.filter((o): o is Rolldown.OutputChunk => o.type === 'chunk').map((o) => o.code).join('\n');
  });
  afterAll(() => rmSync(root, { recursive: true, force: true }));

  it('HTML: src · srcset · imagesrcset · data-srcset의 모든 주소와 인라인 스크립트', () => {
    const prints = publicPrints(join(root, 'public'));
    const [small, big] = [prints.get('site/x-960.webp')!, prints.get('site/x-1920.webp')!];
    expect(html.match(/\/site\/x-960\.webp/g)).toHaveLength(3);
    expect(html.match(/\/site\/x-1920\.webp/g)).toHaveLength(5);
    expect(html.split(`/site/x-960.webp?v=${small}`)).toHaveLength(4);
    expect(html.split(`/site/x-1920.webp?v=${big}`)).toHaveLength(6);
    expect(html).toContain(`var prints = {"x-1920":"${big}","x-960":"${small}"};`);
  });

  it('코드: 게임이 읽을 목록(assets 폴더만 — 랜딩 사진의 주소는 HTML에 적혀 있다)', () => {
    expect(js).toContain(publicPrints(join(root, 'public')).get('assets/sky/day.webp'));
    expect(js).not.toContain('x-960');
  });
});
