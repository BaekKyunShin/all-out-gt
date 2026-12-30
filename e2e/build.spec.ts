import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import sharp from 'sharp';
import { runnerImport } from 'vite';
import { publicPrints } from '../site/assetPrints';
import { NEWS, NEWS_MAX } from '../site/news';
import type * as TrackLen from '../site/tracklen';

test('배포 빌드에는 개발 확인용 모델이 없고 에셋 출처 목록은 있다', async ({ request }) => {
  // public/dev-assets(라이선스 확인 안 된 모델)는 빌드 결과물에 실리면 안 된다(vite.config.ts의 drop-dev-assets).
  expect(existsSync('dist/dev-assets')).toBe(false);
  // 게임 안 크레딧 화면이 읽는 파일.
  const res = await request.get('/assets/credits.json');
  expect(res.ok()).toBe(true);
  const items = (await res.json()) as unknown[];
  expect(items.length).toBeGreaterThan(0);
});

test('라이브러리와 글꼴의 라이선스 한 장(licenses.txt): 묶음에 든 패키지가 다 있고, 출처 창에서 누를 때만 받는다', async ({ page }) => {
  const sheet = readFileSync('dist/licenses.txt', 'utf8');
  expect(existsSync('dist/licenses.json')).toBe(false);
  // 브라우저로 나가는 의존성은 모두(DB 드라이버는 서버에만 있다)
  const { dependencies } = JSON.parse(readFileSync('package.json', 'utf8')) as { dependencies: Record<string, string> };
  for (const [name, version] of Object.entries(dependencies).filter(([n]) => n !== '@neondatabase/serverless')) expect(sheet).toContain(`${name} ${version} (`);
  for (const says of ['three.js authors', 'GreenSock', 'NAVER Corporation', 'Arjun Barrett', 'SIL OPEN FONT LICENSE']) expect(sheet).toContain(says);
  const asked: string[] = [];
  page.context().on('request', (r) => asked.push(new URL(r.url()).pathname));
  await page.goto('/#info-credits');
  const link = page.getByRole('dialog', { name: '에셋 출처·라이선스' }).getByRole('link', { name: '오픈소스 라이선스' });
  await expect(link).toBeInViewport({ ratio: 1 });
  await page.waitForLoadState('load');
  expect(asked).not.toContain('/licenses.txt');
  const opened = page.waitForEvent('popup');
  await link.click();
  await expect((await opened).locator('body')).toContainText('ALL OUT GT가 쓰는 오픈소스 라이선스');
});

test('배포 빌드에는 성능 실험실(src/app/perfLab)이 없다', () => {
  // 측정 빌드(vite build --mode perf)에만 들어간다. Game.start의 import.meta.env 분기가 배포 빌드에서 통째로 빠져야 한다.
  const js = readdirSync('dist/assets').filter((f) => f.endsWith('.js'));
  expect(js.length).toBeGreaterThan(0);
  expect(js.some((f) => f.startsWith('perfLab'))).toBe(false);
  for (const f of js) expect(readFileSync(`dist/assets/${f}`, 'utf8')).not.toContain('__apexLab');
});

test('배포 빌드에는 버그 제보를 받을 주소(Formspree 폼)가 들어 있다', () => {
  // VITE_BUG_FORM_ENDPOINT는 빌드할 때 박힌다(.env.production). 빠지면 랜딩 폼이 「곧 열려요」로 닫힌 채 나간다.
  const js = readdirSync('dist/assets').filter((f) => f.endsWith('.js'));
  expect(js.some((f) => /https:\/\/formspree\.io\/f\/[A-Za-z0-9]+/.test(readFileSync(`dist/assets/${f}`, 'utf8')))).toBe(true);
});

test('배포 빌드(브라우저 쪽)에는 서버 코드가 없다(server/ · DB 드라이버 · 비밀번호 변환)', () => {
  // 서버 코드는 Vercel 함수(api/)로만 간다. dist 전체(랜딩·게임 play/·assets/)를 본다. src가 server/를 가져오지 않는 것은 server/boundary.test.ts가 보고, 여기서는 결과물을 직접 본다.
  // 새어 들어오면 압축한 뒤에도 남는 글자: Neon 드라이버('pkg:npm/%40neondatabase/serverless@…') · PGlite('/pglite' 경로) ·
  // 비밀번호 변환 저장값 머리('scrypt') · players 표의 열 이름(pass_hash) · 개발 서버 소금(dev-only-salt) · 배포 설정 오류 문장(LIMIT_SALT).
  const files = readdirSync('dist', { recursive: true, encoding: 'utf8' }).filter((f) => /\.(m?js|html)$/.test(f));
  expect(files.some((f) => f.endsWith('.js'))).toBe(true);
  for (const f of files) {
    const text = readFileSync(`dist/${f}`, 'utf8');
    for (const leak of ['neondatabase', '/pglite', 'scrypt', 'pass_hash', 'dev-only-salt', 'LIMIT_SALT']) expect(text, `${f}: ${leak}`).not.toContain(leak);
  }
});

// 배포 주소 구조(site/plugin.ts): `/` = 랜딩(dist/index.html), `/play/` = 게임(dist/play/index.html).
const GAME_HTML = 'dist/play/index.html';
const LANDING_HTML = 'dist/index.html';

