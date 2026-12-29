import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * 개인정보 처리방침(site/index.html의 #info-privacy 창). 법이 정한 항목이 빠지지 않았는지와, 적은 말이 게임이 실제로 하는 일과 맞는지 본다 —
 * 받는 것 · 보관 기간 · 맡기는 곳을 바꾸면 여기서 걸려 글도 같이 고치게 한다.
 */
const html = readFileSync('site/index.html', 'utf8').replace(/<!--[\s\S]*?-->/g, '');
const read = (path: string): string => readFileSync(path, 'utf8');
const dialog = /<dialog[^>]*id="info-privacy"[\s\S]*?<\/dialog>/.exec(html)?.[0] ?? '';
const text = dialog.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
const footer = /<footer class="foot">[\s\S]*?<\/footer>/.exec(html)![0];
const headings = [...dialog.matchAll(/<h3>([^<]+)<\/h3>/g)].map((m) => m[1]);
/** 제목 아래의 글(다음 제목 앞까지). */
const under = (heading: string): string => (dialog.split(`<h3>${heading}</h3>`)[1] ?? '').split('<h3>')[0]!.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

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

describe('법이 정한 항목(개인정보 보호법 제30조 제1항 · 시행령 제31조 제1항)', () => {
  it('제목마다 한 묶음이고, 빠진 항목이 없다', () => {
    expect(headings).toEqual([
      '받는 정보와 보관 기간', // 목적 · 항목 · 보유 기간
      '다른 사람에게 보이는 정보', // 제3자 제공
      '정보를 맡기는 곳', // 위탁 · 국외 이전
      '보기 · 고치기 · 지우기', // 파기 · 정보주체의 권리
      '만 14세 미만', // 법정대리인의 권리
      '쿠키와 브라우저 저장', // 자동 수집 장치와 거부
      '안전하게 지키는 방법', // 안전성 확보 조치
      '책임자와 문의', // 보호책임자와 연락처
    ]);
  });

  it('책임자의 이름은 바닥글과 같은 영문이고, 메일로 바로 쓸 수 있다', () => {
    expect(under('책임자와 문의')).toContain('Baek Kyun Shin');
    expect(text).not.toContain('신백균');
    expect(dialog).toContain('<a href="mailto:werooring@gmail.com">werooring@gmail.com</a>');
  });

  it('맡기는 곳마다 회사 · 연락처 · 나라 · 맡기는 일 · 보내는 정보 · 기간을 적고, 때와 방법 · 거부하는 방법을 적는다(제28조의8 제2항)', () => {
    const rows = [...dialog.matchAll(/<li class="policy__firm">([\s\S]*?)<\/li>/g)].map((m) => m[1]!);
    expect(rows.map((r) => /<strong>([^<]+)<\/strong>/.exec(r)![1])).toEqual(['Vercel Inc.', 'Neon, LLC', 'Cloudflare, Inc.', 'Formspree, Inc.']);
    for (const r of rows) {
      expect(r).toMatch(/[\w.]+@[\w.]+\.(com|io)/);
      for (const label of ['나라', '맡기는 일', '보내는 정보', '보관']) expect(r).toContain(`<dt>${label}</dt>`);
    }
    expect(under('정보를 맡기는 곳')).toMatch(/암호화/);
    expect(under('정보를 맡기는 곳')).toMatch(/해외로 보내는 것을 원하지 않으시면/);
  });

  it('브라우저가 곧장 잇는 곳(사이트 · 친구 방 · 제보)에는 접속 주소가 간다고 적는다', () => {
    const rows = [...dialog.matchAll(/<li class="policy__firm">([\s\S]*?)<\/li>/g)].map((m) => m[1]!);
    for (const r of rows.filter((x) => !x.includes('Neon'))) expect(/<dt>보내는 정보<\/dt><dd>([^<]*)/.exec(r)![1], r).toMatch(/^접속 주소, /);
  });

  it('시행일을 적는다', () => {
    expect(text).toMatch(/20\d\d년 \d{1,2}월 \d{1,2}일부터 시행합니다\./);
  });
});

describe('적은 말이 게임이 실제로 하는 일과 맞는다', () => {
  it('쿠키는 둘이고 1년이다', () => {
    const token = read('server/auth/token.ts');
    expect([...token.matchAll(/export const \w+_COOKIE = '/g)]).toHaveLength(2);
    expect(token).toContain('const YEAR_SEC = 365 * 24 * 3600;');
    expect(under('쿠키와 브라우저 저장')).toMatch(/쿠키는 두 가지입니다/);
    expect(under('쿠키와 브라우저 저장').match(/1년/g)).toHaveLength(2);
  });

  it('접속 주소는 바꾼 값으로 한 시간만 둔다', () => {
    expect(read('server/limits.ts')).toContain("DELETE FROM limits WHERE at < now() - interval '1 hour'");
    expect(under('받는 정보와 보관 기간')).toMatch(/접속 주소\(IP\)[^.]*알아볼 수 없게 바꿔[^.]*한 시간이 지난 뒤 지웁니다/);
  });

  it('친구 방은 길어야 6시간, 방 코드는 이틀', () => {
    const rooms = read('server/rooms.ts');
    expect(rooms).toContain("interval '6 hours'");
    expect(rooms).toContain("interval '48 hours'");
    expect(under('받는 정보와 보관 기간')).toMatch(/길어야 6시간/);
    expect(under('받는 정보와 보관 기간')).toMatch(/이틀/);
  });

  it('DB에 두는 표가 늘면 이 글도 다시 본다', () => {
    const tables = [...read('server/db/schema.ts').matchAll(/CREATE TABLE IF NOT EXISTS (\w+)/g)].map((m) => m[1]);
    expect(tables).toEqual(['players', 'sessions', 'records', 'race_results', 'rooms', 'limits']);
  });

  it('제보 창이 보내는 칸이 늘면 이 글도 다시 본다', () => {
    const form = /<form class="bug"[\s\S]*?<\/form>/.exec(html)![0];
    const names = [...form.matchAll(/ name="([^"]+)"/g)].map((m) => m[1]);
    expect(names).toEqual(['message', 'where', 'email', 'browser', 'subject', '_gotcha']);
    expect(under('받는 정보와 보관 기간')).toMatch(/이메일\(선택\)/);
  });
});

describe('말투', () => {
  it('사실을 알리는 글이라 「-습니다」체이고, 문장은 마침표로 끝난다', () => {
    expect(text).not.toMatch(/(?:어요|아요|해요|예요|에요|돼요|가요|여요)[.\s]/);
    for (const p of [...dialog.matchAll(/<p[^>]*>([\s\S]*?)<\/p>/g)].map((m) => m[1]!.replace(/<[^>]+>/g, '').trim())) expect(p, p).toMatch(/[다요]\.$|\.com$/);
  });
});
