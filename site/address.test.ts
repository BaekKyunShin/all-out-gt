import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { SITE_HOST } from '../src/core/brand/logo';

/** 공개 주소. 바꿀 때는 이 값부터 고치면 놓친 자리를 아래 시험이 알려 준다. */
const HOST = 'alloutgt.com';
const SITE = `https://${HOST}`;
/** 예전 공개 주소 — 새 주소로 영구 이동한다(검색 평가와 이미 퍼진 링크를 넘겨준다. 지우지 않는다). */
const OLD_HOSTS = ['all-out-gt.vercel.app', 'apex-overdrive-five.vercel.app'];

const read = (file: string): string => readFileSync(file, 'utf8');

describe('공개 주소', () => {
  it.each(['index.html', 'site/index.html', 'public/robots.txt', 'public/sitemap.xml', 'public/llms.txt', 'README.md'])('%s는 새 주소만 알린다', (file) => {
    const text = read(file);
    expect(text).toContain(SITE);
    for (const old of OLD_HOSTS) expect(text).not.toContain(old);
  });

  it('휴대폰 첫 화면과 초대 안내가 PC에서 칠 주소를 알려 준다', () => {
    expect(read('site/index.html')).toContain(`<p class="hero__note only-touch">PC 전용이에요. PC에서 <strong>${HOST}</strong>을`);
    expect(read('site/index.html')).toContain(`PC에서 ${HOST}</span>에 접속해`);
  });
});

// 값은 주소마다 다르다. 네이버는 자바스크립트를 돌리지 않고 받은 HTML에서 읽으므로 head에 그대로 있어야 한다.
it('검색 등록 소유 확인 태그를 지킨다 — 지우면 등록이 풀린다', () => {
  const head = /<head>([\s\S]*?)<\/head>/.exec(read('site/index.html'))![1]!;
  const values = (name: string): string[] => [...head.matchAll(new RegExp(`<meta name="${name}" content="([^"]*)"`, 'g'))].map((m) => m[1]!);
  // 앞이 새 주소, 뒤가 옛 주소(하나만 읽는 로봇이 있어도 새 주소가 먼저 걸리게).
  expect(values('naver-site-verification')).toEqual(['eb01bc5595644cd44f93d5ad52cafaa4e20f96b0', '7c22421b9d3efb6983b1b38a2a6151ae1e877a4b']);
  // 구글의 새 주소는 DNS의 TXT 레코드로 확인했다 — 여기 있는 것은 옛 주소의 값이다.
  expect(values('google-site-verification')).toEqual(['WiPIUa3kmb79RZnTtR_wN2tbGqZZvmHjPGqba17EORs']);
});

it('게임의 결과 화면이 로고 옆에 적는 주소도 같다', () => {
  expect(SITE_HOST).toBe(HOST);
});

describe('옛 주소의 영구 이동(vercel.json)', () => {
  type Redirect = { source: string; has?: { type: string; value: string }[]; missing?: { type: string; key: string; value: string }[]; destination: string; permanent: boolean };
  const { redirects } = JSON.parse(read('vercel.json')) as { redirects: Redirect[] };
  // 여기 쓰는 꼴(path-to-regexp의 이름 없는 묶음)은 같은 뜻의 정규식이다.
  // mode는 브라우저가 붙이는 Sec-Fetch-Mode(검색 로봇처럼 붙이지 않는 손님도 있다).
  const rulesFor = (host: string, path: string, mode?: string): Redirect[] =>
    redirects.filter(
      (r) =>
        r.has?.every((h) => h.type === 'host' && new RegExp(`^${h.value}$`).test(host)) &&
        r.missing?.every((h) => !(h.type === 'header' && h.key === 'sec-fetch-mode' && mode !== undefined && new RegExp(`^${h.value}$`).test(mode))) &&
        new RegExp(`^${r.source}$`).test(path),
    );
  const target = (host: string, path: string, mode?: string): string | undefined => {
    const rule = rulesFor(host, path, mode)[0];
    return rule && path.replace(new RegExp(`^${rule.source}$`), rule.destination);
  };

  // 첫 화면(/)까지 모든 경로가 걸려야 한다('/:path*'는 '/'와 맞지 않아 첫 화면만 옛 주소에 남았다).
  it.each(OLD_HOSTS)('%s는 경로 그대로 한 번에 새 주소로 간다', (host) => {
    for (const path of ['/', '/play/', '/robots.txt', '/og-coast-sunset.jpg', '/assets/brand/logo.svg']) {
      for (const mode of ['navigate', undefined]) expect(target(host, path, mode), path).toBe(`${SITE}${path}`);
      expect(rulesFor(host, path)[0]!.permanent).toBe(true);
    }
  });

  // 옮기는 순간 옛 주소로 게임을 열어 둔 탭은 끝까지 옛 주소로 돈다: 다른 출처로 넘어간 요청은 브라우저가 막는다(기록 보내기 · 워커).
  it('새로 여는 페이지만 옮긴다 — 열려 있던 탭의 파일과 기록은 옛 주소가 마저 받는다', () => {
    for (const host of OLD_HOSTS) {
      for (const path of ['/play/', '/assets/index-abc.js', '/assets/alps/near.bin']) for (const mode of ['cors', 'no-cors', 'same-origin']) expect(target(host, path, mode), path).toBeUndefined();
      for (const path of ['/api/records', '/api/race', '/api/room']) expect(target(host, path), path).toBeUndefined();
    }
  });

  it('새 주소와 미리보기 주소는 걸리지 않는다(돌고 도는 이동 방지)', () => {
    for (const host of [HOST, `www.${HOST}`, 'all-out-gt-abc123.vercel.app', 'my-all-out-gt.vercel.app']) expect(target(host, '/'), host).toBeUndefined();
  });
});

describe('30분마다 도는 점검(.github/workflows/room-status.yml)', () => {
  // 주석(#)은 뺀다: 하지 않는 일의 까닭이 적혀 있다
  const steps = read('.github/workflows/room-status.yml').replace(/^\s*#.*$/gm, '');

  it('방 서버와 함께 첫 화면과 게임도 본다 — 사이트가 꺼지면 깃헙이 메일로 알린다', () => {
    expect(steps).toContain('for page in / /play/; do');
    expect(steps).toContain(`"${SITE}$page"`);
    expect(steps).toContain('https://all-out-gt-room.pages.dev/status');
  });

  it('/api는 부르지 않는다: 부를 때마다 DB가 깨어 한 달 무료 몫을 쓴다', () => {
    expect(steps).not.toContain('/api');
  });

  it('두 점검은 따로 돈다 — 한쪽이 깨져도 다른 쪽을 본다', () => {
    expect([...steps.matchAll(/^ {2}(\w+):\n {4}name:/gm)].map((m) => m[1])).toEqual(['site', 'status']);
    expect(steps).not.toContain('needs:');
  });
});

it('방 서버는 새 주소와, 열려 있던 옛 탭의 주소에서 오는 연결을 받는다(worker/wrangler.jsonc)', () => {
  const origins = /"ALLOWED_ORIGINS":\s*"([^"]*)"/.exec(read('worker/wrangler.jsonc'))?.[1]?.split(',');
  expect(origins).toEqual([SITE, 'https://all-out-gt.vercel.app']);
});
