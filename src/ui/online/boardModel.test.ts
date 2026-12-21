import { describe, expect, it } from 'vitest';
import type { Board, BoardRow } from '../../online/types';
import { CLASS_TABS, boardView, countText, firstPick, gapText, pickLines } from './boardModel';

const row = (rank: number, lapMs: number, over: Partial<BoardRow> = {}): BoardRow => ({
  rank,
  nickname: `선수${rank}`,
  lapMs,
  carId: 'ferrari-812-competizione',
  assists: 2,
  me: false,
  ...over,
});

describe('gapText — 1위와의 차이', () => {
  it('화면에 찍힌 두 시각(ms 내림)의 차를 초 세 자리로', () => {
    expect(gapText(92_410.9, 91_990.2)).toBe('+0.420');
    expect(gapText(93_234, 92_000)).toBe('+1.234');
  });

  it('같은 시각은 +0.000 — 먼저 올린 사람이 위지만 차이는 없다', () => {
    expect(gapText(92_410.7, 92_410.1)).toBe('+0.000');
  });

  it('1분이 넘으면 분:초', () => {
    expect(gapText(152_410, 90_000)).toBe('+1:02.410');
  });
});

describe('countText — 숫자 묶음', () => {
  it('세 자리마다 쉼표', () => {
    expect(countText(7)).toBe('7');
    expect(countText(1284)).toBe('1,284');
    expect(countText(1_234_567)).toBe('1,234,567');
  });
});

describe('boardView — 순위표 한 장', () => {
  it('상위 줄: 순위·닉네임·시각·차이(1위는 없음)·짧은 차 이름·등급 — 주행 보조는 보이지 않는다', () => {
    const board: Board = { top: [row(1, 91_990), row(2, 92_410, { carId: 'porsche-911-gt3-rs', assists: 0 })], total: 2 };
    const v = boardView(board);
    expect(v.empty).toBe(false);
    expect(v.total).toBe('2명');
    expect(v.lines[0]).toMatchObject({ rank: '1', nickname: '선수1', time: '1:31.990', car: 'Ferrari 812', carClass: 'S', leader: true, podium: 1, me: false });
    expect(v.lines[0]!.gap).toBeUndefined();
    expect(v.lines[0]).not.toHaveProperty('assist');
    expect(v.lines[1]).toMatchObject({ rank: '2', time: '1:32.410', gap: '+0.420', car: '911 GT3 RS', carClass: 'A', leader: false, podium: 2 });
  });

  it('4위부터는 시상대가 아니다', () => {
    const board: Board = { top: [1, 2, 3, 4].map((r) => row(r, 90_000 + r * 100)), total: 4 };
    expect(boardView(board).lines.map((l) => l.podium)).toEqual([1, 2, 3, undefined]);
  });

  it('내 줄이 10위 안이면 그 줄에 표시하고 아래 줄은 없다', () => {
    const top = [1, 2, 3, 4].map((r) => row(r, 90_000 + r * 100, { me: r === 3 }));
    const v = boardView({ top, me: top[2], total: 4 });
    expect(v.lines.map((l) => l.me)).toEqual([false, false, true, false]);
    expect(v.meBelow).toBeUndefined();
  });

  it('내가 10위 밖이면 맨 아래 한 줄로(차이는 이 순위표의 1위와)', () => {
    const top = Array.from({ length: 10 }, (_, i) => row(i + 1, 90_000 + i * 100));
    const me = row(37, 95_500, { nickname: '나의닉네임', me: true });
    const v = boardView({ top, me, total: 1284 });
    expect(v.lines).toHaveLength(10);
    expect(v.meBelow).toMatchObject({ rank: '37', nickname: '나의닉네임', gap: '+5.500', me: true, leader: false });
    expect(v.total).toBe('1,284명');
  });

  it('줄마다 서버 랩(ms) 그대로 — 고르면 상대 선택에 싣는다(화면 글자는 내린 시각)', () => {
    const v = boardView({ top: [row(1, 91_990.37)], me: row(37, 95_402.6, { me: true }), total: 40 });
    expect(v.lines[0]).toMatchObject({ time: '1:31.990', lapMs: 91_990.37 });
    expect(v.meBelow).toMatchObject({ lapMs: 95_402.6 });
  });

  it('빈 순위표', () => {
    const v = boardView({ top: [], total: 0 });
    expect(v.empty).toBe(true);
    expect(v.lines).toEqual([]);
  });

  it('지금은 없는 차는 id를 그대로, 등급 없이', () => {
    const v = boardView({ top: [row(1, 90_000, { carId: 'old-car' })], total: 1 });
    expect(v.lines[0]).toMatchObject({ car: 'old-car' });
    expect(v.lines[0]).not.toHaveProperty('carClass');
  });

  it('등급 표시는 「전체」 탭에서만 — S·A·B 탭은 모든 줄이 같은 등급이라 뺀다', () => {
    const board: Board = { top: [row(1, 90_000)], me: row(20, 95_000, { me: true }), total: 30 };
    expect(boardView(board, 'all').lines[0]!.carClass).toBe('S');
    expect(boardView(board, 'S').lines[0]).not.toHaveProperty('carClass');
    expect(boardView(board, 'S').meBelow).not.toHaveProperty('carClass');
  });
});

