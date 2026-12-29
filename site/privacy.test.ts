import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * 개인정보 처리방침(site/index.html의 #info-privacy 창). 평소에는 몇 줄만 보이고, 법이 정한 나머지는 「자세히 보기」 안에 있다(사용자 결정 2026-12-29 「최대한 심플하게」).
 * 법이 정한 항목이 빠지지 않았는지와, 적은 말이 게임이 실제로 하는 일과 맞는지 본다 — 받는 것 · 보관 기간 · 맡기는 곳을 바꾸면 여기서 걸려 글도 같이 고치게 한다.
 */
const html = readFileSync('site/index.html', 'utf8').replace(/<!--[\s\S]*?-->/g, '');
const read = (path: string): string => readFileSync(path, 'utf8');
const plain = (part: string): string => part.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const dialog = /<dialog[^>]*id="info-privacy"[\s\S]*?<\/dialog>/.exec(html)?.[0] ?? '';
const body = /<div class="policy">([\s\S]*)<\/div>\s*<\/div>\s*<\/dialog>/.exec(dialog)?.[1] ?? '';
const more = /<details[\s\S]*<\/details>/.exec(body)?.[0] ?? '';
const text = plain(body);
const footer = /<footer class="foot">[\s\S]*?<\/footer>/.exec(html)![0];
/** 「자세히 보기」의 이름표 → 글. */
const item = (name: string): string => plain(new RegExp(`<dt>${name}</dt>\\s*<dd>([\\s\\S]*?)</dd>\\s*(?=<dt>|</dl>)`).exec(more)?.[1] ?? '');

describe('여는 곳', () => {
  it('바닥글에서 연다', () => {
    expect(footer).toContain('<a class="foot__policy" href="#info-privacy" data-info-open="privacy">개인정보 처리방침</a>');
  });

  it('바닥글의 다른 링크와 색과 굵기로 구분한다(표준 개인정보 보호지침 제20조 제1항)', () => {
    const rule = /\.foot__policy \{([^}]*)\}/.exec(read('site/site.css'))![1]!;
    expect(rule).toMatch(/color: var\(--text-1\)/);
    expect(rule).toMatch(/font-weight: 700/);
  });

  it('버그 제보 창에서도 연다(이메일을 받는 자리)', () => {
    const bug = /<dialog[^>]*id="info-bug"[\s\S]*?<\/dialog>/.exec(html)![0];
    expect(bug).toMatch(/<a href="#info-privacy" data-info-open="privacy"[^>]*>개인정보 처리방침<\/a>/);
  });
});

describe('짧게(사용자 결정 2026-12-29)', () => {
  it('열자마자 보이는 글은 무엇을 받는지 · 어디에 쓰는지 · 지우는 법 · 물을 곳뿐이다', () => {
    const shown = plain(body.replace(more, ''));
    for (const says of ['닉네임, 비밀번호', '이메일(선택)', '계정을 지우면', 'werooring@gmail.com']) expect(shown).toContain(says);
    expect(shown.length).toBeLessThan(260);
  });

  it('나머지는 접어 두고, 펼쳐도 한 항목이 두세 문장을 넘지 않는다', () => {
    expect(more).toMatch(/^<details(?![^>]* open)[^>]*>\s*<summary>자세히 보기<\/summary>/);
    for (const [, dd] of more.matchAll(/<dd>([\s\S]*?)<\/dd>/g)) {
      const says = plain(dd!.replace(/<ul>[\s\S]*<\/ul>/, ''));
      expect(says.split(/(?<=[다요])\. /).length, says).toBeLessThanOrEqual(3);
    }
  });

  it('언제까지 답하겠다는 약속은 적지 않는다(사용자 결정 2026-12-29)', () => {
    expect(item('내 정보 요청')).toMatch(/메일로 보내 주세요\.$/);
    expect(text).not.toMatch(/\d+일 안에 답/);
  });
});

