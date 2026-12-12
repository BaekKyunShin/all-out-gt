import type { ApiFailure } from '../../online/api';
import { checkNick, type NickProblem } from '../../online/nickname';
import { checkPassword } from '../../online/password';

/**
 * 계정 카드(새로 만들기 · 로그인 · 계정 지우기)와 설정 화면 「계정」 줄의 순수 뷰모델(설계 2-1 · 2-4 · 2-5). DOM을 모른다.
 * 원칙(설계 2-0): 보내기를 눌러서야 실패를 아는 일이 없게 — 칸 아래 한 줄이 치는 동안(멈춘 뒤) 바로 알린다.
 */

export type CardMode = 'signup' | 'login' | 'delete';
/** 새로 만들기의 비밀번호 확인 방식: 확인 칸 하나 더 · 「보기」 단추(시안 검토에서 하나로 정한다 — 설계 2-0). */
export type ConfirmStyle = 'field' | 'toggle';

/** 닉네임 칸의 확인 상태(새로 만들기만). */
export type NickCheck = { kind: 'idle' } | { kind: 'checking' } | { kind: 'ok' } | { kind: 'problem'; problem: NickProblem | 'taken' };

/** 칸 아래 한 줄: rule = 규칙 안내(흐리게) · ok = 맞음(확인 표시) · bad = 고칠 것(주의 색). */
export interface Hint {
  text: string;
  tone: 'rule' | 'ok' | 'bad';
}

/** 멈춘 뒤 이만큼 지나면 닉네임을 묻는다(설계 2-0). */
export const NICK_CHECK_DELAY_MS = 400;

/** 닉네임 문제 문구(src/online/nickname.ts의 초안을 칸 아래 한 줄로 다듬은 것 + 중복). */
export const NICK_TEXT: Readonly<Record<NickProblem | 'taken', string>> = {
  short: '2자 이상 입력해 주세요',
  long: '12자까지 쓸 수 있습니다',
  chars: '완성된 한글·영문·숫자와 기호(- _)만 쓸 수 있습니다',
  edge: '기호(- _)는 맨 앞이나 맨 끝에 올 수 없습니다',
  double: '기호(- _)는 연달아 쓸 수 없습니다',
  banned: '쓸 수 없는 닉네임입니다',
  taken: '이미 쓰고 있는 닉네임입니다',
};

export const ACCOUNT_TEXT = {
  nickRule: '한글·영문·숫자 2~12자',
  nickOk: '사용할 수 있는 닉네임입니다',
  passwordRule: '8자 이상',
  passwordShort: '8자 이상 입력해 주세요',
  passwordLong: '64자까지 쓸 수 있습니다',
  mismatch: '비밀번호가 서로 다릅니다',
  match: '비밀번호가 같습니다',
  forget: '비밀번호를 잊으면 찾을 수 없습니다',
  wrongLogin: '닉네임 또는 비밀번호가 맞지 않습니다',
  wrongPassword: '비밀번호가 맞지 않습니다',
  offline: '인터넷에 연결되지 않았습니다. 연결을 확인하고 다시 시도해 주세요',
  server: '서버에 문제가 있습니다. 잠시 뒤 다시 시도해 주세요',
  version: '새 버전이 나왔습니다. 새로 고침한 뒤 다시 시도해 주세요',
  deleteWarn: '순위표의 기록도 모두 지워지며 되돌릴 수 없습니다.',
} as const;

/** 카드 맨 아래 버튼(보내는 동안은 busy). */
export const SUBMIT_LABEL: Readonly<Record<CardMode, { idle: string; busy: string }>> = {
  signup: { idle: '계정 만들기', busy: '만드는 중' },
  login: { idle: '로그인', busy: '로그인하는 중' },
  delete: { idle: '계정 지우기', busy: '지우는 중' },
};

export function nickCheckDue(lastInputAt: number, now: number, delay = NICK_CHECK_DELAY_MS): boolean {
  return now - lastInputAt >= delay;
}

/** 브라우저에서 먼저 보는 규칙(서버와 같은 코드). 규칙에 맞으면 'ask' — 중복·금칙어는 서버에 묻는다. */
export function localNickCheck(value: string): NickCheck | 'ask' {
  if (value.trim() === '') return { kind: 'idle' };
  const problem = checkNick(value);
  return problem ? { kind: 'problem', problem } : 'ask';
}

/** 닉네임 칸 아래 한 줄(새로 만들기). 확인하는 동안에는 규칙을 그대로 두고 칸 안의 작은 표시만 바뀐다(한 줄이 깜빡이지 않게). */
export function nickHint(check: NickCheck): Hint {
  switch (check.kind) {
    case 'ok':
      return { text: ACCOUNT_TEXT.nickOk, tone: 'ok' };
    case 'problem':
      return { text: NICK_TEXT[check.problem], tone: 'bad' };
    default:
      return { text: ACCOUNT_TEXT.nickRule, tone: 'rule' };
  }
}

