import { describe, expect, it } from 'vitest';
import {
  ACCOUNT_TEXT,
  NICK_CHECK_DELAY_MS,
  NICK_TEXT,
  accountDetail,
  canSubmit,
  confirmHint,
  failureText,
  localNickCheck,
  nickCheckDue,
  nickHint,
  passwordHint,
} from './accountModel';

describe('닉네임 확인 — 멈춘 뒤 400ms', () => {
  it('마지막 입력에서 400ms가 지나야 묻는다', () => {
    expect(nickCheckDue(1000, 1000 + NICK_CHECK_DELAY_MS - 1)).toBe(false);
    expect(nickCheckDue(1000, 1000 + NICK_CHECK_DELAY_MS)).toBe(true);
  });

  it('규칙은 브라우저가 먼저 본다 — 규칙에 맞을 때만 서버에 묻는다', () => {
    expect(localNickCheck('')).toEqual({ kind: 'idle' });
    expect(localNickCheck('ㅋㅋ레이서')).toEqual({ kind: 'problem', problem: 'chars' });
    expect(localNickCheck('a')).toEqual({ kind: 'problem', problem: 'short' });
    expect(localNickCheck('달리는거북이')).toBe('ask');
  });
});

describe('닉네임 칸 아래 한 줄', () => {
  it('비었거나 확인 중이면 규칙', () => {
    expect(nickHint({ kind: 'idle' })).toEqual({ text: ACCOUNT_TEXT.nickRule, tone: 'rule' });
    expect(nickHint({ kind: 'checking' })).toEqual({ text: ACCOUNT_TEXT.nickRule, tone: 'rule' });
  });

  it('쓸 수 있음 · 규칙 위반 · 중복', () => {
    expect(nickHint({ kind: 'ok' })).toEqual({ text: ACCOUNT_TEXT.nickOk, tone: 'ok' });
    expect(nickHint({ kind: 'problem', problem: 'double' })).toEqual({ text: NICK_TEXT.double, tone: 'bad' });
    expect(nickHint({ kind: 'problem', problem: 'taken' })).toEqual({ text: NICK_TEXT.taken, tone: 'bad' });
  });
});

describe('비밀번호 칸 아래 한 줄', () => {
  it('치는 동안은 규칙(8자 이상), 채우면 확인 표시', () => {
    expect(passwordHint('', false)).toEqual({ text: ACCOUNT_TEXT.passwordRule, tone: 'rule' });
    expect(passwordHint('abc', false)).toEqual({ text: ACCOUNT_TEXT.passwordRule, tone: 'rule' });
    expect(passwordHint('abcdefgh', false)).toEqual({ text: ACCOUNT_TEXT.passwordRule, tone: 'ok' });
  });

  it('칸을 떠난 뒤에도 짧으면 문제로', () => {
    expect(passwordHint('abc', true)).toEqual({ text: ACCOUNT_TEXT.passwordShort, tone: 'bad' });
    expect(passwordHint('', true)).toEqual({ text: ACCOUNT_TEXT.passwordRule, tone: 'rule' });
  });

  it('64자를 넘으면 바로', () => {
    expect(passwordHint('x'.repeat(65), false).tone).toBe('bad');
  });
});

describe('비밀번호 확인 칸', () => {
  it('비었으면 없음, 다르면 문제(다 친 뒤에만), 같으면 확인', () => {
    expect(confirmHint('abcdefgh', '', false)).toBeUndefined();
    expect(confirmHint('abcdefgh', 'abc', false)).toBeUndefined();
    expect(confirmHint('abcdefgh', 'abc', true)).toEqual({ text: ACCOUNT_TEXT.mismatch, tone: 'bad' });
    expect(confirmHint('abcdefgh', 'abcdefgX', false)).toEqual({ text: ACCOUNT_TEXT.mismatch, tone: 'bad' });
    expect(confirmHint('abcdefgh', 'abcdefgh', false)).toEqual({ text: ACCOUNT_TEXT.match, tone: 'ok' });
  });
});

