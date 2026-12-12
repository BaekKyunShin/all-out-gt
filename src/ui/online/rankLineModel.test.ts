import { describe, expect, it } from 'vitest';
import { RANK_TEXT, rankLineView } from './rankLineModel';

describe('rankLineView — 결과 판의 순위 줄', () => {
  it('없으면 줄도 없다(올리지 않는 판)', () => {
    expect(rankLineView(undefined)).toBeUndefined();
  });

  it('기다리는 동안은 자리만', () => {
    expect(rankLineView({ kind: 'pending' })).toEqual({ kind: 'pending' });
  });

  it('오름: 이전 순위 → 지금 순위 + 오른 폭', () => {
    expect(rankLineView({ kind: 'rank', rank: 12, prevRank: 37, total: 1284, lapMs: 91_990 })).toEqual({
      kind: 'rank',
      rank: '12',
      total: '1,284명',
      move: { dir: 'up', from: '37', by: '25' },
    });
  });

  it('처음 오름(이전 순위 없음)은 등장', () => {
    expect(rankLineView({ kind: 'rank', rank: 12, total: 1284, lapMs: 1 })).toEqual({ kind: 'rank', rank: '12', total: '1,284명', debut: true });
  });

  it('그대로면 지금 순위만', () => {
    expect(rankLineView({ kind: 'rank', rank: 12, prevRank: 12, total: 40, lapMs: 1 })).toEqual({ kind: 'rank', rank: '12', total: '40명' });
  });

  it('내려감(그사이 남이 앞질렀다)도 숨기지 않는다', () => {
    expect(rankLineView({ kind: 'rank', rank: 12, prevRank: 10, total: 40, lapMs: 1 })).toEqual({
      kind: 'rank',
      rank: '12',
      total: '40명',
      move: { dir: 'down', from: '10', by: '2' },
    });
  });

  it('1위는 따로 표시한다', () => {
    expect(rankLineView({ kind: 'rank', rank: 1, prevRank: 3, total: 40, lapMs: 1 })).toMatchObject({ top: true });
    expect(rankLineView({ kind: 'rank', rank: 2, prevRank: 3, total: 40, lapMs: 1 })).not.toHaveProperty('top');
  });

  it('로그인 전: 안내 + 키', () => {
    expect(rankLineView({ kind: 'login' }, 'L')).toEqual({ kind: 'login', text: RANK_TEXT.login, key: 'L' });
  });

  it('못 올림·새 버전·확인 안 됨은 한 줄 안내', () => {
    expect(rankLineView({ kind: 'failed' })).toEqual({ kind: 'note', text: RANK_TEXT.failed });
    expect(rankLineView({ kind: 'version' })).toEqual({ kind: 'note', text: RANK_TEXT.version });
    expect(rankLineView({ kind: 'rejected' })).toEqual({ kind: 'note', text: RANK_TEXT.rejected });
  });

  it('화면에 「타임 트라이얼」·「고스트」를 쓰지 않는다', () => {
    for (const t of Object.values(RANK_TEXT)) expect(t).not.toMatch(/타임 ?트라이얼|고스트/);
  });
});
