import { describe, expect, it } from 'vitest';
import {
  ACCOUNT_TEXT,
  NICK_CHECK_DELAY_MS,
  NICK_TEXT,
  SUBMIT_LABEL,
  accountDetail,
  afterFailure,
  canSubmit,
  confirmHint,
  enterLabel,
  enterTarget,
  failureText,
  firstEmpty,
  localNickCheck,
  nickCheckDue,
  nickHint,
  nickProblemText,
  passwordHint,
  type CardForm,
} from './accountModel';

describe('닉네임 확인 — 멈춘 뒤 400ms, 한글 조합이 끝난 뒤', () => {
  it('마지막 입력에서 400ms가 지나야 묻는다', () => {
    expect(nickCheckDue(1000, 1000 + NICK_CHECK_DELAY_MS - 1)).toBe(false);
    expect(nickCheckDue(1000, 1000 + NICK_CHECK_DELAY_MS)).toBe(true);
  });

  it('조합 중(「다」를 치는 동안의 「ㄷ」)에는 시간이 지나도 묻지 않는다', () => {
    expect(nickCheckDue(1000, 5000, true)).toBe(false);
    expect(nickCheckDue(1000, 5000, false)).toBe(true);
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
    expect(nickHint({ kind: 'problem', problem: 'double' }, 'a__b')).toEqual({ text: NICK_TEXT.double, tone: 'bad' });
    expect(nickHint({ kind: 'problem', problem: 'taken' }, 'Speedster')).toEqual({ text: '다른 사람이 쓰고 있는 닉네임입니다', tone: 'bad' });
  });

  it('글자 종류 위반은 친 글자를 보고 셋으로: 낱자 · 띄어쓰기 · 그 밖', () => {
    expect(nickProblemText('chars', 'ㅋㅋ레이서')).toBe('ㅋ, ㅠ 같은 낱자는 쓸 수 없습니다');
    expect(nickProblemText('chars', '레이서ㅠ')).toBe(NICK_TEXT.jamo);
    expect(nickProblemText('chars', '달리는 거북이')).toBe('띄어 쓸 수 없습니다');
    expect(nickProblemText('chars', '레이서!')).toBe('한글·영문·숫자와 - _만 쓸 수 있습니다');
    expect(nickProblemText('chars', 'racer😀')).toBe(NICK_TEXT.chars);
    expect(nickHint({ kind: 'problem', problem: 'chars' }, 'ㅋㅋ')).toEqual({ text: NICK_TEXT.jamo, tone: 'bad' });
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

describe('비밀번호 확인 칸 — 다를 때만 알린다', () => {
  it('비었거나 같으면 없음(같다는 신호는 보내기 단추가 켜지는 것)', () => {
    expect(confirmHint('abcdefgh', '', false)).toBeUndefined();
    expect(confirmHint('abcdefgh', 'abcdefgh', true)).toBeUndefined();
  });

  it('다르면 다 친 뒤에만', () => {
    expect(confirmHint('abcdefgh', 'abc', false)).toBeUndefined();
    expect(confirmHint('abcdefgh', 'abc', true)).toEqual({ text: ACCOUNT_TEXT.mismatch, tone: 'bad' });
    expect(confirmHint('abcdefgh', 'abcdefgX', false)).toEqual({ text: ACCOUNT_TEXT.mismatch, tone: 'bad' });
  });
});

const ok = { kind: 'ok' } as const;
const signup = (over: Partial<CardForm> = {}): CardForm => ({ mode: 'signup', nick: ok, nickValue: '거북이', password: 'abcdefgh', again: 'abcdefgh', ...over });
const login = (over: Partial<CardForm> = {}): CardForm => ({ mode: 'login', nick: { kind: 'idle' }, nickValue: '거북이', password: 'x', again: '', ...over });

describe('보낼 수 있나', () => {
  it('계정 만들기: 닉네임 확인됨 + 비밀번호 규칙 + 확인 칸이 같음', () => {
    expect(canSubmit(signup())).toBe(true);
    expect(canSubmit(signup({ again: 'abcdefg' }))).toBe(false);
    expect(canSubmit(signup({ nick: { kind: 'checking' } }))).toBe(false);
    expect(canSubmit(signup({ password: 'abc', again: 'abc' }))).toBe(false);
  });

  it('로그인: 두 칸이 차 있으면 · 횟수 제한으로 기다리는 동안은 끈다', () => {
    expect(canSubmit(login())).toBe(true);
    expect(canSubmit(login({ nickValue: '' }))).toBe(false);
    expect(canSubmit(login({ locked: true }))).toBe(false);
  });

  it('계정 지우기: 비밀번호가 차 있으면', () => {
    expect(canSubmit({ mode: 'delete', nick: { kind: 'idle' }, password: 'x', again: '' })).toBe(true);
    expect(canSubmit({ mode: 'delete', nick: { kind: 'idle' }, password: '', again: '' })).toBe(false);
  });
});

describe('Enter — 다 차기 전에는 다음 칸, 다 맞으면 보내기', () => {
  it('다 맞으면 보내기(안내 줄은 단추 이름)', () => {
    expect(enterTarget(signup(), 'again')).toBe('submit');
    expect(enterLabel(signup(), 'again')).toBe(SUBMIT_LABEL.signup.idle);
    expect(enterLabel(login(), 'password')).toBe('로그인');
    expect(enterLabel(signup(), 'submit')).toBe('계정 만들기');
  });

  it('지금 칸이 고칠 첫 칸이면 다음 칸 — 닉네임을 확인하는 동안에도 비밀번호로 넘어간다', () => {
    const f = signup({ nick: { kind: 'checking' }, password: '', again: '' });
    expect(enterTarget(f, 'nick')).toBe('password');
    expect(enterLabel(f, 'nick')).toBe('다음');
  });

  it('다른 칸이면 문제 있는 첫 칸으로', () => {
    expect(enterTarget(signup({ nick: { kind: 'problem', problem: 'taken' } }), 'again')).toBe('nick');
    expect(enterTarget(signup({ again: 'abcdefgX' }), 'nick')).toBe('again');
  });

  it('마지막 칸이 틀렸으면 그 자리에 — 아무 일도 없으니 안내하지 않는다', () => {
    expect(enterTarget(signup({ again: 'abcdefgX' }), 'again')).toBe('again');
    expect(enterLabel(signup({ again: 'abcdefgX' }), 'again')).toBeNull();
  });

  it('보내는 중·기다리는 중이면 Enter 없음', () => {
    expect(enterTarget(signup({ busy: true }), 'again')).toBeNull();
    expect(enterLabel(login({ locked: true }), 'password')).toBeNull();
  });

  it('계정 지우기도 같은 규칙', () => {
    expect(enterLabel({ mode: 'delete', nick: { kind: 'idle' }, password: '', again: '' }, 'password')).toBeNull();
    expect(enterLabel({ mode: 'delete', nick: { kind: 'idle' }, password: '', again: '' }, 'submit')).toBe('다음');
    expect(enterLabel({ mode: 'delete', nick: { kind: 'idle' }, password: 'x', again: '' }, 'password')).toBe('계정 지우기');
  });
});

describe('처음 포커스 — 빈 첫 칸', () => {
  it('로그인 탭에 닉네임을 미리 채웠으면 비밀번호', () => {
    expect(firstEmpty(login({ password: '' }))).toBe('password');
    expect(firstEmpty(login({ nickValue: '', password: '' }))).toBe('nick');
    expect(firstEmpty(signup({ nickValue: '', password: '', again: '' }))).toBe('nick');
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

  it('인터넷·서버·새 버전', () => {
    expect(failureText('signup', 'offline')).toBe(ACCOUNT_TEXT.offline);
    expect(failureText('signup', 'server')).toBe(ACCOUNT_TEXT.server);
    expect(failureText('login', 'rejected')).toBe(ACCOUNT_TEXT.server);
    expect(failureText('login', 'version')).toBe('새 버전이 나왔습니다. 새로 고침한 뒤 다시 해 주세요');
  });

  it('가입 때 서버가 알린 중복', () => {
    expect(failureText('signup', 'taken')).toBe(NICK_TEXT.taken);
  });

  it('틀리면 비밀번호 칸을 비우고(로그인·지우기), 횟수 제한이면 단추를 끈다', () => {
    expect(afterFailure('login', 'auth')).toEqual({ clearPassword: true, lock: false });
    expect(afterFailure('delete', 'auth')).toEqual({ clearPassword: true, lock: false });
    expect(afterFailure('login', 'limited')).toEqual({ clearPassword: false, lock: true });
    expect(afterFailure('signup', 'server')).toEqual({ clearPassword: false, lock: false });
  });
});

describe('설정 화면 계정 줄의 설명', () => {
  it('로그인 전 · 로그인 · 로그아웃 확인', () => {
    expect(accountDetail({ kind: 'guest' })).toEqual({ value: '로그인 전', summary: '로그인하면 기록 도전에서 낸 기록이 전체 순위에 오릅니다.' });
    expect(accountDetail({ kind: 'member', nickname: '달리는거북이' })).toEqual({ value: '달리는거북이', summary: '기록 도전에서 낸 기록이 전체 순위에 바로 오릅니다.' });
    expect(accountDetail({ kind: 'member', nickname: '달리는거북이', armed: true }).summary).toMatch(/한 번 더 누르면 로그아웃/);
  });
});

describe('문구 규칙', () => {
  it('「타임 트라이얼」·「고스트」를 쓰지 않는다', () => {
    for (const t of [...Object.values(ACCOUNT_TEXT), ...Object.values(NICK_TEXT)]) expect(t).not.toMatch(/타임 ?트라이얼|고스트/);
  });

  it('계정 만들기 탭과 보내기 단추는 같은 말', () => {
    expect(ACCOUNT_TEXT.signupTab).toBe(SUBMIT_LABEL.signup.idle);
  });
});
