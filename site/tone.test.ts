import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { SOFTWARE_NOTICE } from '../src/ui/copy';

/**
 * 랜딩의 말투와 마침표(사용자 결정 2026-12-25).
 * - 사실·규칙을 알리는 글(자주 묻는 질문의 답 · 알림 · 창)은 「-습니다」체, 가볍게 권하는 짧은 글(조작법 · 빈 자리 · 단추 옆)은 「-해요」체로 둔다.
 *   한 묶음 안에서는 섞지 않는다. 「-나요?」로 묻는 말과 「-세요」로 권하는 말은 어느 쪽에나 쓴다.
 * - 제목 · 단추 · 한 줄 알림 · 빈 자리를 채우는 짧은 말에는 마침표가 없고, 설명하는 글과 두 문장이 넘는 글에는 있다.
 */
const html = readFileSync('site/index.html', 'utf8').replace(/<!--[\s\S]*?-->/g, '');
const main = readFileSync('site/main.ts', 'utf8');
const HAEYO = /(?:어요|아요|해요|예요|에요|돼요|가요|여요)[.\s]|(?:어요|아요|해요|예요|에요|돼요|가요|여요)$/;
/** 그 class를 단 태그 안의 글. */
const text = (cls: string): string => new RegExp(`class="[^"]*\\b${cls}\\b[^"]*"[^>]*>([^<]+)<`).exec(html)![1]!.trim();

describe('말투 — 사실과 규칙을 알리는 글은 「-습니다」체', () => {
  const answers = [...html.matchAll(/<details[^>]*><summary>([^<]+)<\/summary><p>([^<]+)<\/p>/g)].map((m) => [m[1]!, m[2]!] as const);

  it('자주 묻는 질문의 답은 모두 같은 말투이고 마침표로 끝난다', () => {
    expect(answers.length).toBeGreaterThanOrEqual(7);
    for (const [q, a] of answers) {
      expect(a, q).not.toMatch(HAEYO);
      expect(a, q).toMatch(/(?:니다|세요)\.$/);
    }
  });

  it('README의 답과 AI 검색용 소개(llms.txt)도 같은 말투다', () => {
    const readme = readFileSync('README.md', 'utf8');
    // README에는 친구 방 답의 채팅 문장이 없다 — 첫 문장으로 견준다
    for (const [q, a] of answers) expect(readme, q).toContain(a.split('. ').slice(0, 2).join('. ').replace(/\.$/, ''));
    expect(readFileSync('public/llms.txt', 'utf8')).not.toMatch(HAEYO);
  });

  it('로그아웃 알림과 3D를 못 그리는 브라우저 안내', () => {
    expect(main).toContain("showToast(ok ? '로그아웃했습니다' : '로그아웃하지 못했습니다. 잠시 뒤 다시 눌러 주세요.')");
    expect(html).toContain('<h2 id="sheet-title">이 브라우저는 3D 화면을 지원하지 않습니다</h2>');
  });

  it('그래픽 가속이 꺼진 PC 안내: 창에서는 두 문장이라 마침표를 붙이고(openSheet), 줄마다 한마디인 게임 로딩 화면에는 없다', () => {
    const { title, lines, act } = SOFTWARE_NOTICE;
    for (const t of [title, ...lines, act]) {
      expect(t).not.toMatch(HAEYO);
      expect(t).not.toMatch(/\.$/);
    }
    // 두 창의 단추는 같은 말이다
    expect(html).toContain(`data-anyway>${act}</a>`);
  });
});

describe('마침표 — 짧은 한마디에는 없고, 두 문장이 넘으면 있다', () => {
  it.each(['records__hint', 'gallery__line', 'empty', 'strip__sub'])('.%s: 없음', (cls) => {
    expect(text(cls)).not.toMatch(/\.$/);
  });

  // 휴대폰 첫 화면의 두 문장(.hero__note)은 굵은 주소가 끼어 있어 copyLink.test.ts가 통째로 본다
  it.each(['block__lead', 'sheet__body'])('.%s: 있음', (cls) => {
    expect(text(cls)).toMatch(/\.$/);
  });
});
