// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { TRACKS } from '../../data/tracks';
import type { Board, BoardRow } from '../../online/types';
import { PICK_NOTE } from '../copy';
import { TRACK_MAP_H } from '../kit/parts';
import { trackHeadData } from '../menu/screens/setupModel';
import { boardView, pickLines, type BoardLine } from './boardModel';
import { LeaderboardView, type LeaderboardData } from './leaderboardView';

const row = (rank: number, over: Partial<BoardRow> = {}): BoardRow => ({
  rank,
  nickname: `선수${rank}`,
  lapMs: 90_000 + rank * 100,
  carId: 'ferrari-812-competizione',
  assists: 2,
  me: false,
  ...over,
});

const TRACK = trackHeadData(TRACKS.find((t) => t.id === 'coast')!, TRACK_MAP_H.sm);

function data(board: Board): LeaderboardData {
  return { track: TRACK, surface: '마른 노면', tab: 'all', state: { kind: 'board', view: boardView(board) } };
}

function mount(board: Board, onPick?: (l: BoardLine) => void): LeaderboardView {
  document.body.replaceChildren();
  const v = new LeaderboardView(document.body, { onTab: () => {}, onRetry: () => {}, ...(onPick ? { onPick } : {}) });
  v.set(data(board));
  return v;
}

const rankCells = (v: LeaderboardView): HTMLElement[] => [...v.el.querySelectorAll<HTMLElement>('.ol-lb__row .ol-lb__rank')];

describe('LeaderboardView — 순위 칸', () => {
  it('1~3위는 숫자 + 메달(숫자가 먼저 — 화면 읽기는 「1 금메달」, 메달은 CSS로 숫자 왼쪽에), 4위부터는 숫자만', () => {
    const v = mount({ top: [1, 2, 3, 4].map((r) => row(r)), total: 4 });
    const cells = rankCells(v);
    expect(cells.map((c) => [...c.children].map((e) => e.className))).toEqual([
      ['ol-lb__n', 'ol-medal'],
      ['ol-lb__n', 'ol-medal'],
      ['ol-lb__n', 'ol-medal'],
      ['ol-lb__n'],
    ]);
    expect(cells.map((c) => c.querySelector('.ol-lb__n')!.textContent)).toEqual(['1', '2', '3', '4']);
    expect(cells.map((c) => c.querySelector<HTMLElement>('.ol-medal')?.dataset.place)).toEqual(['1', '2', '3', undefined]);
  });

  it('숫자 글꼴(k-num)은 칸에 — 내 줄의 굵기(700)를 칸에서 물려받는다', () => {
    const v = mount({ top: [row(1, { me: true }), row(2)], total: 2 });
    for (const c of rankCells(v)) expect(c.classList.contains('k-num')).toBe(true);
    expect(v.el.querySelector('.ol-lb__n.k-num')).toBeNull();
  });

  it('내 줄은 화면 읽기에도 「현재 항목」으로 알린다(aria-current — 내 줄 판은 눈에만 보이니까). 다른 줄에는 없다', () => {
    const v = mount({ top: [row(1), row(2, { me: true }), row(3)], total: 3 });
    const rows = [...v.el.querySelectorAll<HTMLElement>('.ol-lb__row')];
    expect(rows.map((r) => r.getAttribute('aria-current'))).toEqual([null, 'true', null]);
  });

  it('10위 밖의 내 줄(⋮ 뒤)도 aria-current를 단다', () => {
    const top = Array.from({ length: 10 }, (_, i) => row(i + 1));
    const v = mount({ top, me: row(37, { me: true }), total: 50 });
    const current = [...v.el.querySelectorAll<HTMLElement>('.ol-lb__row[aria-current="true"]')];
    expect(current).toHaveLength(1);
    expect(current[0]!.querySelector('.ol-lb__n')!.textContent).toBe('37');
  });

  it('모든 차 탭의 등급 글자는 「S 등급」으로 읽힌다(차고·탭과 같은 낱말 — 「클래스」가 아니다)', () => {
    const v = mount({ top: [row(1)], total: 1 });
    expect([...v.el.querySelectorAll('.ol-cls')].map((e) => [e.textContent, e.getAttribute('aria-label')])).toEqual([['S', 'S 등급']]);
  });

  it('다시 그려도 메달 그라데이션 id가 겹치지 않는다', () => {
    const v = mount({ top: [1, 2, 3].map((r) => row(r)), total: 3 });
    v.set(data({ top: [1, 2, 3].map((r) => row(r)), total: 3 }));
    const ids = [...document.querySelectorAll('linearGradient')].map((g) => g.id);
    expect(ids).toHaveLength(3);
    expect(new Set(ids).size).toBe(3);
  });
});

const TOP = Array.from({ length: 10 }, (_, i) => row(i + 1));
/** 37위 나 + 36위(바로 위). */
const OUT: Board = { top: TOP, above: row(36, { nickname: '해안도로' }), me: row(37, { nickname: '달리는거북이', me: true }), total: 1284 };

