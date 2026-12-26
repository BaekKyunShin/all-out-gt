import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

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

  it('휴대폰 초대 안내가 PC에서 칠 주소를 알려 준다', () => {
    expect(read('site/index.html')).toContain(`PC에서 ${HOST}</span>에 접속해`);
  });
});

describe('옛 주소의 영구 이동(vercel.json)', () => {
  type Redirect = { source: string; has?: { type: string; value: string }[]; destination: string; permanent: boolean };
  const { redirects } = JSON.parse(read('vercel.json')) as { redirects: Redirect[] };
  // 여기 쓰는 꼴(path-to-regexp의 이름 없는 묶음)은 같은 뜻의 정규식이다.
  const rulesFor = (host: string, path: string): Redirect[] =>
    redirects.filter((r) => r.has?.every((h) => h.type === 'host' && new RegExp(`^${h.value}$`).test(host)) && new RegExp(`^${r.source}$`).test(path));
  const target = (host: string, path: string): string | undefined => {
    const rule = rulesFor(host, path)[0];
    return rule && path.replace(new RegExp(`^${rule.source}$`), rule.destination);
  };

  // 첫 화면(/)까지 모든 경로가 걸려야 한다('/:path*'는 '/'와 맞지 않아 첫 화면만 옛 주소에 남았다).
  it.each(OLD_HOSTS)('%s는 경로 그대로 한 번에 새 주소로 간다', (host) => {
    for (const path of ['/', '/play/', '/robots.txt', '/og-coast-sunset.jpg', '/assets/brand/logo.svg']) {
      expect(target(host, path), path).toBe(`${SITE}${path}`);
      expect(rulesFor(host, path)[0]!.permanent).toBe(true);
    }
  });

  // 옮기는 순간 옛 주소로 게임을 열어 둔 사람: 다른 출처로 옮겨진 /api 요청은 브라우저가 막아 그 판의 기록이 사라진다.
  it('/api는 옮기지 않는다 — 열려 있던 옛 탭이 기록을 마저 보낸다', () => {
    for (const host of OLD_HOSTS) for (const path of ['/api/records', '/api/race', '/api/room']) expect(target(host, path), path).toBeUndefined();
  });

  it('새 주소와 미리보기 주소는 걸리지 않는다(돌고 도는 이동 방지)', () => {
    for (const host of [HOST, `www.${HOST}`, 'all-out-gt-abc123.vercel.app', 'my-all-out-gt.vercel.app']) expect(target(host, '/'), host).toBeUndefined();
  });
});

it('방 서버는 새 주소와, 열려 있던 옛 탭의 주소에서 오는 연결을 받는다(worker/wrangler.jsonc)', () => {
  const origins = /"ALLOWED_ORIGINS":\s*"([^"]*)"/.exec(read('worker/wrangler.jsonc'))?.[1]?.split(',');
  expect(origins).toEqual([SITE, 'https://all-out-gt.vercel.app']);
});
