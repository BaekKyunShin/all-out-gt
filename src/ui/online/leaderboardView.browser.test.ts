import { afterEach, describe, expect, it } from 'vitest';
import { page } from 'vitest/browser';
import { TRACKS } from '../../data/tracks';
import type { Board, BoardRow } from '../../online/types';
import '../kit/tokens.css';
import '../kit/kit.css';
// 게임(main.ts)과 같은 전역 규칙(box-sizing: border-box 등) — 판 높이·열 폭이 게임과 같은 상자 모델에서 맞는지 본다.
import '../styles/global.css';
import { TRACK_MAP_H } from '../kit/parts';
import { trackHeadData } from '../menu/screens/setupModel';
import { boardView } from './boardModel';
import { LeaderboardView } from './leaderboardView';

/**
 * 랭킹 판의 짜임(실제 CSS): 줄을 고르는 판(onPick — 메뉴 랭킹)은 판 폭 그대로 열을 다시 나눠 끝에 칩 칸을 두고(A2), 줄 높이를 줄여
 * 표 아래 안내 줄 자리를 낸다(사용자 결정 3.6). 읽는 표(onPick 없음 — 시안 lab의 랭킹 화면 상태들)는 지금 모습 그대로.
 * 1920×1080에서 1u = 1px.
 */

const TRACK = trackHeadData(TRACKS.find((t) => t.id === 'coast')!, TRACK_MAP_H.sm);
const row = (rank: number, over: Partial<BoardRow> = {}): BoardRow => ({
  rank,
  nickname: `선수${rank}`,
  lapMs: 90_000 + rank * 100,
  carId: 'ferrari-812-competizione',
  assists: 2,
  me: false,
  ...over,
});
/** 가장 긴 순위표: 10명 + 「⋮」 + 36위(바로 위) + 37위(나). */
const LONGEST: Board = { top: Array.from({ length: 10 }, (_, i) => row(i + 1)), above: row(36), me: row(37, { me: true }), total: 1284 };

let view: LeaderboardView | undefined;
afterEach(async () => {
  view?.el.remove();
  view = undefined;
  await page.viewport(1280, 720);
});

/** 판을 띄운다(왼쪽 위 — 들어오는 연출은 끝낸다). */
function mount(pick: boolean, board: Board = LONGEST): LeaderboardView {
  const v = new LeaderboardView(document.body, { onTab: () => {}, onRetry: () => {}, ...(pick ? { onPick: () => {} } : {}) });
  v.set({ track: TRACK, surface: '마른 노면', tab: 'all', state: { kind: 'board', view: boardView(board) } });
  for (const a of document.getAnimations()) a.finish();
  view = v;
  return v;
}

const box = (el: Element): DOMRect => el.getBoundingClientRect();
/** 첫 줄 칸들의 폭(순위 · 닉네임 · 차 · 기록 · 차이 · (칩)), 반올림. */
const cols = (v: LeaderboardView): number[] => [...v.rows[0]!.querySelectorAll(':scope > .ol-lb__c')].map((c) => Math.round(box(c).width));

describe('랭킹 판 — 읽는 표(onPick 없음)는 지금 모습 그대로', () => {
  it('1920: 열 순위 66 · 닉네임 246 · 차 164 · 기록 116 · 차이 96, 줄 높이 42u, 메달 29u, 판 폭 840u', async () => {
    await page.viewport(1920, 1080);
    const v = mount(false);
    expect(cols(v)).toEqual([66, 246, 164, 116, 96]);
    expect(box(v.rows[0]!).height).toBeCloseTo(42, 0);
    expect(box(v.el.querySelector('.ol-medal')!).height).toBeCloseTo(29, 0);
    expect(box(v.el).width).toBeCloseTo(840, 0);
  });
});

describe('랭킹 판 — 건너뛴 순위 「⋮」', () => {
  /** 색의 불투명도(rgb면 1). */
  const alphaOf = (el: Element): number => Number(/rgba\(.*, ([\d.]+)\)/.exec(getComputedStyle(el).color)?.[1] ?? 1);

  for (const [w, h, rowH] of [[1920, 1080, 22], [1280, 720, 16.5]] as const) {
    it(`${w}: 빈칸으로 보이지 않게 위아래 순위 숫자보다 크고 밝다 — 줄 높이는 22u 그대로이고 글자가 줄을 넘지 않는다`, async () => {
      await page.viewport(w, h);
      const v = mount(true);
      const more = v.el.querySelector('.ol-lb__more')!;
      const dots = more.querySelector('.ol-lb__dots')!;
      const rank = v.rows[9]!.querySelector('.ol-lb__rank')!;
      expect(parseFloat(getComputedStyle(dots).fontSize)).toBeGreaterThan(parseFloat(getComputedStyle(rank).fontSize));
      expect(alphaOf(dots)).toBeGreaterThan(alphaOf(rank));
      expect(box(more).height).toBeCloseTo(rowH, 0);
      expect(box(dots).top).toBeGreaterThanOrEqual(box(more).top);
      expect(box(dots).bottom).toBeLessThanOrEqual(box(more).bottom);
    });
  }
});