for (const [page, file] of [
  ['랜딩', LANDING_HTML],
  ['게임', GAME_HTML],
] as const) {
test(`링크 미리보기(OG, ${page}): 제목·설명·이미지 태그가 있고, 이미지는 공개 주소의 절대 경로 + 1200×630 파일`, async () => {
  // 카카오톡·슬랙 등은 페이지를 실행하지 않고 HTML의 meta만 읽는다. 이미지 주소는 반드시 https로 시작하는 전체 주소.
  const html = readFileSync(file, 'utf8');
  const meta = (attr: string, key: string): string | undefined => new RegExp(`<meta ${attr}="${key}" content="([^"]+)"`).exec(html)?.[1];
  const title = /<title>([^<]+)<\/title>/.exec(html)?.[1];
  // 게임 탭 제목은 짧게, 랜딩(검색 결과에 나오는 제목)은 무엇인지 말한다.
  if (file === GAME_HTML) expect(title).toBe('ALL OUT GT');
  // 검색 제목은 영문 이름 뒤에 한글 표기를 붙인다(「올아웃 GT」로 찾는 사람 — 2026-12-21). 검색 결과에서 잘리지 않게 짧게.
  else {
    expect(title).toBe('ALL OUT GT(올아웃 GT) | 무료 3D 브라우저 레이싱 게임');
    expect([...title!].length).toBeLessThanOrEqual(40);
  }
  expect(meta('property', 'og:site_name')).toBe('ALL OUT GT');
  // 공유 카드 제목은 두 장이 같다: 게임 주소창에서 복사한 초대 링크(/play/?room=…)도 무슨 게임인지 말한다(사용자 결정 2026-12-25). 구분 기호는 검색 제목과 같은 「|」(D5안).
  // 맥 카카오톡 카드에서 한 줄에 들어야 한다: 「ALL OUT GT | 실사 슈퍼카 레이싱 게임」(26자)은 「게 / 임」으로 끊겼다.
  const shareTitle = meta('property', 'og:title')!;
  expect([...shareTitle].length).toBeLessThanOrEqual(24);
  expect(shareTitle).toBe('ALL OUT GT | 슈퍼카 레이싱 게임');
  expect(meta('property', 'og:image:alt')).toContain('ALL OUT GT 로고');
  // 카카오톡 카드는 설명을 한 줄(맥 카드에서 「설치 없이 PC 브라우저에서 바로. 실사 슈퍼」 폭)에서 말줄임표로 자른다.
  // 공유 설명은 폰 카드에서도 한 줄에 들게 20자 이내로, 설치 없음·PC·무료를 다 담는다(무슨 게임인지는 제목이 말한다). 검색용 설명은 길게 따로.
  const share = meta('property', 'og:description')!;
  for (const word of ['설치 없이', 'PC', '무료']) expect(share).toContain(word);
  expect([...share].length).toBeLessThanOrEqual(20);
  // 두 장이 같은 말이다(랜딩만 「…실사 레이싱 게임」으로 끝이 어색했다 — 2026-12-21).
  expect(share).toBe('설치 없이 PC에서 무료로 플레이');
  expect(meta('name', 'description')).toContain('PC 브라우저');
  expect(meta('property', 'og:type')).toBe('website');
  // og:url은 두지 않는다: 카카오톡은 이 값이 공유한 주소와 다르면 그쪽을 읽는다. 초대 링크(/?room=482913 · PC 주소창의 /play/?room=482913)의 방 코드가 사라지지 않게 한다.
  expect(meta('property', 'og:url')).toBeUndefined();
  expect(meta('name', 'twitter:card')).toBe('summary_large_image');
  const image = meta('property', 'og:image');
  // 이미지를 바꾸면 파일 이름도 바꾼다(카카오톡이 주소마다 옛 그림을 오래 기억한다).
  expect(image).toBe('https://alloutgt.com/og-coast-sunset.jpg');
  const imageFile = `dist${new URL(image!).pathname}`;
  expect(existsSync(imageFile)).toBe(true);
  const { width, height } = await sharp(imageFile).metadata();
  expect([width, height]).toEqual([1200, 630]);
  expect([meta('property', 'og:image:width'), meta('property', 'og:image:height')]).toEqual(['1200', '630']);
});

test(`탭·홈 화면 아이콘과 로고(${page}): HTML이 가리키는 파일이 빌드에 다 있다`, () => {
  const html = readFileSync(file, 'utf8');
  const links = [...html.matchAll(/<link rel="([^"]+)" href="([^"]+)"[^>]*>/g)].map((m) => ({ rel: m[1]!, href: m[2]! }));
  const hrefs = (rel: string): string[] => links.filter((l) => l.rel === rel).map((l) => l.href);
  const built = (href: string): string => `dist${href.split('?')[0]}`;
  expect(hrefs('icon')).toEqual(expect.arrayContaining(['/favicon.ico', '/favicon.svg', '/icon-192.png']));
  expect(hrefs('apple-touch-icon')).toEqual(['/apple-touch-icon.png']);
  // 받는 자료에는 지문이 붙고(site/assetPrints.ts), 바깥이 부르는 아이콘에는 붙지 않는다.
  expect(hrefs('preload').some((h) => h.startsWith('/assets/brand/logo.svg?v='))).toBe(true);
  for (const { href } of links.filter((l) => ['icon', 'apple-touch-icon', 'preload'].includes(l.rel))) expect(existsSync(built(href)), href).toBe(true);
});
}

