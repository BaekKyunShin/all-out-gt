// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { TRACKS } from '../../data/tracks';
import type { Board, BoardRow } from '../../online/types';
import { TRACK_MAP_H } from '../kit/parts';
import { trackHeadData } from '../menu/screens/setupModel';
import { boardView } from './boardModel';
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

function mount(board: Board): LeaderboardView {
  document.body.replaceChildren();
  const v = new LeaderboardView(document.body, { onTab: () => {}, onRetry: () => {} });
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

  it('내 줄은 화면 읽기에도 「현재 항목」으로 알린다(aria-current — 흰 판은 눈에만 보이니까). 다른 줄에는 없다', () => {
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
