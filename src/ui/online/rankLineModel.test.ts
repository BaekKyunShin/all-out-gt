import { describe, expect, it } from 'vitest';
import { RANK_TEXT, rankLineView, resultLKey, showsRankLine } from './rankLineModel';

describe('순위 줄을 내는 판 — 첫 기록·신기록만', () => {
  it('이 차로만 빠른 판·그 차로 처음 달린 판·못 깬 판에는 줄이 없다(올리기는 뒤에서 그대로)', () => {
    expect(showsRankLine('first')).toBe(true);
    expect(showsRankLine('best')).toBe(true);
    for (const k of ['carBest', 'slower', 'close', 'tie', 'unsaved'] as const) expect(showsRankLine(k)).toBe(false);
    expect(rankLineView({ kind: 'rank', rank: 12, prevRank: 12, total: 40, lapMs: 1 }, 'carBest')).toBeUndefined();
    expect(rankLineView({ kind: 'login' }, 'slower')).toBeUndefined();
  });
});

describe('rankLineView — 결과 판의 순위 줄', () => {
  it('상태가 없으면 줄도 없다(올리지 않는 판)', () => {
    expect(rankLineView(undefined, 'best')).toBeUndefined();
  });

  it('기다리는 동안은 자리만', () => {
    expect(rankLineView({ kind: 'pending' }, 'best')).toEqual({ kind: 'pending' });
  });

  it('오름: 이전 순위와 오른 폭', () => {
    expect(rankLineView({ kind: 'rank', rank: 12, prevRank: 37, total: 1284, lapMs: 91_990 }, 'best')).toEqual({
      kind: 'rank',
      rank: '12',
      rankN: 12,
      total: '1,284명',
      move: { from: '37', fromN: 37, by: '25' },
    });
  });

  it('처음 오름(이전 순위 없음)은 등장', () => {
    expect(rankLineView({ kind: 'rank', rank: 12, total: 1284, lapMs: 1 }, 'first')).toEqual({ kind: 'rank', rank: '12', rankN: 12, total: '1,284명', debut: true });
  });

  it('그대로면 지금 순위만', () => {
    expect(rankLineView({ kind: 'rank', rank: 12, prevRank: 12, total: 40, lapMs: 1 }, 'best')).toEqual({ kind: 'rank', rank: '12', rankN: 12, total: '40명' });
  });

  it('내려감(올리는 사이 남이 앞지른 경합)도 딱지 없이 숫자만 — 신기록 순간에 ▼를 보이지 않는다', () => {
    expect(rankLineView({ kind: 'rank', rank: 12, prevRank: 10, total: 40, lapMs: 1 }, 'best')).toEqual({ kind: 'rank', rank: '12', rankN: 12, total: '40명' });
  });

  it('1~3위도 숫자만 — 메달은 전체 순위 화면에만(사용자 결정 2026-12-13)', () => {
    expect(rankLineView({ kind: 'rank', rank: 1, prevRank: 3, total: 40, lapMs: 1 }, 'best')).toEqual({
      kind: 'rank',
      rank: '1',
      rankN: 1,
      total: '40명',
      move: { from: '3', fromN: 3, by: '2' },
    });
    expect(rankLineView({ kind: 'rank', rank: 3, total: 40, lapMs: 1 }, 'first')).toEqual({ kind: 'rank', rank: '3', rankN: 3, total: '40명', debut: true });
  });

  it('로그인 전: 이유만(키는 조작 안내 줄에)', () => {
    expect(rankLineView({ kind: 'login' }, 'first')).toEqual({ kind: 'login', text: RANK_TEXT.login });
  });

  it('못 올림·새 버전·확인 안 됨은 한 줄 안내', () => {
    expect(rankLineView({ kind: 'failed' }, 'best')).toEqual({ kind: 'note', text: RANK_TEXT.failed });
    expect(rankLineView({ kind: 'version' }, 'best')).toEqual({ kind: 'note', text: '새 버전이 나왔습니다. 새로 고침하고 다시 달려 주세요' });
    expect(rankLineView({ kind: 'rejected' }, 'best')).toEqual({ kind: 'note', text: '기록을 확인하지 못해 순위에 올리지 않았습니다' });
  });

  it('화면에 「타임 트라이얼」·「고스트」를 쓰지 않는다', () => {
    for (const t of Object.values(RANK_TEXT)) expect(t).not.toMatch(/타임 ?트라이얼|고스트/);
  });
});

describe('resultLKey — 결과 화면(기록 도전)의 L 키', () => {
  const RANK = { kind: 'rank', rank: 12, prevRank: 37, total: 1284, lapMs: 91_990 } as const;

  it('로그인 전 + 로그인을 권하는 판(첫 기록·신기록의 login) → 로그인', () => {
    expect(resultLKey({ kind: 'login' }, 'first', false)).toBe('login');
    expect(resultLKey({ kind: 'login' }, 'best', false)).toBe('login');
  });

  it('로그인 전 + 순위 줄이 없는 판(이 차로만 빠른 판 · 못 깬 판)은 login 상태여도 키 없음 — 판에 로그인 안내가 없다', () => {
    for (const k of ['carBest', 'slower', 'close', 'tie', 'unsaved'] as const) expect(resultLKey({ kind: 'login' }, k, false), k).toBeNull();
  });

  it('로그인 전 + 순위 상태가 없거나(올리지 않는 판) login이 아니면 키 없음', () => {
    expect(resultLKey(undefined, 'best', false)).toBeNull();
    expect(resultLKey(undefined, undefined, false)).toBeNull();
    for (const s of [{ kind: 'pending' }, { kind: 'failed' }, { kind: 'version' }, { kind: 'rejected' }, RANK] as const) {
      expect(resultLKey(s, 'best', false), s.kind).toBeNull();
    }
  });

  it('로그인했으면 어떤 판이든(순위 상태가 없는 느린 판도) 그 코스의 전체 순위', () => {
    for (const k of ['first', 'best', 'carBest', 'slower', 'close', 'tie', 'unsaved'] as const) expect(resultLKey(undefined, k, true), k).toBe('board');
    for (const s of [{ kind: 'pending' }, { kind: 'failed' }, { kind: 'version' }, { kind: 'rejected' }, { kind: 'login' }, RANK] as const) {
      expect(resultLKey(s, 'best', true), s.kind).toBe('board');
    }
  });

  it('결과 판이 없으면(결과 종류도 모름) 키 없음', () => {
    expect(resultLKey(undefined, undefined, true)).toBeNull();
  });
});