describe('LeaderboardView — 내 바로 위 줄(1-c)', () => {
  const nicks = (v: LeaderboardView): string[] => v.rows.map((r) => r.querySelector('.ol-lb__nick')!.textContent ?? '');

  it('37위: 10명 → 「⋮」 → 36위 → 37위(나). 그린 줄(rows)과 그 줄 값(lines)은 고를 줄 목록(pickLines)과 같은 차례', () => {
    const v = mount(OUT);
    const order = [...v.el.querySelectorAll('.ol-lb__table > *')].map((e) => (e.classList.contains('ol-lb__more') ? '⋮' : (e.querySelector('.ol-lb__nick')?.textContent ?? 'cols')));
    expect(order).toEqual(['cols', ...TOP.map((r) => r.nickname), '⋮', '해안도로', '달리는거북이']);
    expect(nicks(v)).toEqual(pickLines(boardView(OUT)).map((l) => l.nickname));
    expect(v.lines).toEqual(pickLines(boardView(OUT)));
    expect(v.rows.at(-1)!.classList.contains('is-me')).toBe(true);
  });

  it('11위·12위는 순위가 이어져 「⋮」 줄이 없다', () => {
    expect(mount({ top: TOP, me: row(11, { me: true }), total: 40 }).el.querySelector('.ol-lb__more')).toBeNull();
    const v = mount({ top: TOP, above: row(11), me: row(12, { me: true }), total: 40 });
    expect(v.el.querySelector('.ol-lb__more')).toBeNull();
    expect(nicks(v).slice(-2)).toEqual(['선수11', '선수12']);
  });

  it('줄을 고르는 손잡이(onPick)가 없으면 읽는 표: 줄은 포커스 대상(.k-f)이 아니다', () => {
    const v = mount(OUT);
    expect(v.rows).toHaveLength(12);
    expect(v.el.querySelector('.ol-lb__row.k-f')).toBeNull();
  });

  it('onPick이 있으면 줄마다 포커스 대상(.k-f, 탭 순서 밖) — 누르면 그 줄(닉네임 · 서버 랩 · 내 줄인지)로 부른다', () => {
    const picked: BoardLine[] = [];
    const v = mount(OUT, (l) => picked.push(l));
    expect(v.rows.every((r) => r.classList.contains('k-f') && r.tabIndex === -1)).toBe(true);
    v.rows[3]!.click();
    v.rows[10]!.click();
    v.rows[11]!.click();
    expect(picked.map((l) => [l.nickname, l.lapMs, l.me])).toEqual([
      ['선수4', 90_400, false],
      ['해안도로', 93_600, false],
      ['달리는거북이', 93_700, true],
    ]);
  });

  it('빈 막대 · 빈 순위표 · 못 불러옴이면 고를 줄이 없다', () => {
    const v = mount(OUT, () => {});
    v.set({ ...data(OUT), state: { kind: 'loading' } });
    expect([v.rows, v.lines]).toEqual([[], []]);
    v.set({ ...data(OUT), state: { kind: 'error' } });
    expect([v.rows, v.lines]).toEqual([[], []]);
    v.set(data({ top: [], total: 0 }));
    expect([v.rows, v.lines]).toEqual([[], []]);
  });
});

describe('LeaderboardView — 줄 고르기 안내(사용자 결정 3.6)', () => {
  const chips = (v: LeaderboardView): string[] => v.rows.map((r) => r.querySelector('.ol-lb__chip')?.textContent ?? '');
  const note = (v: LeaderboardView): string | undefined => v.el.querySelector('.ol-lb__note')?.textContent ?? undefined;

  it('줄을 고르는 판(onPick)은 data-pick — 줄마다 끝 칸에 키 칩 「Enter」 + 「도전」(내 줄도 같은 말, 화면 읽기는 건너뛴다 — 보이는 건 CSS가 포커스한 줄만)', () => {
    const v = mount(OUT, () => {});
    expect(v.el.dataset.pick).toBe('');
    expect(chips(v)).toEqual(Array<string>(12).fill('Enter도전'));
    for (const r of v.rows) {
      const chip = r.querySelector('.ol-lb__chip')!;
      expect(chip.getAttribute('aria-hidden')).toBe('true');
      expect(chip.querySelector('kbd.k-key')?.textContent).toBe('Enter');
      expect(r.lastElementChild).toBe(chip);
    }
  });

  it('표 아래 고정 안내 한 줄(사용자가 고른 문구 그대로) — 표 바로 다음(표가 가진 것은 줄뿐), 포커스를 따라 바뀌지 않는다', () => {
    const v = mount(OUT, () => {});
    expect(PICK_NOTE).toBe('랭킹에 있는 누구와도 겨룰 수 있습니다. 고른 사람이 달렸던 그대로 함께 달립니다');
    expect(note(v)).toBe(PICK_NOTE);
    expect(v.el.querySelector('.ol-lb__table')!.nextElementSibling).toBe(v.el.querySelector('.ol-lb__note'));
  });

  it('나 말고 아무도 없으면 안내 줄이 없다(자리는 CSS가 잡아 둔다) — 남이 하나라도 있으면(내 줄이 없어도) 있다', () => {
    expect(note(mount({ top: [row(1, { me: true })], me: row(1, { me: true }), total: 1 }, () => {}))).toBeUndefined();
    expect(note(mount({ top: [row(1)], total: 1 }, () => {}))).toBe(PICK_NOTE);
  });

  it('빈 막대 · 빈 순위표 · 못 불러옴에는 안내 줄이 없다', () => {
    const v = mount(OUT, () => {});
    v.set({ ...data(OUT), state: { kind: 'loading' } });
    expect(note(v)).toBeUndefined();
    v.set({ ...data(OUT), state: { kind: 'error' } });
    expect(note(v)).toBeUndefined();
    v.set(data({ top: [], total: 0 }));
    expect(note(v)).toBeUndefined();
  });

  it('읽는 표(onPick 없음)는 지금 모습 그대로: data-pick · 칩 · 안내 줄이 없다', () => {
    const v = mount(OUT);
    expect(v.el.dataset.pick).toBeUndefined();
    expect(v.el.querySelector('.ol-lb__chip')).toBeNull();
    expect(note(v)).toBeUndefined();
  });
});