describe('법이 정한 항목(개인정보 보호법 제30조 제1항 · 시행령 제31조 제1항)', () => {
  it('빠진 항목이 없다', () => {
    const names = [...more.matchAll(/<dt>([^<]+)<\/dt>/g)].map((m) => m[1]);
    expect(names).toEqual([
      '보관 기간', // 보유 기간 · 파기(항목과 목적은 위에 보인다)
      '공개되는 것', // 제3자 제공
      '접속 주소',
      '쿠키', // 자동 수집 장치와 거부
      '내 정보 요청', // 정보주체의 권리와 행사 방법
      '만 14세 미만', // 법정대리인의 권리
      '지키는 법', // 안전성 확보 조치
      '해외 서버', // 위탁 · 국외 이전
      '근거 법령',
      '책임자', // 보호책임자와 연락처
      '상담 기관',
      '시행일',
    ]);
  });

  it('책임자의 이름은 바닥글과 같은 영문이고, 메일로 바로 쓸 수 있다', () => {
    expect(item('책임자')).toBe('Baek Kyun Shin, werooring@gmail.com');
    expect(text).not.toContain('신백균');
    expect(body).toContain('<a href="mailto:werooring@gmail.com">werooring@gmail.com</a>');
  });

  it('맡기는 곳마다 회사 · 나라 · 연락처 · 맡기는 일 · 보내는 정보 · 기간을 적고, 때와 방법 · 거부하는 방법을 적는다(제28조의8 제2항)', () => {
    const rows = [...more.matchAll(/<li>([\s\S]*?)<\/li>/g)].map((m) => m[1]!);
    expect(rows.map((r) => /<strong>([^<]+)<\/strong>/.exec(r)![1])).toEqual(['Vercel Inc.', 'Neon, LLC', 'Cloudflare, Inc.', 'Formspree, Inc.']);
    for (const r of rows) {
      expect(r).toMatch(/\((미국|싱가포르)[^)]*\)/);
      expect(r).toMatch(/[\w.]+@[\w.]+\.(com|io)/);
      expect(r, '기간').toMatch(/Vercel이 정한 기간|지울 때까지|닫힐 때까지|1년 안/);
    }
    expect(item('해외 서버')).toMatch(/쓸 때 암호화해 보냅니다/);
    expect(item('해외 서버')).toMatch(/원하지 않으시면/);
    expect(item('근거 법령')).toMatch(/제15조 제1항 제4호.*제6호.*제28조의8 제1항 제3호/);
  });

  it('브라우저가 곧장 잇는 곳(사이트 · 친구 방 · 제보)에는 접속 주소가 간다고 적는다', () => {
    const rows = [...more.matchAll(/<li>([\s\S]*?)<\/li>/g)].map((m) => plain(m[1]!));
    for (const r of rows.filter((x) => !x.startsWith('Neon'))) expect(r).toContain('접속 주소');
  });

  it('시행일을 적는다', () => {
    expect(item('시행일')).toMatch(/^20\d\d년 \d{1,2}월 \d{1,2}일/);
  });
});

describe('적은 말이 게임이 실제로 하는 일과 맞는다', () => {
  it('쿠키는 둘이고 1년이다', () => {
    const token = read('server/auth/token.ts');
    expect([...token.matchAll(/export const \w+_COOKIE = '/g)]).toHaveLength(2);
    expect(token).toContain('const YEAR_SEC = 365 * 24 * 3600;');
    expect(item('쿠키')).toMatch(/두 가지.*1년/);
  });

  it('방문 수는 쿠키 없이, 누구인지 알 수 없게 센다', () => {
    expect(item('쿠키')).toContain('방문 수는 쿠키 없이, 누구인지 알 수 없게 셉니다.');
    // 공식 스크립트에 쿠키를 켜거나 사람을 가리키는 값(identify · group)을 넘기지 않는다. 주소의 ? 뒤(초대 코드)도 뺀다(site/visits.test.ts)
    const asks = [...read('site/visits.ts').matchAll(/window\.va\??\.?\('(\w+)'/g)].map((m) => m[1]);
    expect(asks).toEqual(['beforeSend', 'pageview', 'pageview']);
  });

  it('바깥 분석 도구를 더하면 이 글도 다시 본다 — 랜딩과 게임이 스크립트로 받는 것은 이것뿐이다', () => {
    const scripts = ['site/main.ts', 'site/visits.ts', 'site/index.html', 'index.html'].flatMap((f) => [...read(f).matchAll(/(?:script\.src = |<script[^>]*\ssrc=)['"]([^'"]+)/g)].map((m) => m[1]!));
    expect(scripts.sort()).toEqual(['./main.ts', '/_vercel/insights/script.js', '/src/main.ts']);
  });

  it('접속 주소는 바꾼 값으로 한 시간만 둔다', () => {
    expect(read('server/limits.ts')).toContain("DELETE FROM limits WHERE at < now() - interval '1 hour'");
    expect(item('접속 주소')).toMatch(/알아볼 수 없게 바꿔.*한 시간이 지난 뒤 지웁니다/);
  });

  it('친구 방은 길어야 6시간, 방 코드는 이틀', () => {
    const rooms = read('server/rooms.ts');
    expect(rooms).toContain("interval '6 hours'");
    expect(rooms).toContain("interval '48 hours'");
    expect(item('보관 기간')).toMatch(/길어야 6시간/);
    expect(item('보관 기간')).toMatch(/방 코드는 이틀/);
  });

  it('DB에 두는 표가 늘면 이 글도 다시 본다', () => {
    const tables = [...read('server/db/schema.ts').matchAll(/CREATE TABLE IF NOT EXISTS (\w+)/g)].map((m) => m[1]);
    expect(tables).toEqual(['players', 'sessions', 'records', 'race_results', 'rooms', 'limits']);
  });

  it('제보 창이 보내는 칸이 늘면 이 글도 다시 본다', () => {
    const form = /<form class="bug"[\s\S]*?<\/form>/.exec(html)![0];
    const names = [...form.matchAll(/ name="([^"]+)"/g)].map((m) => m[1]);
    expect(names).toEqual(['message', 'where', 'email', 'browser', 'subject', '_gotcha']);
  });
});

describe('말투', () => {
  it('사실을 알리는 글이라 「-습니다」체이고, 문단은 마침표로 끝난다', () => {
    expect(text).not.toMatch(/(?:어요|아요|해요|예요|에요|돼요|가요|여요)[.\s]/);
    for (const p of [...body.matchAll(/<p[^>]*>([\s\S]*?)<\/p>/g)].map((m) => plain(m[1]!))) expect(p, p).toMatch(/[다요]\.$/);
  });
});
