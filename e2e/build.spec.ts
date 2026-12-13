import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import sharp from 'sharp';

test('배포 빌드에는 개발 확인용 모델이 없고 에셋 출처 목록은 있다', async ({ request }) => {
  // public/dev-assets(라이선스 확인 안 된 모델)는 빌드 결과물에 실리면 안 된다(vite.config.ts의 drop-dev-assets).
  expect(existsSync('dist/dev-assets')).toBe(false);
  // 게임 안 크레딧 화면이 읽는 파일.
  const res = await request.get('/assets/credits.json');
  expect(res.ok()).toBe(true);
  const items = (await res.json()) as unknown[];
  expect(items.length).toBeGreaterThan(0);
});

test('배포 빌드에는 성능 실험실(src/app/perfLab)이 없다', () => {
  // 측정 빌드(vite build --mode perf)에만 들어간다. Game.start의 import.meta.env 분기가 배포 빌드에서 통째로 빠져야 한다.
  const js = readdirSync('dist/assets').filter((f) => f.endsWith('.js'));
  expect(js.length).toBeGreaterThan(0);
  expect(js.some((f) => f.startsWith('perfLab'))).toBe(false);
  for (const f of js) expect(readFileSync(`dist/assets/${f}`, 'utf8')).not.toContain('__apexLab');
});

test('배포 빌드(브라우저 쪽)에는 서버 코드가 없다(server/ · DB 드라이버 · 비밀번호 변환)', () => {
  // 서버 코드는 Vercel 함수(api/)로만 간다. src가 server/를 가져오지 않는 것은 server/boundary.test.ts가 보고, 여기서는 결과물을 직접 본다.
  // 새어 들어오면 압축한 뒤에도 남는 글자: Neon 드라이버('pkg:npm/%40neondatabase/serverless@…') · PGlite('/pglite' 경로) ·
  // 비밀번호 변환 저장값 머리('scrypt') · players 표의 열 이름(pass_hash) · 개발 서버 소금(dev-only-salt) · 배포 설정 오류 문장(LIMIT_SALT).
  const files = readdirSync('dist', { recursive: true, encoding: 'utf8' }).filter((f) => /\.(m?js|html)$/.test(f));
  expect(files.some((f) => f.endsWith('.js'))).toBe(true);
  for (const f of files) {
    const text = readFileSync(`dist/${f}`, 'utf8');
    for (const leak of ['neondatabase', '/pglite', 'scrypt', 'pass_hash', 'dev-only-salt', 'LIMIT_SALT']) expect(text, `${f}: ${leak}`).not.toContain(leak);
  }
});

test('링크 미리보기(OG): 제목·설명·이미지 태그가 있고, 이미지는 공개 주소의 절대 경로 + 1200×630 파일', async () => {
  // 카카오톡·슬랙 등은 페이지를 실행하지 않고 HTML의 meta만 읽는다. 이미지 주소는 반드시 https로 시작하는 전체 주소.
  const html = readFileSync('dist/index.html', 'utf8');
  const meta = (attr: string, key: string): string | undefined => new RegExp(`<meta ${attr}="${key}" content="([^"]+)"`).exec(html)?.[1];
  expect(/<title>([^<]+)<\/title>/.exec(html)?.[1]).toBe('ALL OUT GT');
  expect(meta('property', 'og:site_name')).toBe('ALL OUT GT');
  expect(meta('property', 'og:title')).toBe('ALL OUT GT');
  expect(meta('property', 'og:image:alt')).toContain('ALL OUT GT 로고');
  // 카카오톡 카드는 설명을 한 줄(맥 카드에서 「설치 없이 PC 브라우저에서 바로. 실사 슈퍼」 폭)에서 말줄임표로 자른다.
  // 공유 설명은 폰 카드에서도 한 줄에 들게 20자 이내로, 설치 없음·PC·실사 레이싱을 다 담는다. 검색용 설명은 길게 따로.
  const share = meta('property', 'og:description')!;
  for (const word of ['설치 없이', 'PC', '실사 레이싱']) expect(share).toContain(word);
  expect([...share].length).toBeLessThanOrEqual(20);
  expect(meta('name', 'description')).toContain('PC 브라우저');
  expect(meta('property', 'og:type')).toBe('website');
  expect(meta('property', 'og:url')).toBe('https://all-out-gt.vercel.app/');
  expect(meta('name', 'twitter:card')).toBe('summary_large_image');
  const image = meta('property', 'og:image');
  expect(image).toMatch(/^https:\/\/all-out-gt\.vercel\.app\/.+\.jpg$/);
  const file = `dist${new URL(image!).pathname}`;
  expect(existsSync(file)).toBe(true);
  const { width, height } = await sharp(file).metadata();
  expect([width, height]).toEqual([1200, 630]);
  expect([meta('property', 'og:image:width'), meta('property', 'og:image:height')]).toEqual(['1200', '630']);
});

test('탭·홈 화면 아이콘과 로고: index.html이 가리키는 파일이 빌드에 다 있다', () => {
  const html = readFileSync('dist/index.html', 'utf8');
  const links = [...html.matchAll(/<link rel="([^"]+)" href="([^"]+)"[^>]*>/g)].map((m) => ({ rel: m[1]!, href: m[2]! }));
  const hrefs = (rel: string): string[] => links.filter((l) => l.rel === rel).map((l) => l.href);
  expect(hrefs('icon')).toEqual(expect.arrayContaining(['/favicon.ico', '/favicon.svg', '/icon-192.png']));
  expect(hrefs('apple-touch-icon')).toEqual(['/apple-touch-icon.png']);
  expect(hrefs('preload')).toContain('/assets/brand/logo.svg');
  for (const { href } of links.filter((l) => ['icon', 'apple-touch-icon', 'preload'].includes(l.rel))) expect(existsSync(`dist${href}`)).toBe(true);
});

test('옛 공개 주소(apex-overdrive-five.vercel.app)는 경로·쿼리를 그대로 새 주소로 영구 이동한다(vercel.json)', () => {
  const cfg = JSON.parse(readFileSync('vercel.json', 'utf8')) as { redirects: { source: string; has: { type: string; value: string }[]; destination: string; permanent: boolean }[] };
  const host = cfg.redirects.find((r) => r.has.some((h) => h.type === 'host' && new RegExp(`^${h.value}$`).test('apex-overdrive-five.vercel.app')));
  expect(host).toBeDefined();
  // 첫 화면(/)까지 모든 경로가 걸려야 한다('/:path*'는 '/'와 맞지 않아 첫 화면만 옛 주소에 남았다).
  const source = new RegExp(`^${host!.source}$`);
  for (const path of ['/', '/og-all-out-gt.jpg', '/assets/brand/logo.svg']) expect(source.test(path), path).toBe(true);
  expect(host!.destination).toBe('https://all-out-gt.vercel.app/$1');
  expect(host!.permanent).toBe(true);
  // 새 주소 자신은 이 규칙에 걸리지 않는다(돌고 도는 이동 방지).
  expect(host!.has.some((h) => new RegExp(`^${h.value}$`).test('all-out-gt.vercel.app'))).toBe(false);
});