describe('보낼 수 있나', () => {
  const ok = { kind: 'ok' } as const;
  it('새로 만들기: 닉네임 확인됨 + 비밀번호 규칙 + (확인 칸이면) 같음', () => {
    expect(canSubmit({ mode: 'signup', confirm: 'field', nick: ok, password: 'abcdefgh', again: 'abcdefgh' })).toBe(true);
    expect(canSubmit({ mode: 'signup', confirm: 'field', nick: ok, password: 'abcdefgh', again: 'abcdefg' })).toBe(false);
    expect(canSubmit({ mode: 'signup', confirm: 'toggle', nick: ok, password: 'abcdefgh', again: '' })).toBe(true);
    expect(canSubmit({ mode: 'signup', confirm: 'toggle', nick: { kind: 'checking' }, password: 'abcdefgh', again: '' })).toBe(false);
    expect(canSubmit({ mode: 'signup', confirm: 'toggle', nick: ok, password: 'abc', again: '' })).toBe(false);
  });

  it('로그인: 두 칸이 차 있으면', () => {
    expect(canSubmit({ mode: 'login', confirm: 'field', nick: { kind: 'idle' }, nickValue: '거북이', password: 'x', again: '' })).toBe(true);
    expect(canSubmit({ mode: 'login', confirm: 'field', nick: { kind: 'idle' }, nickValue: '', password: 'x', again: '' })).toBe(false);
  });

  it('계정 지우기: 비밀번호가 차 있으면', () => {
    expect(canSubmit({ mode: 'delete', confirm: 'field', nick: { kind: 'idle' }, password: 'x', again: '' })).toBe(true);
    expect(canSubmit({ mode: 'delete', confirm: 'field', nick: { kind: 'idle' }, password: '', again: '' })).toBe(false);
  });
});

describe('서버 답 → 카드의 한 줄', () => {
  it('로그인이 틀림·지우기 비밀번호 틀림', () => {
    expect(failureText('login', 'auth')).toBe(ACCOUNT_TEXT.wrongLogin);
    expect(failureText('delete', 'auth')).toBe(ACCOUNT_TEXT.wrongPassword);
  });

  it('횟수 제한은 기다릴 분을 올림해서', () => {
    expect(failureText('login', 'limited', 900)).toBe('로그인을 너무 여러 번 시도했습니다. 15분 뒤에 다시 해 주세요');
    expect(failureText('login', 'limited', 61)).toBe('로그인을 너무 여러 번 시도했습니다. 2분 뒤에 다시 해 주세요');
    expect(failureText('login', 'limited')).toBe('로그인을 너무 여러 번 시도했습니다. 잠시 뒤에 다시 해 주세요');
    expect(failureText('signup', 'limited', 3600)).toBe('계정을 너무 여러 번 만들었습니다. 1시간 뒤에 다시 해 주세요');
  });

  it('인터넷·서버', () => {
    expect(failureText('signup', 'offline')).toBe(ACCOUNT_TEXT.offline);
    expect(failureText('signup', 'server')).toBe(ACCOUNT_TEXT.server);
    expect(failureText('login', 'rejected')).toBe(ACCOUNT_TEXT.server);
  });

  it('가입 때 서버가 알린 중복', () => {
    expect(failureText('signup', 'taken')).toBe(NICK_TEXT.taken);
  });
});

describe('설정 화면 계정 줄의 설명', () => {
  it('로그인 전 · 로그인 · 로그아웃 확인', () => {
    expect(accountDetail({ kind: 'guest' })).toMatchObject({ value: '로그인 전' });
    expect(accountDetail({ kind: 'member', nickname: '달리는거북이' })).toMatchObject({ value: '달리는거북이' });
    expect(accountDetail({ kind: 'member', nickname: '달리는거북이', armed: true }).summary).toMatch(/한 번 더 누르면 로그아웃/);
  });
});

describe('문구 규칙', () => {
  it('「타임 트라이얼」·「고스트」를 쓰지 않는다', () => {
    for (const t of [...Object.values(ACCOUNT_TEXT), ...Object.values(NICK_TEXT)]) expect(t).not.toMatch(/타임 ?트라이얼|고스트/);
  });
});
