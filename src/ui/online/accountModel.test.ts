import { describe, expect, it } from 'vitest';
import { GUEST_RACE_NOTE } from '../copy';
import {
  ACCOUNT_TEXT,
  NICK_CHECK_DELAY_MS,
  NICK_TEXT,
  LOCK_FALLBACK_SEC,
  LOGIN_REASON,
  SUBMIT_LABEL,
  accountDetail,
  afterFailure,
  canSubmit,
  confirmHint,
  enterLabel,
  enterTarget,
  failureText,
  firstEmpty,
  isLoginGate,
  localNickCheck,
  lockHolds,
  leaveLogout,
  lockMs,
  logoutOutcome,
  nickCheckDue,
  nickCheckOf,
  nickFromFailure,
  newLock,
  nickHint,
  nickOnSwitch,
  nickProblemText,
  openCard,
  passwordHint,
  pressLogout,
  signedOut,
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

describe('닉네임 확인 답 → 칸의 상태', () => {
  it('쓸 수 있으면 ok, 아니면 서버가 말한 문제(말이 없으면 쓸 수 없는 닉네임)', () => {
    expect(nickCheckOf({ ok: true, value: { available: true } })).toEqual({ kind: 'ok' });
    expect(nickCheckOf({ ok: true, value: { available: false, problem: 'taken' } })).toEqual({ kind: 'problem', problem: 'taken' });
    expect(nickCheckOf({ ok: true, value: { available: false, problem: 'banned' } })).toEqual({ kind: 'problem', problem: 'banned' });
    expect(nickCheckOf({ ok: true, value: { available: false } })).toEqual({ kind: 'problem', problem: 'banned' });
  });

  it('묻지 못했으면(인터넷·서버·횟수 제한) 모름 — 칸 아래는 규칙 그대로, 보내기는 막지 않는다(가입 때 서버가 다시 본다)', () => {
    for (const error of ['offline', 'server', 'limited', 'version'] as const) {
      expect(nickCheckOf({ ok: false, error }), error).toEqual({ kind: 'unknown' });
    }
    expect(nickHint({ kind: 'unknown' })).toEqual({ text: ACCOUNT_TEXT.nickRule, tone: 'rule' });
    expect(canSubmit({ mode: 'signup', nick: { kind: 'unknown' }, nickValue: '거북이', password: 'turtle26', again: 'turtle26', age: true })).toBe(true);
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
    expect(nickHint({ kind: 'problem', problem: 'taken' }, 'Speedster')).toEqual({ text: '이미 사용 중인 닉네임입니다', tone: 'bad' });
  });

  it('글자 종류 위반은 친 글자를 보고 셋으로: 낱자 · 띄어쓰기 · 그 밖', () => {
    expect(nickProblemText('chars', 'ㅋㅋ레이서')).toBe('ㅋ, ㅠ처럼 자음·모음만 따로 쓸 수 없습니다');
    expect(nickProblemText('chars', '레이서ㅠ')).toBe(NICK_TEXT.jamo);
    expect(nickProblemText('chars', '달리는 거북이')).toBe('띄어쓰기 없이 입력해 주세요');
    expect(nickProblemText('chars', '레이서!')).toBe('한글·영문·숫자와 - _만 쓸 수 있습니다');
    expect(nickProblemText('chars', 'racer😀')).toBe(NICK_TEXT.chars);
    expect(nickHint({ kind: 'problem', problem: 'chars' }, 'ㅋㅋ')).toEqual({ text: NICK_TEXT.jamo, tone: 'bad' });
  });
});

describe('비밀번호 칸 아래 한 줄', () => {
  it('치는 동안은 규칙(8자 이상), 채우면 확인 표시', () => {
    expect(passwordHint('', false)).toEqual({ text: ACCOUNT_TEXT.passwordRule, tone: 'rule' });
    expect(passwordHint('abc', false)).toEqual({ text: ACCOUNT_TEXT.passwordRule, tone: 'rule' });
    expect(passwordHint('turtle26', false)).toEqual({ text: ACCOUNT_TEXT.passwordRule, tone: 'ok' });
  });

  it('칸을 떠난 뒤에도 짧으면 문제로', () => {
    expect(passwordHint('abc', true)).toEqual({ text: ACCOUNT_TEXT.passwordShort, tone: 'bad' });
    expect(passwordHint('', true)).toEqual({ text: ACCOUNT_TEXT.passwordRule, tone: 'rule' });
  });

  it('64자를 넘으면 바로', () => {
    expect(passwordHint('x'.repeat(65), false).tone).toBe('bad');
  });

  it('아주 흔하거나 닉네임과 같으면 칸을 떠나기 전에 바로 — 한 글자만 더 쳐서 벗어나면 바로 맞음으로', () => {
    expect(passwordHint('qwer1234', false, '거북이')).toEqual({ text: '너무 흔한 비밀번호라 쓸 수 없습니다', tone: 'bad' });
    expect(passwordHint('qwer1234!거북', false, '거북이').tone).toBe('ok');
    expect(passwordHint('SpeedKim77', false, 'speedkim77')).toEqual({ text: '닉네임과 다른 비밀번호를 입력해 주세요', tone: 'bad' });
    // 닉네임을 나중에 고쳐 같아져도 안다(같은 값으로 다시 부른다)
    expect(passwordHint('SpeedKim77', true, 'SpeedLee77').tone).toBe('ok');
  });
});

describe('비밀번호 확인 칸 — 평소에는 잊으면 못 찾는다는 말, 다르면 다르다고', () => {
  const forget = { text: '비밀번호를 잊으면 되찾을 수 없습니다', tone: 'rule' };
  it('비었으면 잊으면 되찾을 수 없다는 한 줄(두 번 적게 하는 까닭이다)', () => {
    expect(confirmHint('turtle26', '', false)).toEqual(forget);
  });

  it('같으면 같다고 — 나이 확인이 남아 단추가 아직 꺼져 있어도 비밀번호는 다 됐다고 안다. 짧은 비밀번호끼리 같은 것은 말하지 않는다', () => {
    expect(confirmHint('turtle26', 'turtle26', false)).toEqual({ text: ACCOUNT_TEXT.match, tone: 'ok' });
    expect(confirmHint('abc', 'abc', true)).toEqual(forget);
  });

  it('쓸 수 없는 비밀번호끼리 같은 것도 같다고 하지 않는다(위 칸의 까닭과 엇갈린다)', () => {
    expect(confirmHint('qwer1234', 'qwer1234', true, '거북이')).toEqual(forget);
    expect(confirmHint('SpeedKim77', 'SpeedKim77', true, 'SpeedKim77')).toEqual(forget);
  });

  it('다르면 다 친 뒤에만', () => {
    expect(confirmHint('turtle26', 'abc', false)).toEqual(forget);
    expect(confirmHint('turtle26', 'abc', true)).toEqual({ text: ACCOUNT_TEXT.mismatch, tone: 'bad' });
    expect(confirmHint('turtle26', 'turtle2X', false)).toEqual({ text: ACCOUNT_TEXT.mismatch, tone: 'bad' });
  });
});

const ok = { kind: 'ok' } as const;
const signup = (over: Partial<CardForm> = {}): CardForm => ({ mode: 'signup', nick: ok, nickValue: '거북이', password: 'turtle26', again: 'turtle26', age: true, ...over });
const login = (over: Partial<CardForm> = {}): CardForm => ({ mode: 'login', nick: { kind: 'idle' }, nickValue: '거북이', password: 'x', again: '', ...over });

describe('보낼 수 있나', () => {
  it('계정 만들기: 닉네임 확인됨 + 비밀번호 규칙 + 확인 칸이 같음 + 「만 14세 이상입니다」에 표시', () => {
    expect(canSubmit(signup())).toBe(true);
    expect(canSubmit(signup({ age: false }))).toBe(false);
    expect(canSubmit(signup({ age: undefined }))).toBe(false);
    expect(canSubmit(signup({ again: 'turtle2' }))).toBe(false);
    expect(canSubmit(signup({ nick: { kind: 'checking' } }))).toBe(false);
    expect(canSubmit(signup({ password: 'abc', again: 'abc' }))).toBe(false);
  });

  it('계정 만들기: 아주 흔하거나 닉네임과 같은 비밀번호로는 못 만든다. 로그인과 계정 지우기에는 상관없다(이미 만든 계정)', () => {
    expect(canSubmit(signup({ password: '12345678', again: '12345678' }))).toBe(false);
    expect(canSubmit(signup({ nickValue: 'SpeedKim77', password: 'speedkim77', again: 'speedkim77' }))).toBe(false);
    expect(enterTarget(signup({ password: '12345678', again: '12345678' }), 'again')).toBe('password');
    expect(canSubmit(login({ password: '12345678' }))).toBe(true);
    expect(canSubmit(login({ nickValue: 'SpeedKim77', password: 'SpeedKim77' }))).toBe(true);
    expect(canSubmit({ mode: 'delete', nick: { kind: 'idle' }, password: '12345678', again: '' })).toBe(true);
  });

  it('로그인: 두 칸이 차 있으면(나이는 묻지 않는다) · 횟수 제한으로 기다리는 동안은 끈다', () => {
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

  it('확인을 기다리는 닉네임(멈추기 전 · 확인 중)으로는 되돌아가지 않는다 — 나머지가 다 맞으면 Enter는 답을 기다린다(답이 오면 단추가 켜진다)', () => {
    for (const nick of [{ kind: 'checking' }, { kind: 'idle' }] as const) {
      expect(enterTarget(signup({ nick, again: '' }), 'password'), nick.kind).toBe('again');
      expect(enterTarget(signup({ nick }), 'again'), nick.kind).toBeNull();
      expect(enterLabel(signup({ nick }), 'again'), nick.kind).toBeNull();
    }
    // 빈 닉네임은 기다리는 것이 아니라 고칠 칸
    expect(enterTarget(signup({ nick: { kind: 'idle' }, nickValue: '' }), 'again')).toBe('nick');
  });

  it('다른 칸이면 문제 있는 첫 칸으로', () => {
    expect(enterTarget(signup({ nick: { kind: 'problem', problem: 'taken' } }), 'again')).toBe('nick');
    expect(enterTarget(signup({ again: 'turtle2X' }), 'nick')).toBe('again');
  });

  it('마지막 칸이 틀렸으면 그 자리에 — 아무 일도 없으니 안내하지 않는다', () => {
    expect(enterTarget(signup({ again: 'turtle2X' }), 'again')).toBe('again');
    expect(enterLabel(signup({ again: 'turtle2X' }), 'again')).toBeNull();
  });

  it('칸을 다 채우면 「만 14세 이상입니다」로 가고, 거기서는 표시한 뒤 보낸다', () => {
    const f = signup({ age: false });
    expect(enterTarget(f, 'again')).toBe('age');
    expect(enterLabel(f, 'again')).toBe('다음');
    expect(enterTarget(f, 'age')).toBe('check');
    expect(enterLabel(f, 'age')).toBe(ACCOUNT_TEXT.check);
    expect(enterTarget(signup(), 'age')).toBe('submit');
    // 앞 칸이 비었어도 여기서는 표시부터 한다. 표시했으면 고칠 칸으로
    expect(enterTarget(signup({ password: '', again: '', age: false }), 'age')).toBe('check');
    expect(enterTarget(signup({ password: '', again: '' }), 'age')).toBe('password');
    // 보내기 단추에 서 있어도(꺼져 있다) 표시할 자리로
    expect(enterTarget(f, 'submit')).toBe('age');
  });

  it('보내는 중·기다리는 중이면 Enter 없음', () => {
    expect(enterTarget(signup({ busy: true, age: false }), 'age')).toBeNull();
    expect(enterTarget(signup({ busy: true }), 'again')).toBeNull();
    expect(enterLabel(login({ locked: true }), 'password')).toBeNull();
  });

  it('계정 지우기도 같은 규칙', () => {
    expect(enterLabel({ mode: 'delete', nick: { kind: 'idle' }, password: '', again: '' }, 'password')).toBeNull();
    expect(enterLabel({ mode: 'delete', nick: { kind: 'idle' }, password: '', again: '' }, 'submit')).toBe('다음');
    expect(enterLabel({ mode: 'delete', nick: { kind: 'idle' }, password: 'x', again: '' }, 'password')).toBe('계정 지우기');
  });
});

describe('카드를 여는 모양', () => {
  it('로그인: 이 기기에서 로그인한 적이 있으면 로그인 탭 + 닉네임 미리 채움, 처음이면 계정 만들기', () => {
    expect(openCard({ kind: 'login' }, '달리는거북이')).toEqual({ mode: 'login', nick: '달리는거북이' });
    expect(openCard({ kind: 'login' })).toEqual({ mode: 'signup', nick: '' });
  });

  it('로그인 문으로 열면(가려던 화면 then) 맨 위에 그 까닭 한 줄 — 탭 고르기는 같다', () => {
    expect(openCard({ kind: 'login', then: 'challenge' })).toEqual({ mode: 'signup', nick: '', reason: LOGIN_REASON.challenge });
    expect(openCard({ kind: 'login', then: 'records' }, '달리는거북이')).toEqual({ mode: 'login', nick: '달리는거북이', reason: LOGIN_REASON.records });
    expect(openCard({ kind: 'login', then: 'leaderboard' }).reason).toBe(LOGIN_REASON.leaderboard);
  });

  it('손님 레이스 결과의 「L 로그인」으로 열면 맨 위에 결과표 아래 한 줄과 같은 까닭(로그인 문의 까닭 줄과 같은 자리) — 탭 고르기는 같다', () => {
    expect(openCard({ kind: 'login', from: 'raceResult' })).toEqual({ mode: 'signup', nick: '', reason: GUEST_RACE_NOTE });
    expect(openCard({ kind: 'login', from: 'raceResult' }, '달리는거북이')).toEqual({ mode: 'login', nick: '달리는거북이', reason: GUEST_RACE_NOTE });
  });

  it('로그인 탭을 정해 열면(랜딩의 로그인 단추 — 다른 PC에서 온 사람) 이 기기가 처음이어도 로그인 탭, 기억한 닉네임은 그대로 채운다', () => {
    expect(openCard({ kind: 'login', tab: 'login' })).toEqual({ mode: 'login', nick: '' });
    expect(openCard({ kind: 'login', tab: 'login' }, '달리는거북이')).toEqual({ mode: 'login', nick: '달리는거북이' });
  });

  it('계정 지우기는 비밀번호 칸 하나(닉네임은 쓰지 않는다)', () => {
    expect(openCard({ kind: 'delete' }, '달리는거북이')).toEqual({ mode: 'delete', nick: '' });
  });
});

describe('처음 포커스 — 빈 첫 칸', () => {
  it('로그인 탭에 닉네임을 미리 채웠으면 비밀번호', () => {
    expect(firstEmpty(login({ password: '' }))).toBe('password');
    expect(firstEmpty(login({ nickValue: '', password: '' }))).toBe('nick');
    expect(firstEmpty(signup({ nickValue: '', password: '', again: '' }))).toBe('nick');
  });

  it('칸이 다 찼고 나이만 남았으면 그 자리', () => {
    expect(firstEmpty(signup({ age: false }))).toBe('age');
    expect(firstEmpty(signup())).toBe('nick');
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

  it('가입 때 서버가 알린 닉네임 규칙(모르는 까닭은 「쓸 수 없는 닉네임」 — nickFromFailure와 같은 규칙)', () => {
    expect(failureText('signup', 'nick', undefined, 'edge')).toBe(NICK_TEXT.edge);
    expect(failureText('signup', 'nick')).toBe(NICK_TEXT.banned);
    expect(failureText('signup', 'nick', undefined, 'toString')).toBe(NICK_TEXT.banned);
  });

  it('틀리면 비밀번호 칸을 비우고(로그인·지우기), 횟수 제한이면 단추를 끈다', () => {
    expect(afterFailure('login', 'auth')).toEqual({ clearPassword: true, lock: false });
    expect(afterFailure('delete', 'auth')).toEqual({ clearPassword: true, lock: false });
    expect(afterFailure('login', 'limited')).toEqual({ clearPassword: false, lock: true });
    expect(afterFailure('signup', 'server')).toEqual({ clearPassword: false, lock: false });
  });
});

describe('보낸 뒤 실패 — 닉네임 칸 · 로그인 풀림', () => {
  it('가입 때 서버가 닉네임을 거절하면(중복 · 규칙) 닉네임 칸에 알린다(칸에는 「사용할 수 있는…」이 남아 있으니 단추 위 줄 대신)', () => {
    expect(nickFromFailure('signup', 'taken')).toEqual({ kind: 'problem', problem: 'taken' });
    expect(nickFromFailure('signup', 'nick', 'banned')).toEqual({ kind: 'problem', problem: 'banned' });
    expect(nickFromFailure('signup', 'nick', 'edge')).toEqual({ kind: 'problem', problem: 'edge' });
    expect(nickFromFailure('signup', 'nick', 'toString')).toEqual({ kind: 'problem', problem: 'banned' });
    expect(nickFromFailure('signup', 'nick')).toEqual({ kind: 'problem', problem: 'banned' });
  });

  it('닉네임과 무관한 실패·로그인·지우기는 칸에 두지 않는다(단추 위 한 줄)', () => {
    expect(nickFromFailure('signup', 'server')).toBeUndefined();
    expect(nickFromFailure('signup', 'password', 'short')).toBeUndefined();
    expect(nickFromFailure('login', 'taken')).toBeUndefined();
    expect(nickFromFailure('delete', 'nick')).toBeUndefined();
  });

  it('계정 지우기의 auth는 비밀번호만 틀렸을 때(detail password)가 아니면 로그인이 풀린 것', () => {
    expect(signedOut('delete', 'auth')).toBe(true);
    expect(signedOut('delete', 'auth', 'password')).toBe(false);
    expect(signedOut('delete', 'server')).toBe(false);
    expect(signedOut('login', 'auth')).toBe(false);
    expect(signedOut('signup', 'auth')).toBe(false);
  });
});

describe('횟수 제한 — 기다리는 동안 단추를 끈다', () => {
  it('서버가 알려 준 시간만큼, 모르면 1분', () => {
    expect(lockMs(900)).toBe(900_000);
    expect(lockMs(1)).toBe(1000);
    expect(LOCK_FALLBACK_SEC).toBe(60);
    expect(lockMs()).toBe(60_000);
    expect(lockMs(0)).toBe(60_000);
    expect(lockMs(Number.NaN)).toBe(60_000);
  });

  it('잠금은 그 탭의 한도: 시간이 남은 동안 — 로그인은 잠긴 닉네임 그대로일 때만(한도는 닉네임마다, 대소문자·닮은 글자는 같은 이름)', () => {
    const login = newLock('login', 1000, '달리는거북이', '로그인을 너무…', 900);
    expect(login).toEqual({ until: 901_000, nick: '달리는거북이', text: '로그인을 너무…' });
    expect(lockHolds('login', login, 1000, '달리는거북이')).toBe(true);
    expect(lockHolds('login', login, 900_999, '달리는거북이')).toBe(true);
    expect(lockHolds('login', login, 901_000, '달리는거북이')).toBe(false);
    expect(lockHolds('login', login, 2000, '다른닉')).toBe(false);
    const kim = newLock('login', 0, 'KimGT', 'x', 60);
    expect(lockHolds('login', kim, 1, 'kimgt')).toBe(true);
    expect(lockHolds('login', kim, 1, 'K1mGT')).toBe(true);
    expect(lockHolds('login', undefined, 1, 'KimGT')).toBe(false);
  });

  it('계정 만들기 한도는 접속 주소마다·지우기는 그 계정 — 칸을 고쳐도 시간만 본다', () => {
    const signup = newLock('signup', 0, '거북이', 'x');
    expect(signup.nick).toBeUndefined();
    expect(signup.until).toBe(60_000);
    expect(lockHolds('signup', signup, 1, '아무이름')).toBe(true);
    expect(lockHolds('delete', newLock('delete', 0, '', 'x', 10), 9_999, '')).toBe(true);
    expect(lockHolds('delete', newLock('delete', 0, '', 'x', 10), 10_000, '')).toBe(false);
  });
});

describe('탭을 바꿀 때의 닉네임', () => {
  it('로그인 탭에 미리 채운 내 닉네임 그대로 계정 만들기로 가면 비운다(내 이름에 「다른 사람이 쓰고 있는…」이 뜨지 않게)', () => {
    expect(nickOnSwitch('signup', '달리는거북이', '달리는거북이')).toBe('');
    expect(nickOnSwitch('signup', '새이름', '달리는거북이')).toBe('새이름');
    expect(nickOnSwitch('signup', '새이름')).toBe('새이름');
  });

  it('비운 채 로그인 탭으로 돌아오면 다시 채운다(친 것은 그대로)', () => {
    expect(nickOnSwitch('login', '', '달리는거북이')).toBe('달리는거북이');
    expect(nickOnSwitch('login', '새이름', '달리는거북이')).toBe('새이름');
    expect(nickOnSwitch('login', '')).toBe('');
  });
});

describe('로그인 문 — 계정 카드를 연 까닭 한 줄', () => {
  it('로그인해야 열리는 화면마다 한 줄(같은 꼴 「…은 로그인하면 …할 수 있습니다」, 카드의 다른 한 줄들처럼 마침표 없이)', () => {
    expect(LOGIN_REASON).toEqual({
      challenge: '기록 도전은 로그인하면 할 수 있습니다',
      records: '내 기록은 로그인하면 볼 수 있습니다',
      leaderboard: '랭킹은 로그인하면 볼 수 있습니다',
      friends: '친구와 레이스는 로그인하면 할 수 있습니다',
      room: '이 방은 로그인하면 들어갈 수 있습니다',
    });
  });

  it('초대받은 방은 방 주인의 닉네임을 말하고, 한 줄에 다 들어가지 않으면 「〈닉네임〉 님의 방은」 뒤에서만 끊긴다', () => {
    const { reason } = openCard({ kind: 'login', then: 'room', host: '한밤중고속도로드리프트왕' });
    expect(reason?.split(' ')).toEqual(['한밤중고속도로드리프트왕\u00a0님의\u00a0방은', '로그인하면\u00a0들어갈\u00a0수\u00a0있습니다']);
    expect(openCard({ kind: 'login', then: 'room' }).reason).toBe(LOGIN_REASON.room);
  });

  it('로그인해야 열리는 화면은 기록 도전 · 기록 · 랭킹 · 친구 방 둘뿐', () => {
    for (const s of ['challenge', 'records', 'leaderboard', 'friends', 'room']) expect(isLoginGate(s), s).toBe(true);
    for (const s of ['title', 'main', 'garage', 'setup', 'settings', 'credits', 'pause', 'results', 'quality', 'account', 'toString']) expect(isLoginGate(s), s).toBe(false);
  });
});

describe('설정 화면 계정 줄의 설명', () => {
  it('로그인 전 · 로그인 · 로그아웃 확인', () => {
    // 로그인 전에는 기록이 남지 않는다(계정 기록 설계 2절) — 로그인하면 기록이 계정에 남아 어느 PC에서나 이어진다(3.2 검토 문구).
    expect(accountDetail({ kind: 'guest' })).toEqual({ value: '로그인 전', summary: '로그인하면 기록이 남고, 어느 PC에서나 볼 수 있습니다.' });
    expect(accountDetail({ kind: 'member', nickname: '달리는거북이' })).toEqual({ value: '달리는거북이', summary: '기록은 이 계정에 남아 어느 PC에서나 볼 수 있습니다.' });
    expect(accountDetail({ kind: 'member', nickname: '달리는거북이', armed: true }).summary).toMatch(/한 번 더 누르면 로그아웃/);
  });

  it('보내는 중에는 「로그아웃하는 중」(한 번 더 누르라는 문장을 남기지 않는다 — 눌러도 아무 일이 없다), 실패하면 그 한 줄', () => {
    expect(accountDetail({ kind: 'member', nickname: '달리는거북이', armed: true, busy: true })).toEqual({ value: '달리는거북이', summary: ACCOUNT_TEXT.loggingOut });
    expect(ACCOUNT_TEXT.loggingOut).toBe('로그아웃하는 중입니다.');
    expect(accountDetail({ kind: 'member', nickname: '달리는거북이', armed: true, error: ACCOUNT_TEXT.logoutOffline })).toEqual({
      value: '달리는거북이',
      summary: ACCOUNT_TEXT.logoutOffline,
    });
  });
});

describe('설정 화면 계정 줄 — 로그아웃은 두 번 누르기', () => {
  const me = { kind: 'member', nickname: '달리는거북이' } as const;

  it('한 번 누르면 확인 상태(보내지 않는다), 한 번 더 누르면 보낸다(보내는 중)', () => {
    const first = pressLogout(me);
    expect(first).toEqual({ view: { ...me, armed: true }, send: false });
    expect(pressLogout(first.view)).toEqual({ view: { ...me, armed: true, busy: true }, send: true });
  });

  it('보내는 중에 다시 눌러도 보내지 않는다 · 로그인 전에는 아무 일도 없다', () => {
    const busy = { ...me, armed: true, busy: true };
    expect(pressLogout(busy)).toEqual({ view: busy, send: false });
    expect(pressLogout({ kind: 'guest' })).toEqual({ view: { kind: 'guest' }, send: false });
  });

  it('실패 한 줄은 다시 누르면 걷힌다 — 확인 상태로 남아 있었으면 한 번에 다시 보낸다', () => {
    const error = ACCOUNT_TEXT.logoutServer;
    expect(pressLogout({ ...me, armed: true, error })).toEqual({ view: { ...me, armed: true, busy: true }, send: true });
    expect(pressLogout({ ...me, error })).toEqual({ view: { ...me, armed: true }, send: false });
  });

  it('로그아웃 단추를 떠나면(↑↓ · ←→ · 마우스) 확인 상태와 실패 한 줄을 걷는다 — 보내는 중이면 그대로(답이 정한다)', () => {
    expect(leaveLogout({ ...me, armed: true })).toEqual(me);
    expect(leaveLogout({ ...me, armed: true, error: ACCOUNT_TEXT.logoutServer })).toEqual(me);
    const busy = { ...me, armed: true, busy: true };
    expect(leaveLogout(busy)).toBe(busy);
    expect(leaveLogout({ kind: 'guest' })).toEqual({ kind: 'guest' });
  });
});

describe('로그아웃 답', () => {
  it('성공 · auth(서버에서 이미 풀림)는 이 기기의 로그인 상태를 지운다', () => {
    expect(logoutOutcome({ ok: true, value: null })).toEqual({ signOut: true });
    expect(logoutOutcome({ ok: false, error: 'auth' })).toEqual({ signOut: true });
  });

  it('인터넷 · 서버 · 횟수 제한은 로그인 그대로(서버 쿠키가 살아 있을 수 있다) + 설명 칸 한 줄', () => {
    expect(logoutOutcome({ ok: false, error: 'offline' })).toEqual({ signOut: false, error: ACCOUNT_TEXT.logoutOffline });
    for (const error of ['server', 'limited', 'version', 'rejected'] as const) {
      expect(logoutOutcome({ ok: false, error })).toEqual({ signOut: false, error: ACCOUNT_TEXT.logoutServer });
    }
    // 단추를 다시 누르면(확인 상태 그대로라 한 번에) 다시 보낸다 — 「다시 해 주세요」보다 할 일을 바로 말한다(5.8 검토).
    expect(ACCOUNT_TEXT.logoutOffline).toBe('로그아웃하지 못했습니다. 인터넷 연결을 확인하고 다시 눌러 주세요.');
    expect(ACCOUNT_TEXT.logoutServer).toBe('로그아웃하지 못했습니다. 잠시 뒤 다시 눌러 주세요.');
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