/** 비밀번호 칸 아래 한 줄. 치는 동안 짧다고 나무라지 않는다 — 규칙이 채워지면 확인 표시, 칸을 떠난 뒤(left)에도 짧으면 문제. */
export function passwordHint(value: string, left: boolean): Hint {
  const problem = value === '' ? undefined : checkPassword(value);
  if (problem === 'long') return { text: ACCOUNT_TEXT.passwordLong, tone: 'bad' };
  if (problem === 'short') return left ? { text: ACCOUNT_TEXT.passwordShort, tone: 'bad' } : { text: ACCOUNT_TEXT.passwordRule, tone: 'rule' };
  return { text: ACCOUNT_TEXT.passwordRule, tone: value === '' ? 'rule' : 'ok' };
}

/** 비밀번호 확인 칸 아래 한 줄. 비었으면 없음, 다른 것은 다 친 뒤(left — 또는 비밀번호만큼 쳤을 때)에만. */
export function confirmHint(password: string, again: string, left: boolean): Hint | undefined {
  if (again === '') return undefined;
  if (again === password) return checkPassword(password) ? undefined : { text: ACCOUNT_TEXT.match, tone: 'ok' };
  return left || [...again].length >= [...password].length ? { text: ACCOUNT_TEXT.mismatch, tone: 'bad' } : undefined;
}

export interface CardForm {
  mode: CardMode;
  confirm: ConfirmStyle;
  nick: NickCheck;
  /** 로그인 칸의 닉네임(로그인은 확인하지 않고 차 있기만 본다). */
  nickValue?: string;
  password: string;
  again: string;
}

/** 보내기 단추를 켤 수 있나. */
export function canSubmit(f: CardForm): boolean {
  if (f.mode === 'delete') return f.password !== '';
  if (f.mode === 'login') return (f.nickValue ?? '').trim() !== '' && f.password !== '';
  if (f.nick.kind !== 'ok' || checkPassword(f.password)) return false;
  return f.confirm === 'toggle' || f.again === f.password;
}

/** 기다릴 시간(서버가 알려 준 초 — 위쪽 어림)을 「15분」 「1시간」으로. 모르면 「잠시」. */
function waitText(sec: number | undefined): string {
  if (sec === undefined || !(sec > 0)) return '잠시';
  const min = Math.ceil(sec / 60);
  return min < 60 ? `${min}분` : `${Math.ceil(min / 60)}시간`;
}

/** 보낸 뒤 실패 → 카드의 한 줄(버튼 위). */
export function failureText(mode: CardMode, failure: ApiFailure, retryAfterSec?: number, detail?: string): string {
  switch (failure) {
    case 'auth':
      return mode === 'delete' ? ACCOUNT_TEXT.wrongPassword : ACCOUNT_TEXT.wrongLogin;
    case 'limited':
      return mode === 'signup'
        ? `계정을 너무 여러 번 만들었습니다. ${waitText(retryAfterSec)} 뒤에 다시 해 주세요`
        : `로그인을 너무 여러 번 시도했습니다. ${waitText(retryAfterSec)} 뒤에 다시 해 주세요`;
    case 'offline':
      return ACCOUNT_TEXT.offline;
    case 'version':
      return ACCOUNT_TEXT.version;
    case 'taken':
      return NICK_TEXT.taken;
    case 'nick':
      return detail && detail in NICK_TEXT ? NICK_TEXT[detail as NickProblem] : NICK_TEXT.banned;
    case 'password':
      return detail === 'long' ? ACCOUNT_TEXT.passwordLong : ACCOUNT_TEXT.passwordShort;
    default:
      return ACCOUNT_TEXT.server;
  }
}

/** 설정 화면 「계정」 줄의 상태. armed = 로그아웃을 한 번 눌러 확인을 기다리는 중(일시정지 화면의 두 번 누르기와 같은 규칙). */
export type AccountRowView = { kind: 'guest' } | { kind: 'member'; nickname: string; armed?: boolean };

/** 「계정」 줄에 포커스했을 때 설명 칸(이름표 · 값 → 문장). */
export function accountDetail(v: AccountRowView): { value: string; summary: string } {
  if (v.kind === 'guest') return { value: '로그인 전', summary: '로그인하면 기록 도전 기록이 전체 순위에 올라갑니다. 닉네임과 비밀번호만 있으면 됩니다.' };
  if (v.armed) return { value: v.nickname, summary: '다시 로그인하려면 비밀번호가 필요합니다. 한 번 더 누르면 로그아웃합니다.' };
  return { value: v.nickname, summary: '기록 도전에서 최고 기록을 내면 자동으로 전체 순위에 올라갑니다.' };
}
