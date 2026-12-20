import { describe, expect, it } from 'vitest';
import { RANK_TEXT, rankLineView, showsRankLine } from './rankLineModel';

describe('순위 줄을 내는 판 — 첫 기록·신기록(과 목표를 모르고 낸 판)만', () => {
  it('이 차로만 빠른 판·그 차로 처음 달린 판·못 깬 판에는 줄이 없다(올리기는 뒤에서 그대로)', () => {
    expect(showsRankLine('first')).toBe(true);
    expect(showsRankLine('best')).toBe(true);
    // 첫 기록인지 모르는 판: 순위가 바뀌었는지는 올리기 답이 말한다(서버에 더 빠른 기록이 있으면 순위 그대로 — 「12위」)
    expect(showsRankLine('unknown')).toBe(true);
    for (const k of ['carBest', 'slower', 'close', 'tie', 'unsaved'] as const) expect(showsRankLine(k)).toBe(false);
    // 상대와 견준 판의 결과 종류는 상대와의 결과라 그것만으로는 줄이 없다(결과 판이 내 기록 소식 mine으로 묻는다)
    for (const k of ['rivalWin', 'rivalTie', 'rivalClose', 'rivalLose'] as const) expect(showsRankLine(k)).toBe(false);
    expect(rankLineView({ kind: 'rank', rank: 12, prevRank: 12, total: 40, lapMs: 1 }, 'carBest')).toBeUndefined();
    expect(rankLineView({ kind: 'failed' }, 'slower')).toBeUndefined();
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
      total: '1,284명',
      move: { from: '37', by: '25' },
    });
  });

  it('처음 오름(이전 순위 없음)은 처음 진입(NEW 딱지)', () => {
    expect(rankLineView({ kind: 'rank', rank: 12, total: 1284, lapMs: 1 }, 'first')).toEqual({ kind: 'rank', rank: '12', total: '1,284명', debut: true });
  });

  it('그대로면 지금 순위만', () => {
    expect(rankLineView({ kind: 'rank', rank: 12, prevRank: 12, total: 40, lapMs: 1 }, 'best')).toEqual({ kind: 'rank', rank: '12', total: '40명' });
  });

  it('내려감(올리는 사이 남이 앞지른 경합)도 딱지 없이 숫자만 — 신기록 순간에 ▼를 보이지 않는다', () => {
    expect(rankLineView({ kind: 'rank', rank: 12, prevRank: 10, total: 40, lapMs: 1 }, 'best')).toEqual({ kind: 'rank', rank: '12', total: '40명' });
  });

  it('1~3위도 숫자만 — 메달은 랭킹 화면에만(사용자 결정 2026-12-13)', () => {
    expect(rankLineView({ kind: 'rank', rank: 1, prevRank: 3, total: 40, lapMs: 1 }, 'best')).toEqual({
      kind: 'rank',
      rank: '1',
      total: '40명',
      move: { from: '3', by: '2' },
    });
    expect(rankLineView({ kind: 'rank', rank: 3, total: 40, lapMs: 1 }, 'first')).toEqual({ kind: 'rank', rank: '3', total: '40명', debut: true });
  });

  it('못 올림·새 버전·확인 안 됨은 안내(두 문장이면 문장마다 한 줄)', () => {
    expect(rankLineView({ kind: 'failed' }, 'best')).toEqual({ kind: 'note', text: '랭킹에 올리지 못했습니다\n나중에 다시 올립니다' });
    expect(rankLineView({ kind: 'version' }, 'best')).toEqual({ kind: 'note', text: '새 버전이 나와 랭킹에 올리지 못했습니다\n새로 고침하고 다시 달려 주세요' });
    expect(rankLineView({ kind: 'rejected' }, 'best')).toEqual({ kind: 'note', text: '기록을 확인하지 못해 랭킹에 올리지 않았습니다' });
  });

  it('못 올림인데 지금 로그아웃 상태면(signedIn 거짓) 그 까닭과 다시 로그인하면 올린다는 한 줄 — 다른 상태는 로그인 여부와 상관없다', () => {
    expect(rankLineView({ kind: 'failed' }, 'best', false)).toEqual({ kind: 'note', text: '로그아웃되어 랭킹에 올리지 못했습니다\n다시 로그인하면 올립니다' });
    expect(rankLineView({ kind: 'failed' }, 'first', true)).toEqual({ kind: 'note', text: RANK_TEXT.failed });
    expect(rankLineView({ kind: 'version' }, 'best', false)).toEqual({ kind: 'note', text: RANK_TEXT.version });
    expect(rankLineView({ kind: 'rejected' }, 'best', false)).toEqual({ kind: 'note', text: RANK_TEXT.rejected });
    expect(rankLineView({ kind: 'pending' }, 'best', false)).toEqual({ kind: 'pending' });
    expect(rankLineView({ kind: 'failed' }, 'slower', false)).toBeUndefined();
  });

  it('안내 줄은 마침표 없이(게임의 다른 안내 줄과 같다) — 두 문장은 줄을 나눠 잇는다', () => {
    for (const t of Object.values(RANK_TEXT)) for (const line of t.split('\n')) expect(line, t).not.toMatch(/[.。]/);
  });

  it('화면에 「타임 트라이얼」·「고스트」를 쓰지 않는다', () => {
    for (const t of Object.values(RANK_TEXT)) expect(t).not.toMatch(/타임 ?트라이얼|고스트/);
  });
});