describe('boardView — 내 바로 위 줄(상대로 고를 수 있다 — 1-c 설계 2-1)', () => {
  const top = Array.from({ length: 10 }, (_, i) => row(i + 1, 90_000 + i * 100));

  it('37위: 상위 10명 → 「⋮」(건너뛴 순위가 있다) → 36위 → 37위 나. 바로 위 줄의 차이도 이 순위표의 1위와', () => {
    const v = boardView({ top, above: row(36, 95_189.2, { nickname: '해안도로' }), me: row(37, 95_402.6, { nickname: '나의닉네임', me: true }), total: 1284 });
    expect(v.above).toMatchObject({ rank: '36', nickname: '해안도로', gap: '+5.189', me: false, leader: false });
    expect(v.meBelow).toMatchObject({ rank: '37', me: true });
    expect(v.skipped).toBe(true);
  });

  it('12위: 바로 위가 11위라 건너뛴 순위가 없다(「⋮」 없음) — 10명 → 11위 → 12위 나', () => {
    const v = boardView({ top, above: row(11, 91_100), me: row(12, 91_200, { me: true }), total: 40 });
    expect(v.above).toMatchObject({ rank: '11' });
    expect(v.skipped).toBe(false);
  });

  it('11위: 바로 위가 10위(상위 줄 안)라 따로 더하지 않고, 건너뛴 순위도 없다', () => {
    const v = boardView({ top, me: row(11, 91_100, { me: true }), total: 40 });
    expect(v.above).toBeUndefined();
    expect(v.meBelow).toMatchObject({ rank: '11' });
    expect(v.skipped).toBe(false);
  });

  it('바로 위 줄은 내 줄이 10위 밖에 설 때만 — 내 줄이 없거나 10위 안이면(서버가 잘못 보내도) 그리지 않는다', () => {
    const above = row(11, 91_100);
    expect(boardView({ top, above, total: 40 }).above).toBeUndefined();
    const mine = top.map((r) => (r.rank === 3 ? { ...r, me: true } : r));
    expect(boardView({ top: mine, me: mine[2], above, total: 40 }).above).toBeUndefined();
  });

  it('등급 탭(A)에서도 그 탭의 순위로: 14위 나 + 13위 바로 위, 그 사이 「⋮」 — 등급 글자는 빼고 차이는 이 탭의 1위와', () => {
    const tab = Array.from({ length: 10 }, (_, i) => row(i + 1, 92_000 + i * 100, { carId: 'porsche-911-gt3-rs' }));
    const v = boardView({ top: tab, above: row(13, 93_500, { carId: 'nissan-gtr-nismo' }), me: row(14, 93_700, { carId: 'porsche-911-gt3-rs', me: true }), total: 486 }, 'A');
    expect(v.skipped).toBe(true);
    expect(v.above).toMatchObject({ rank: '13', car: 'GT-R', gap: '+1.500' });
    expect(v.above).not.toHaveProperty('carClass');
    expect(pickLines(v).map((l) => l.rank).slice(-3)).toEqual(['10', '13', '14']);
  });

  it('10위 안이면 건너뛴 순위가 없다', () => {
    expect(boardView({ top: top.slice(0, 4), total: 4 }).skipped).toBe(false);
  });
});