test('랜딩: 게임 시작 버튼은 /play/?fullscreen=1로 가고, 게임이 받을 파일 목록·소식 목록·검색용 데이터가 HTML에 들어 있다', async () => {
  expect(existsSync('dist/site/index.html')).toBe(false);
  const whole = readFileSync(LANDING_HTML, 'utf8');
  // 친구 방 초대 안내(휴대폰 — site/invite.ts)는 틀(template)에만 있다: 랜딩에는 그리지 않고 검색 엔진도 본문으로 읽지 않는다. 아래는 랜딩만 본다.
  const invite = /<template data-invite-page>[\s\S]*?<\/template>/.exec(whole)![0];
  for (const u of invite.matchAll(/\/site\/invite-\d+\.webp/g)) expect(existsSync(`dist${u[0]}`), u[0]).toBe(true);
  const html = whole.replace(invite, '');
  // 첫 화면의 주 버튼
  expect(html).toMatch(/<a class="btn btn--go[^"]*" href="\/play\/\?fullscreen=1"[^>]*data-hero-cta/);
  // 시작 버튼에 손이 가면 미리 받는 게임 파일(site/prefetch.ts). 모두 빌드에 있다.
  const assets = JSON.parse(/<script type="application\/json" id="game-assets">([^<]*)<\/script>/.exec(html)![1]!) as string[];
  expect(assets.some((a) => /^\/assets\/game-.*\.js$/.test(a))).toBe(true);
  for (const a of assets) expect(existsSync(`dist${a}`), a).toBe(true);
  // 소식: site/news.ts의 맨 위 NEWS_MAX개가 정적 HTML로(검색 엔진이 읽는다 — 나머지는 「지난 소식 모두 보기」로 여는 소식 창에), 각 줄은 사이트 안 소식 창을 연다.
  // 분류 탭에만 드는 줄(data-older)은 숨겨 둔다.
  const rows = [...html.matchAll(/<li class="news__row" data-tag="[^"]+">\s*<a href="#info-log" data-info-open="log"/g)];
  expect(rows.length).toBe(Math.min(NEWS.length, NEWS_MAX));
  expect(html).not.toContain('<!--@news-->');
  // 소식 탭은 전체·공지·업데이트 셋(패치는 업데이트로 합쳤다, 사용자 피드백 2026-12-13). 항목이 없는 탭은 빌드에서 빠진다.
  const tabs = [...html.matchAll(/<button type="button" role="tab" id="news-tab-[^"]+"[^>]*data-tab="([^"]+)"/g)].map((m) => m[1]);
  expect(tabs).toContain('전체');
  expect(tabs.every((t) => ['전체', '공지', '업데이트'].includes(t!))).toBe(true);
  expect(html).not.toContain('패치');
  // 저장소(GitHub)로 이어지는 링크·문구는 랜딩 어디에도 없다(사용자 피드백 2026-12-13). 안내는 사이트 안 창으로 연다.
  expect(html).not.toMatch(/github/i);
  for (const id of ['info-log', 'info-credits', 'info-privacy', 'info-bug']) expect(html).toContain(`<dialog class="sheet sheet--info" id="${id}"`);
  const log = /<ul class="log">([\s\S]*?)<\/ul>/.exec(html)![1]!;
  expect([...log.matchAll(/<li>/g)]).toHaveLength(NEWS.length);
  // 에셋 출처는 credits.json의 모든 항목을 작성자·라이선스와 함께 싣는다(CC 표시 조건).
  const credits = JSON.parse(readFileSync('public/assets/credits.json', 'utf8')) as unknown[];
  const creditRows = /<div class="credits">([\s\S]*?)<\/div>\s*<\/div>\s*<\/dialog>/.exec(html)![1]!;
  expect([...creditRows.matchAll(/<li>/g)]).toHaveLength(credits.length);
  expect(creditRows).toContain('creativecommons.org/licenses/');
  expect(html).not.toContain('<!--@log-->');
  expect(html).not.toContain('<!--@credits-->');
  // 버그 제보 폼: 보내기 버튼은 꺼진 채로 나가고, 스크립트가 보내는 곳(빌드 설정 — .env.production)을 확인한 뒤 켠다.
  expect(html).toMatch(/<form class="bug" data-bug-form/);
  expect(html).toMatch(/<button type="submit" class="bug__send" data-bug-send disabled>/);
  // 바뀔 수 있는 개수(차 n대·서킷 n곳)는 글로 적지 않는다(사용자 피드백 2026-12-12). 차 카드 목록도 없다.
  expect(html).not.toMatch(/\d+\s*대|\d+\s*곳|서킷 \d/);
  expect(html).not.toMatch(/href="\/play\/\?car=/);
  // 첫 화면 시작 버튼은 「게임 시작」 하나(사용자 피드백 2026-12-12 14:42). 기록 도전은 게임 안에서 고르고, PC로 보내기는 없다.
  const cover = /<section class="cover"[\s\S]*?<\/section>/.exec(html)![0];
  expect([...cover.matchAll(/<a [^>]*data-play/g)]).toHaveLength(1);
  expect(cover).toContain('<h1');
  // h1에는 게임 이름과 첫 화면 한 줄이 함께 들어간다(검색 결과가 읽는 제목).
  expect(cover).toMatch(/<h1 class="hero__title"[^>]*>[\s\S]*?ALL OUT GT[\s\S]*?<span class="hero__line">[^<]+<\/span>\s*<\/h1>/);
  for (const gone of ['data-quick', 'id="roadmap"', 'href="#roadmap"', 'mcard__go', 'slide__cap', 'data-beat', 'mode=challenge', 'data-page-copy', 'data-copy', 'data-share', 'data-dock', 'PC로 링크 보내기', 'id="tracks"', 'href="#tracks"'])
    expect(html).not.toContain(gone);
  // 휴대폰에는 시작 버튼 대신 PC에서 열 주소 한 줄과 「링크 복사」(그때 뺀 링크 복사를 휴대폰에만 다시 두었다: 검색해도 게임이 나오지 않는다 — 2026-12-29).
  expect(cover).toMatch(/<p class="hero__note only-touch">PC 전용이에요\. PC에서 <strong>alloutgt\.com<\/strong>을[^<]*<\/p>\s*<div class="only-touch">\s*<button class="btn btn--line hero__copy"/);
  const main = /<main[\s\S]*?<\/main>/.exec(html)![0];
  // 본문 시작 버튼은 둘: 첫 화면과, 자주 묻는 질문 앞 게임 화면 띠 위의 마지막 한 번. 그 밖에 게임 링크는 없다(내 기록 카드의 「로그인」은 이 페이지의 로그인 창 — 2026-12-20).
  expect([...main.matchAll(/<a [^>]*data-play[^>]*>게임 시작<\/a>/g)]).toHaveLength(2);
  expect([...main.matchAll(/<a [^>]*data-play[^>]*>([^<]*)<\/a>/g)].map((m) => m[1])).toEqual(['게임 시작', '게임 시작']);
  // 첫 화면은 사진 셋이 차례로 바뀐다(노을 속 람보르기니 → 맑은 알프스의 메르세데스 AMG → 네오 시티 부가티 — 사용자 결정 2026-12-25). 첫 장만 바로 받고(src) 나머지는 나중에(data-src).
  const photo = (tag: string): string | undefined => /(?:data-)?src="\/site\/([a-z-]+?)-\d+\.webp\?v=[\w-]+"/.exec(tag)?.[1];
  const slides = [...cover.matchAll(/<img [^>]*>/g)].map((m) => m[0]).filter((t) => photo(t));
  expect(slides.map(photo)).toEqual(['sunset-lambo', 'alpine-amg', 'feature-cars']);
  expect(slides[0]).toMatch(/ src="\/site\/sunset-lambo-/);
  expect(slides[0]).toContain('fetchpriority="high"');
  expect(cover).toMatch(/<button type="button" role="tab" aria-selected="true" id="slide-tab-dusk"/);
  for (const t of slides.slice(1)) expect(t).toMatch(/ data-src="/);
  expect([...cover.matchAll(/data-slide-tab/g)]).toHaveLength(3);
  expect([...cover.matchAll(/ id="slide-tab-(\w+)"/g)].map((m) => m[1])).toEqual([...cover.matchAll(/ id="slide-(\w+)" role="tabpanel"/g)].map((m) => m[1]));
  expect(cover).toContain('data-slide-pause');
  // 첫 장이 LCP라 미리 받는다(같은 srcset).
  const pre = /<link rel="preload" as="image"[^>]*imagesrcset="([^"]+)"/.exec(html)![1]!;
  expect(slides[0]).toContain(`srcset="${pre}"`);
  expect(slides[0]).toContain(`sizes="${/<link rel="preload" as="image"[^>]*imagesizes="([^"]+)"/.exec(html)![1]}"`);
  // 「게임 화면」(D4안, D2+안에서 옮김, 5인 검토 2026-12-13): 조작법과 자주 묻는 질문 사이의 기운 스크린샷 띠 한 줄. 페이지 다른 곳에 없는 사진 일곱 장(사용자 고름, 2026-12-26), 늦게 받는다. 사진 위 글은 없다.
  // 제목은 화면에서 숨기고(sr-only), 띠 아래에 마지막 시작 버튼 하나(D5안, 터치에서는 숨김). 읽는 사람에게는 첫 목록 하나(alt 있음)만 보이고,
  // 이어 붙인 사본은 aria-hidden에 alt가 비어 있다. 띠는 키보드 초점을 받는 영역이다.
  const gallery = /<section class="block gallery" id="gallery"[\s\S]*?<\/section>/.exec(html)![0];
  expect(html.indexOf('id="gallery"')).toBeGreaterThan(html.indexOf('id="guide"'));
  expect(html.indexOf('id="gallery"')).toBeLessThan(html.indexOf('id="faq"'));
  expect(gallery).toContain('<h2 class="sr-only" id="gallery-title">게임 화면</h2>');
  expect(gallery).toMatch(/<div class="gallery__go hide-touch">[\s\S]*?<a class="btn btn--go cta" href="\/play\/\?fullscreen=1" data-play>게임 시작<\/a>/);
  expect(gallery.indexOf('class="gallery__go')).toBeGreaterThan(gallery.indexOf('class="gallery__stage"'));
  const lists = [...gallery.matchAll(/<ul class="marquee__track"([^>]*)>([\s\S]*?)<\/ul>/g)];
  expect(lists).toHaveLength(2);
  const readable = lists.filter((m) => !m[1]!.includes('aria-hidden'));
  expect(readable).toHaveLength(1);
  const shots = (body: string): string[] => [...body.matchAll(/<img [^>]*>/g)].map((m) => m[0]);
  const galleryPhotos = shots(readable[0]![2]!).map(photo);
  expect(galleryPhotos).toEqual([
    'sunset-alpine-porsche',
    'night-canyon-ferrari',
    'day-city-battle',
    'snow-alpine-bmw',
    'day-canyon-taycan',
    'day-lambo-front',
    'sunset-coast-mazda',
  ]);
  for (const t of shots(readable[0]![2]!)) expect(t).toMatch(/alt="[^"]+"/);
  for (const m of lists.slice(1)) {
    // 사본은 같은 사진을 같은 차례로: 하나라도 다르면 이어지는 자리에서 사진이 튄다.
    expect(shots(m[2]!).map(photo)).toEqual(galleryPhotos);
    for (const t of shots(m[2]!)) expect(t).toContain('alt=""');
  }
  for (const t of shots(gallery)) expect(t).toContain('loading="lazy"');
  expect(gallery).toContain('<div class="marquee" data-marquee role="region" aria-label="게임 화면 사진" tabindex="0">');
  expect(gallery).toContain('data-marquee-pause');
  expect(gallery).not.toMatch(/<figcaption|class="shot__cap|marquee__row--rev/);
  // 같은 사진은 페이지에 한 번만 쓴다(크레센트 베이 서킷 띠는 같은 시네마틱의 다른 자리를 잘라 만든 따로 된 사진 circuit-coast).
  // 단, 게임 화면 띠는 흐름을 잇기 위해 일부러 사진을 되풀이한다: 띠 밖에서만 센다. 띠의 사진은 띠 밖 어디에도 없다(5인 검토).
  // 「게임 시작」 덮개(보이지 않는 장식 — 끝 모습이 게임 로딩 화면)는 첫 장과 같은 사진을 일부러 다시 쓴다: 덮개 밖에서만 센다.
  const launch = /<div class="launch" data-launch[\s\S]*?<p class="launch__slow">[^<]*<\/p>\s*<\/div>\s*<\/div>/.exec(html)![0];
  expect(launch).toContain('src="/site/sunset-lambo-');
  const photos = [...html.replace(gallery, '').replace(launch, '').matchAll(/<img [^>]*>/g)].map((m) => photo(m[0])).filter((p): p is string => !!p);
  expect(new Set(photos).size).toBe(photos.length);
  for (const p of galleryPhotos) expect(photos).not.toContain(p);
  // 서킷 띠(D3안): 게임의 서킷마다 넓은 사진 띠 하나, 글은 게임 트랙 데이터의 이름과 빌드가 잰 길이뿐. 머리띠 메뉴에서 바로 간다.
  // 게임의 트랙 데이터(JSON을 가져온다)는 Playwright 로더가 못 읽어 Vite로 불러온다.
  const { CIRCUITS, trackKm } = (await runnerImport<typeof TrackLen>(resolve('site/tracklen.ts'), { root: process.cwd(), logLevel: 'warn' })).module;
  const circuits = /<section class="block circuits" id="circuits"[\s\S]*?<\/section>/.exec(html)![0];
  expect([...circuits.matchAll(/<li class="circuit /g)]).toHaveLength(CIRCUITS.length);
  expect([...circuits.matchAll(/<h3 class="circuit__name">([^<]+)<\/h3>/g)].map((m) => m[1])).toEqual(CIRCUITS.map((t) => t.name.ko));
  expect([...circuits.matchAll(/<span class="num">([^<]+)<\/span><small>km<\/small>/g)].map((m) => m[1])).toEqual(CIRCUITS.map((t) => trackKm(t.id)));
  expect(circuits).not.toMatch(/data-play/);
  // 서킷 사진: 글 없이. 이름·길이는 사진(.circuit__media) 밖, 아래에 둔다.
  for (const media of circuits.matchAll(/<div class="circuit__media"[\s\S]*?<\/div>/g)) expect(media[0]).not.toMatch(/circuit__name|circuit__len/);
  expect(html).toMatch(/<nav class="gnb__nav"[^>]*>[\s\S]*?<a href="#circuits">서킷<\/a>/);
  // 가벼워 보이는 움직임은 뺐다(1차 검토): 자석 버튼·글자 굴림·부드러운 스크롤·아래 제목 마스크.
  for (const gone of ['data-magnetic', 'cta-mag', 'class="roll"', 'data-reveal="heading"', 'lenis']) expect(html).not.toContain(gone);
  // 로그인: 처음(스크립트 전)에는 로그인 전. 머리띠·내 기록 카드의 「로그인」은 이 페이지의 로그인 창을 연다(2026-12-20 — 스크립트가 없으면
  // 게임의 계정 화면으로 가는 링크. 게임 링크(data-play)가 아니다 — 누른다고 게임을 미리 받거나 덮개를 씌우지 않는다). 계정 메뉴와 내 기록 카드의 세 꼴이 있다.
  expect(html).toMatch(/<html lang="ko" data-font="g" data-auth="out">/);
  expect(html).toMatch(/<a class="gnb__login" href="\/play\/\?screen=account" data-login data-login-open>/);
  expect(html).toContain('<a class="btn btn--line records__login" href="/play/?screen=account" data-login-open>로그인</a>');
  // 로그인 창: 웹 폼 그대로(비밀번호 관리자가 알아보게) — 닉네임 username · 비밀번호 current-password(계정 만들기에서는 new-password).
  const loginDialog = /<dialog class="sheet login" data-login-dialog[\s\S]*?<\/dialog>/.exec(html)![0];
  expect(loginDialog).toMatch(/<form class="sheet__in login__in" data-login-form novalidate>/);
  expect(loginDialog).toMatch(/<label for="login-nick">닉네임<\/label>[\s\S]*?<input [^>]*id="login-nick" name="username" type="text" autocomplete="username"/);
  expect(loginDialog).toMatch(/<label for="login-password">비밀번호<\/label>\s*<input [^>]*id="login-password" name="password" type="password" autocomplete="current-password"/);
  expect(loginDialog).toMatch(/<button type="submit" class="login__submit"/);
  expect(html).toContain('<div class="records__guest">');
  expect(html).toContain('<table class="laps">');
  expect(html).toContain('data-acct-menu hidden');
  // 계정·랭킹은 게임에 있다(온라인 기록판): 로그인·랭킹이 「준비 중」이라는 옛 문구가 없고, 게임과 같은 말(랭킹 — 사용자 결정 2026-12-14)을 쓴다.
  // FAQ 「랭킹은 어떻게 올라가나요?」(1-c 4.1 — 「다른 사람과 겨룰 수 있나요?」와 나눔).
  expect(html).toContain('로그인 후 기록 도전을 하면 랭킹에 바로 올라갑니다');
  expect(html).not.toMatch(/전체 순위|순위표|로그인 준비 중/);
  // 기록은 계정에 남는다(계정 기록 — 2026-12-14): 브라우저에 저장된다는 옛 말 · 「게임 설정에서 로그인」 안내 · 옛 주소 안내가 없다.
  expect(html).not.toMatch(/브라우저에 저장|게임 설정에서 로그인|apex-overdrive-five/);
  // 「기록은 어디에 남나요?」는 로그인 전·후 같은 한 문단(로그인 뒤에만 보이던 「계정에 남아요」 줄은 사실과 달라 뺐다 — 브라우저 기록은 계정으로 옮겨지지 않는다).
  expect(html).not.toContain('only-in');
  // 계정 메뉴는 디스클로저(메뉴 키 조작이 없으니 aria-haspopup을 달지 않는다). 메뉴 「내 기록」은 휴대폰에서 숨는다.
  expect(html).not.toContain('aria-haspopup');
  expect(html).toMatch(/<a href="#records" class="hide-touch" data-acct-close>/);
  // 미리보기 전용 장치(글꼴·로그인 스위처, data-preview)는 배포 HTML에 없다. 있으면 아무나 로그인 화면을 꾸밀 수 있다.
  for (const gone of ['data-preview', 'preview-font']) expect(html).not.toContain(gone);
  for (const f of readdirSync('dist/assets').filter((n) => n.endsWith('.js'))) expect(readFileSync(`dist/assets/${f}`, 'utf8')).not.toContain('preview-font');
  // 첫 화면의 시작 버튼은 히어로 하나. 머리띠 버튼은 히어로를 지나야 나타나고(data-gnb-start, site/main.ts), 휴대폰에는 없다.
  expect(html).toMatch(/<a class="gnb__start hide-touch" href="\/play\/\?fullscreen=1" data-play data-gnb-start>게임 시작<\/a>/);
  // 로드맵처럼 읽히는 순서·일정은 적지 않는다(사용자 피드백 2026-12-12).
  expect(html).not.toContain('그다음이에요');
  // 트랙 길이 자리표시(site/tracklen.ts)가 남지 않는다. 지금 바탕에는 트랙 카드가 없다.
  expect(html).not.toContain('<!--@km:');
  // 기록 띠: 두 칸(최신 소식 · 내 최고 랩), 시작 버튼 없음. 「마지막 업데이트」 칸은 2차 검토에서 뺐다. 최신 소식 칸은 site/news.ts의 맨 위 소식이다(지어낸 값 없음).
  const strip = /<ul class="strip"[\s\S]*?<\/ul>/.exec(cover)![0];
  expect(strip).toContain('aria-label="최신 소식과 내 최고 랩"');
  expect([...strip.matchAll(/<li class="strip__cell[^"]*">/g)]).toHaveLength(2);
  expect(strip).not.toContain('마지막 업데이트');
  // 내 기록 표: 줄은 게임의 서킷 모두(서킷 이름은 게임 데이터에서 「서킷」을 뗀 것), 열은 레이스 · 기록 도전, 칸은 처음(로그인 전)에 빈 랩.
  const laps = /<table class="laps">[\s\S]*?<\/table>/.exec(html)![0];
  const circuit = (ko: string): string => ko.replace(/ 서킷$/, '');
  expect([...laps.matchAll(/<th scope="row">([^<]+)<\/th>/g)].map((m) => m[1])).toEqual(CIRCUITS.map((t) => circuit(t.name.ko)));
  expect([...laps.matchAll(/<th scope="col">([^<]+?) <span class="laps__note">([^<]+)<\/span><\/th>/g)].map((m) => [m[1], m[2]])).toEqual([
    ['레이스', 'AI와 대결'],
    ['기록 도전', '혼자 한 바퀴'],
  ]);
  expect([...laps.matchAll(/<span class="lap is-none"><span aria-hidden="true">–:––\.–––<\/span>/g)]).toHaveLength(2 * CIRCUITS.length);
  expect(strip).toContain('아직 기록이 없어요');
  // 날짜는 소식과 같은 꼴(12.12(토)).
  expect(strip).toMatch(/<time datetime="\d{4}-\d{2}-\d{2}">\d{1,2}\.\d{1,2}\([일월화수목금토]\)<\/time>/);
  expect(strip).not.toContain('data-play');
  expect(strip).not.toContain('<!--@latest-->');
  expect(strip).toContain(NEWS[0]!.title);
  // 랜딩이 쓰는 사진은 모두 빌드에 있다.
  for (const m of html.matchAll(/(?:src|srcset|href|imagesrcset)="([^"]+)"/g))
    for (const u of m[1]!.split(',').map((x) => x.trim().split(/[\s?]+/)[0]!).filter((x) => x.startsWith('/site/'))) expect(existsSync(`dist${u}`), u).toBe(true);
  // 빌드 날짜 자리표시가 다 채워졌다.
  expect(html).not.toContain('%BUILD_DATE');
  expect(html).not.toContain('%GAME_PARAMS%');
  expect(html).not.toContain('%INVITE_LINK%');
  expect(html).toContain('var game = ["track",');
  expect(html).not.toContain('<!--@cars-->');
  // 구조화 데이터: 올바른 JSON이고, FAQ 질문은 화면의 FAQ와 같다.
  const ldText = /<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(html)![1]!;
  const ld = JSON.parse(ldText) as {
    '@graph': { '@type': string; name?: string; alternateName?: string; description?: string; mainEntity?: { name: string; acceptedAnswer: { text: string } }[] }[];
  };
  // 사이트와 게임의 이름·한글 표기(구글 사이트 이름 — WebSite의 name·alternateName)는 제목·og:site_name과 같은 이름이다.
  for (const type of ['WebSite', 'VideoGame']) {
    const node = ld['@graph'].find((n) => n['@type'] === type)!;
    expect(node.name).toBe('ALL OUT GT');
    expect(node.alternateName).toBe('올아웃 GT');
  }
  // 게임 설명은 검색 설명(meta description)과 같은 문장이다. 저장소 링크는 구조화 데이터에도 없다.
  const metaDescription = /<meta name="description" content="([^"]+)"/.exec(html)![1]!;
  expect(ld['@graph'].find((n) => n['@type'] === 'VideoGame')!.description).toBe(metaDescription);
  expect(metaDescription).toContain('올아웃 GT');
  expect(ldText).not.toContain('github.com');
  const faq = ld['@graph'].find((n) => n['@type'] === 'FAQPage')!;
  const shown = [...html.matchAll(/<summary>([^<]+)<\/summary><p>([^<]+)<\/p>/g)].map((m) => [m[1]!.trim(), m[2]!.trim()]);
  expect(shown.length).toBeGreaterThan(0);
  expect(faq.mainEntity!.map((q) => [q.name, q.acceptedAnswer.text])).toEqual(shown);
  // 친구 방: 실시간 대전이 「준비 중」이라는 옛 문구가 없고, 채팅을 저장하지 않는다고 알린다.
  expect(shown.find(([q]) => q!.includes('친구'))?.[1]).toContain('대기실에서 나눈 채팅은 저장하지 않습니다.');
  expect(html).not.toMatch(/대전[^<\n]*준비 중/);
  const game = ld['@graph'].find((n) => n['@type'] === 'VideoGame') as { screenshot?: string[] } | undefined;
  expect(game).toBeTruthy();
  // 게임 화면 사진(D5안): 공개 주소의 절대 경로이고, 빌드에 그 파일이 있다.
  expect(game!.screenshot!.length).toBeGreaterThan(0);
  for (const u of game!.screenshot!) {
    expect(u).toMatch(/^https:\/\/alloutgt\.com\/site\/.+\.webp$/);
    expect(existsSync(`dist${new URL(u).pathname}`)).toBe(true);
  }
  expect(/<link rel="canonical" href="([^"]+)"/.exec(html)?.[1]).toBe('https://alloutgt.com/');
});

test('두 HTML이 부르는 자료마다 그 파일의 지문이 붙어 있다(site/assetPrints.ts) — 바깥에 알리는 전체 주소에는 붙지 않는다', () => {
  const prints = publicPrints('public');
  for (const [file, least] of [[LANDING_HTML, 60], [GAME_HTML, 2]] as const) {
    const html = readFileSync(file, 'utf8');
    const calls = [...html.matchAll(/(?<=["'\s,])\/((?:assets|site)\/[\w./-]+)(?:\?v=([\w-]+))?(?=["'\s,])/g)].filter((m) => prints.has(m[1]!));
    expect(calls.length).toBeGreaterThanOrEqual(least);
    for (const [, path, print] of calls) expect(print, `${file} ${path}`).toBe(prints.get(path!));
    expect(html).not.toMatch(/https:\/\/alloutgt\.com\/[^"\s]*\?v=/);
  }
});

test('게임 페이지(/play/)는 검색 결과에서 빠지고, robots.txt·sitemap.xml은 랜딩만 알린다', () => {
  expect(readFileSync(GAME_HTML, 'utf8')).toContain('<meta name="robots" content="noindex, follow" />');
  expect(readFileSync(LANDING_HTML, 'utf8')).not.toContain('noindex');
  expect(readFileSync('dist/robots.txt', 'utf8')).toContain('Sitemap: https://alloutgt.com/sitemap.xml');
  expect(readFileSync('dist/sitemap.xml', 'utf8')).toContain('<loc>https://alloutgt.com/</loc>');
  // AI 검색이 읽는 소개(llms.txt): 랜딩 주소를 알리고, 사이트 밖(저장소) 링크는 없다.
  const llms = readFileSync('dist/llms.txt', 'utf8');
  expect(llms.startsWith('# ALL OUT GT')).toBe(true);
  expect(llms).toContain('https://alloutgt.com/');
  expect(llms).not.toContain('github.com');
  expect(llms).toContain('올아웃 GT');
  // 랜딩 FAQ와 같은 사실(계정 기록 — 2026-12-14): 기록 도전 랭킹은 열려 있고, 기록은 로그인한 계정에 남는다.
  expect(llms).toContain('기록 도전에는 랭킹이 있습니다');
  expect(llms).not.toMatch(/랭킹[^\n]*준비 중/);
  expect(llms).toMatch(/친구와 레이스[^\n]*대기실에서 나눈 채팅은 저장하지 않습니다/);
  expect(llms).not.toMatch(/대전[^\n]*준비 중/);
});

test('없는 주소를 열면 뜨는 한 장(404.html)이 결과물 맨 위에 있고, 첫 화면으로 갈 수 있다', async ({ page }) => {
  // Vercel은 여기 있는 파일만 상태 404로 내준다. 미리보기 서버는 없는 주소를 랜딩으로 돌리니 파일을 바로 연다.
  expect(existsSync('dist/404.html')).toBe(true);
  const asked: string[] = [];
  page.on('request', (r) => asked.push(new URL(r.url()).pathname));
  await page.goto('/404.html');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('페이지를 찾을 수 없습니다');
  expect(asked.filter((p) => p !== '/favicon.ico')).toEqual(['/404.html']);
  await page.getByRole('link', { name: '첫 화면으로' }).click();
  await expect(page.locator('[data-hero-cta]')).toBeVisible();
});

test('배포 설정: API 답은 형식을 짐작하지 않고(nosniff), 랜딩·게임은 다른 사이트의 틀(iframe)에 들어가지 않는다(vercel.json)', () => {
  const cfg = JSON.parse(readFileSync('vercel.json', 'utf8')) as { headers: { source: string; headers: { key: string; value: string }[] }[] };
  // 그 경로에 걸리는 규칙들의 그 머리글 값(vercel의 source는 path-to-regexp — 여기 쓰는 꼴은 같은 뜻의 정규식이다)
  const values = (path: string, key: string): string[] =>
    cfg.headers
      .filter((h) => new RegExp(`^${h.source}$`).test(path))
      .flatMap((h) => h.headers)
      .filter((h) => h.key.toLowerCase() === key.toLowerCase())
      .map((h) => h.value);
  for (const path of ['/api/records', '/api/board', '/api/signup']) expect(values(path, 'X-Content-Type-Options'), path).toEqual(['nosniff']);
  for (const path of ['/', '/play/', '/play/index.html', '/site/hero.webp', '/api/records']) {
    expect(values(path, 'X-Frame-Options'), path).toEqual(['DENY']);
    expect(values(path, 'Content-Security-Policy'), path).toEqual(["frame-ancestors 'none'"]);
  }
});

// 지문이 붙은 주소(?v=)의 캐시 규칙은 site/cacheRules.test.ts가 본다.
test('배포 설정: /play는 /play/로 영구 이동, 이름에 해시가 붙은 파일은 1년 캐시(vercel.json)', () => {
  const cfg = JSON.parse(readFileSync('vercel.json', 'utf8')) as {
    redirects: { source: string; destination: string; permanent: boolean; has?: unknown }[];
    headers: { source: string; has?: unknown; headers: { key: string; value: string }[] }[];
  };
  const play = cfg.redirects.find((r) => r.source === '/play' && !r.has);
  expect(play).toMatchObject({ destination: '/play/', permanent: true });
  const immutable = cfg.headers.filter((h) => !h.has && h.headers.some((x) => x.key === 'Cache-Control' && x.value.includes('immutable')));
  expect(immutable).toHaveLength(1);
  // 빌드가 실제로 만든 JS·CSS 이름이 그 규칙에 맞는지(vercel의 source는 path-to-regexp, 여기서는 같은 뜻의 정규식으로 본다)
  const re = /^\/assets\/(.*)-([A-Za-z0-9_-]{8})\.(js|css|woff2?)$/;
  const built = readdirSync('dist/assets').filter((f) => /\.(js|css)$/.test(f));
  expect(built.length).toBeGreaterThan(0);
  for (const f of built) expect(`/assets/${f}`).toMatch(re);
  // 이름에 해시가 없는 차 모델·사진은 이 규칙에 걸리지 않는다
  expect('/assets/cars/bmw-m4-csl.glb.z').not.toMatch(re);
});