describe('랭킹 판 — 줄을 고르는 판(A2: 판 폭 그대로 열 다시 나누기 + 끝 칩 칸)', () => {
  it('1920: 차 104 · 기록 88 · 차이 72 + 칩 칸 96(닉네임 칸은 그대로 246), 칩 앞 간격 32px, 판 폭은 읽는 표와 같다', async () => {
    await page.viewport(1920, 1080);
    const width = box(mount(false).el).width;
    view!.el.remove();
    const v = mount(true);
    expect(cols(v)).toEqual([66, 246, 104, 88, 72, 96]);
    expect(box(v.el).width).toBeCloseTo(width, 0);
    const r = v.rows[0]!;
    expect(box(r.querySelector('.ol-lb__chip .k-key')!).left - box(r.querySelector('.ol-lb__gap')!).right).toBeCloseTo(32, 0);
  });

  it('1024: 칩 앞 간격 24px', async () => {
    await page.viewport(1024, 768);
    const r = mount(true).rows[0]!;
    expect(box(r.querySelector('.ol-lb__chip .k-key')!).left - box(r.querySelector('.ol-lb__gap')!).right).toBeCloseTo(24, 0);
  });

  it('줄 높이 42u → 38u · 메달 29u → 26u(안내 줄 자리를 내도 판 높이는 그대로 — 1024는 반올림으로 1px 안)', async () => {
    await page.viewport(1920, 1080);
    const v = mount(true);
    expect(box(v.rows[0]!).height).toBeCloseTo(38, 0);
    expect(box(v.el.querySelector('.ol-medal')!).height).toBeCloseTo(26, 0);
    for (const [w, h] of [
      [1920, 1080],
      [1280, 720],
      [1024, 768],
    ] as const) {
      await page.viewport(w, h);
      view!.el.remove();
      const read = box(mount(false).el).height;
      view!.el.remove();
      const pick = box(mount(true).el).height;
      expect(Math.abs(pick - read), `${w}×${h}`).toBeLessThanOrEqual(1);
    }
  });

  it('안내 줄: 마지막 줄 바로 아래, 글자는 닉네임 칸 시작에 · --fs-16 · 흰빛 88% · 위 구분선 없음', async () => {
    await page.viewport(1920, 1080);
    const v = mount(true);
    const note = v.el.querySelector('.ol-lb__note')!;
    const glyphs = document.createRange();
    glyphs.selectNodeContents(note);
    const text = glyphs.getBoundingClientRect();
    const last = box(v.rows.at(-1)!);
    expect(text.left).toBeCloseTo(box(v.rows[0]!.querySelector('.ol-lb__nick')!).left, 0);
    expect(box(note).top).toBeCloseTo(last.bottom, 0);
    // 마지막 줄과 글자 사이 약 20px(위 여백 20u + 글줄 안 위아래 여백)
    expect(text.top - last.bottom).toBeGreaterThan(18);
    expect(text.top - last.bottom).toBeLessThan(28);
    // 한 줄에 다 들어간다(말줄임 없이)
    expect(note.scrollWidth).toBeLessThanOrEqual(note.clientWidth);
    const css = getComputedStyle(note);
    expect(parseFloat(css.fontSize)).toBeCloseTo(16, 1);
    expect(css.color).toBe('rgba(244, 245, 241, 0.88)');
    expect(css.borderTopStyle).toBe('none');
    // 판 안: 판 아래 여백 위에서 끝난다
    expect(box(note).bottom).toBeLessThanOrEqual(box(v.el).bottom);
  });
});

describe('랭킹 판 — 화면 읽기(줄을 고르는 판에서만 Enter와 표 아래 안내 줄을 알린다)', () => {
  const noteOf = (v: LeaderboardView) => v.el.querySelector<HTMLElement>('.ol-lb__note');

  it('고를 줄마다 aria-keyshortcuts="Enter" · aria-describedby = 표 아래 안내 줄(다시 그려도 그 판의 안내 줄)', () => {
    const v = mount(true);
    const check = () => {
      const note = noteOf(v)!;
      expect(note.id).not.toBe('');
      expect(document.getElementById(note.id)).toBe(note);
      expect(v.rows.length).toBeGreaterThan(0);
      for (const r of v.rows) {
        expect(r.getAttribute('aria-describedby')).toBe(note.id);
        expect(r.getAttribute('aria-keyshortcuts')).toBe('Enter');
      }
    };
    check();
    v.set({ track: TRACK, surface: '마른 노면', tab: 'all', state: { kind: 'board', view: boardView(LONGEST) }, still: true });
    check();
  });

  it('판이 여럿이어도 안내 줄 id가 겹치지 않는다 — 줄은 제 판의 안내 줄을 가리킨다', () => {
    const a = mount(true);
    const b = new LeaderboardView(document.body, { onTab: () => {}, onRetry: () => {}, onPick: () => {} });
    try {
      b.set({ track: TRACK, surface: '마른 노면', tab: 'all', state: { kind: 'board', view: boardView(LONGEST) } });
      expect(noteOf(a)!.id).not.toBe(noteOf(b)!.id);
      expect(a.rows[0]!.getAttribute('aria-describedby')).toBe(noteOf(a)!.id);
      expect(b.rows[0]!.getAttribute('aria-describedby')).toBe(noteOf(b)!.id);
    } finally {
      b.el.remove();
    }
  });

  it('나 말고 아무도 없으면 안내 줄이 없고 aria-describedby도 걸지 않는다(없는 요소를 가리키지 않게) — Enter는 알린다', () => {
    const me = row(1, { me: true });
    const v = mount(true, { top: [me], me, total: 1 });
    expect(noteOf(v)).toBeNull();
    expect(v.rows).toHaveLength(1);
    expect(v.rows[0]!.hasAttribute('aria-describedby')).toBe(false);
    expect(v.rows[0]!.getAttribute('aria-keyshortcuts')).toBe('Enter');
  });

  it('읽는 표(onPick 없음)는 둘 다 없다', () => {
    const v = mount(false);
    for (const r of v.rows) {
      expect(r.hasAttribute('aria-describedby')).toBe(false);
      expect(r.hasAttribute('aria-keyshortcuts')).toBe(false);
    }
  });
});