describe('pickLines — ↑↓로 고를 수 있는 줄(화면 위에서 아래로)', () => {
  const top = Array.from({ length: 10 }, (_, i) => row(i + 1, 90_000 + i * 100));

  it('상위 줄 → 바로 위 → 내 줄(보이는 줄 모두 — 「⋮」는 줄이 아니다)', () => {
    const v = boardView({ top, above: row(36, 95_100), me: row(37, 95_402.6, { me: true }), total: 1284 });
    expect(pickLines(v).map((l) => l.rank)).toEqual(['1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '36', '37']);
    expect(pickLines(v).map((l) => l.me)).toEqual([...Array<boolean>(11).fill(false), true]);
  });

  it('내가 10위 안이면 상위 줄만(내 줄은 그 안에)', () => {
    const mine = top.map((r) => (r.rank === 3 ? { ...r, me: true } : r));
    expect(pickLines(boardView({ top: mine, me: mine[2], total: 10 })).map((l) => l.me)).toEqual([false, false, true, ...Array<boolean>(7).fill(false)]);
  });

  it('빈 순위표는 고를 줄이 없다', () => {
    expect(pickLines(boardView({ top: [], total: 0 }))).toEqual([]);
  });
});

describe('firstPick — 처음 포커스할 줄(사용자 결정 3.6: 내 바로 위 사람, 내가 1위면 내 줄, 없으면 1위 — 탭을 바꿔도 같다)', () => {
  const top = Array.from({ length: 10 }, (_, i) => row(i + 1, 90_000 + i * 100));
  const picked = (v: ReturnType<typeof boardView>): string => pickLines(v)[firstPick(v)]!.nickname;

  it('내 줄이 10위 밖이면 내 바로 위 줄(서버 above — 고를 줄 목록의 차례)', () => {
    const v = boardView({ top, above: row(36, 95_100), me: row(37, 95_402, { me: true }), total: 40 });
    expect(firstPick(v)).toBe(10);
    expect(picked(v)).toBe('선수36');
  });

  it('내가 11위면(바로 위 줄 없이 10위와 이어진다) 10위', () => {
    const v = boardView({ top, me: row(11, 91_050, { me: true }), total: 40 });
    expect(picked(v)).toBe('선수10');
  });

  it('내 줄이 10위 안이면 내 위 순위(3위면 2위)', () => {
    const mine = top.map((r) => (r.rank === 3 ? { ...r, me: true } : r));
    const v = boardView({ top: mine, me: mine[2], total: 10 });
    expect(firstPick(v)).toBe(1);
    expect(picked(v)).toBe('선수2');
  });

  it('내가 1위면 내 줄(위에 아무도 없다)', () => {
    const mine = top.map((r) => (r.rank === 1 ? { ...r, me: true } : r));
    const v = boardView({ top: mine, me: mine[0], total: 10 });
    expect(firstPick(v)).toBe(0);
    expect(pickLines(v)[0]!.me).toBe(true);
  });

  it('내 줄이 없으면(그 탭에 내 기록이 없다 · 로그아웃) 1위', () => {
    expect(firstPick(boardView({ top, total: 10 }))).toBe(0);
  });

  it('빈 순위표는 고를 줄이 없다(-1)', () => {
    expect(firstPick(boardView({ top: [], total: 0 }))).toBe(-1);
  });
});

describe('등급 탭', () => {
  it('탭은 전체 · S · A · B', () => {
    expect(CLASS_TABS.map((t) => t.label)).toEqual(['전체', 'S', 'A', 'B']);
  });
});
