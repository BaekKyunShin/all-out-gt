import { describe, expect, it } from 'vitest';
import { gapLabel, roomRow, rowLabel, rowStripe } from './Standings';
import { stripeColor } from './teamColor';

describe('순위표 줄 이름', () => {
  it('상대 줄은 약칭이 있으면 차 이름 대신 약칭을 쓴다', () => {
    expect(rowLabel({ name: 'GT-R NISMO', tag: 'VEL', isPlayer: false })).toEqual({ text: 'VEL', tagged: true });
  });

  it('약칭이 없으면 지금처럼 차 이름', () => {
    expect(rowLabel({ name: 'GT-R NISMO', isPlayer: false })).toEqual({ text: 'GT-R NISMO', tagged: false });
    expect(rowLabel({ name: 'GT-R NISMO', tag: '', isPlayer: false })).toEqual({ text: 'GT-R NISMO', tagged: false });
  });

  it('내 줄은 약칭이 와도 차 이름', () => {
    expect(rowLabel({ name: '911 GT3 RS', tag: 'YOU', isPlayer: true })).toEqual({ text: '911 GT3 RS', tagged: false });
  });
});

describe('순위표 팀 색 띠', () => {
  it('상대 줄에만 팀 색을 쓴다(내 줄은 흰 판이 표시다)', () => {
    expect(rowStripe({ color: '#ff8000', isPlayer: false })).toBe('#ff8000');
    expect(rowStripe({ color: '#ff8000', isPlayer: true })).toBe('');
    expect(rowStripe({ isPlayer: false })).toBe('');
  });

  it('어두운 팀 색(남색·보라)은 흑연 판 위에서 보이도록 밝기 바닥까지 올린다', () => {
    expect(rowStripe({ color: '#0b3d91', isPlayer: false })).toBe(stripeColor('#0b3d91'));
    expect(rowStripe({ color: '#0b3d91', isPlayer: false })).not.toBe('#0b3d91');
    expect(rowStripe({ color: '#5b2a86', isPlayer: false })).toBe(stripeColor('#5b2a86'));
  });
});

describe('순위표 격차 칸', () => {
  it('선두는 한글 "선두"', () => {
    expect(gapLabel(1, 0)).toBe('선두');
    expect(gapLabel(1, undefined)).toBe('선두');
  });

  it('그 밖에는 선두와의 차를 초 단위 소수 한 자리로', () => {
    expect(gapLabel(2, 1432)).toBe('+1.4');
    expect(gapLabel(8, 12_960)).toBe('+13.0');
  });

  it('차를 모르면 비운다', () => {
    expect(gapLabel(3, undefined)).toBe('');
  });
});

describe('친구 방 순위표 줄', () => {
  const friend = { name: '달리는거북이', color: '#e07b39', rank: 2, gapMs: 1432, state: undefined };

  it('닉네임과 고른 색, 나와의 시간 차(앞뒤 없이 숫자만)', () => {
    expect(roomRow(friend, false, false)).toEqual({ position: 2, name: '달리는거북이', tagged: false, stripe: '#e07b39', gap: '1.4', word: false, isPlayer: false, away: false });
  });

  it('선두도 「선두」가 아니라 나와의 차이', () => {
    expect(roomRow({ ...friend, rank: 1 }, false, false).gap).toBe('1.4');
  });

  it('내 줄은 차이도 띠도 없다(흰 판이 표시다)', () => {
    expect(roomRow({ ...friend, gapMs: 0 }, true, false)).toMatchObject({ gap: '', stripe: '', isPlayer: true });
  });

  it('내가 완주하지 못하면 순위만 비운다. 내 줄은 흐리게 하지 않는다(흰 판 위에서 글자가 사라진다)', () => {
    expect(roomRow({ ...friend, state: 'left' }, true, false)).toMatchObject({ position: undefined, name: '달리는거북이', gap: '', away: false });
    // 끊긴 줄로 알려진 것은 돌아올 수 있다: 순위는 그대로다
    expect(roomRow({ ...friend, state: 'lost' }, true, false)).toMatchObject({ position: 2, away: false });
    expect(roomRow({ ...friend, state: 'done' }, true, false)).toMatchObject({ position: 2, gap: '', away: false });
  });

  it('차이를 모르거나 내 인터넷이 끊겼으면 비운다', () => {
    expect(roomRow({ ...friend, gapMs: undefined }, false, false).gap).toBe('');
    expect(roomRow(friend, false, true).gap).toBe('');
  });

  it.each([
    ['done', '완주', false],
    ['lost', '끊김', true],
    ['left', '나감', true],
  ] as const)('%s → 차이 대신 「%s」', (state, gap, away) => {
    expect(roomRow({ ...friend, state }, false, false)).toMatchObject({ gap, word: true, away });
  });
});
