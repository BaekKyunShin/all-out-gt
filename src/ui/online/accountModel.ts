import type { ApiFailure, ApiResult } from '../../online/api';
import { NICK_MAX, NICK_MIN, checkNick, isNickProblem, nickKey, type NickProblem } from '../../online/nickname';
import { PASSWORD_MAX, PASSWORD_MIN, checkNewPassword, type PasswordProblem } from '../../online/password';
import type { NickAnswer } from '../../online/types';
import { GUEST_RACE_NOTE } from '../copy';

/**
 * 계정 카드(계정 만들기 · 로그인 · 계정 지우기)와 설정 화면 「계정」 줄의 순수 뷰모델(설계 2-1 · 2-4 · 2-5). DOM을 모른다.
 * 원칙(설계 2-0): 보내기를 눌러서야 실패를 아는 일이 없게 — 칸 아래 한 줄이 치는 동안(멈춘 뒤) 바로 알린다.
 * 비밀번호는 확인 칸으로 두 번 받는다(시안 검토 2026-12-13 — 되찾을 수 없어 오타 한 번이 영구 잠김이고, 「보기」 단추는 대부분 누르지 않으며
 * 방송·화면 공유에 부담이다).
 *
 * 붙일 때(5.4) 규칙:
 * - 「로그인」으로 열면 이 기기에서 로그인한 적이 있을 때(마지막 닉네임을 기억해 둔다) 로그인 탭 + 닉네임을 미리 채우고, 처음이면 계정 만들기 탭.
 *   첫 포커스는 빈 칸(firstEmpty).
 * - 카드가 열린 동안 입력칸 밖의 ⌫는 아무 일도 하지 않는다(결과 화면의 다시 시작도, 뒤로도 아니다). 닫기는 Esc만.
 * 붙인 화면은 src/ui/menu/screens/account.ts(메뉴 화면 `account` — 여는 의도 AccountIntent).
 */

export type CardMode = 'signup' | 'login' | 'delete';
/** 글자를 적는 칸. */
export type CardField = 'nick' | 'password' | 'again';
/** 채워야 하는 자리: 글자 칸과 「만 14세 이상입니다」 표시(계정 만들기만 — 개인정보위 아동·청소년 안내서가 권하는 확인 방법, 사용자 확인 대기 2026-12-29). */
export type CardStop = CardField | 'age';

/** 로그인해야 열리는 화면(계정 기록 설계 4절 · 친구 방 설계 2-1): 손님이 열려 하면 메뉴가 계정 화면을 대신 연다(로그인 문). */
export type LoginGate = 'challenge' | 'records' | 'leaderboard' | 'friends' | 'room';

/**
 * 계정 화면을 여는 까닭: 로그인(처음이면 계정 만들기 탭) · 계정 지우기(설정 화면에서).
 * then = 로그인 문으로 열었을 때 가려던 화면 — 카드 맨 위에 그 까닭 한 줄, 로그인하면 그 화면으로 이어 간다.
 * host = then이 room일 때 그 방 주인의 닉네임(알면) — 까닭 줄이 누구의 방인지 말한다.
 * tab = 처음 이 기기여도 로그인 탭으로(주소 screen=account — 랜딩의 로그인 단추는 다른 PC에서 온 사람이 누른다).
 * from = 손님 레이스 결과의 「L 로그인」 — 카드가 결과표를 가리므로 결과표 아래 한 줄(GUEST_RACE_NOTE)이 카드 맨 위 까닭 줄로 온다.
 */
export type AccountIntent = { kind: 'login'; then?: LoginGate; host?: string; tab?: 'login'; from?: 'raceResult' } | { kind: 'delete' };

/** 로그인 문으로 연 계정 카드 맨 위의 까닭 한 줄(AccountCardView.reason). 모두 같은 꼴 — 무엇을 하려다 왔는지 + 로그인하면 된다. */
export const LOGIN_REASON: Readonly<Record<LoginGate, string>> = {
  challenge: '기록 도전은 로그인하면 할 수 있습니다',
  records: '내 기록은 로그인하면 볼 수 있습니다',
  leaderboard: '랭킹은 로그인하면 볼 수 있습니다',
  friends: '친구와 레이스는 로그인하면 할 수 있습니다',
  room: '이 방은 로그인하면 들어갈 수 있습니다',
};

/** 방 주인을 아는 초대의 까닭 줄. 닉네임이 길어 한 줄에 다 들어가지 않으면 「〈닉네임〉 님의 방은」 뒤에서만 끊긴다(나머지는 끊기지 않는 빈칸). */
const roomReason = (host: string): string => [`${host} 님의 방은`, '로그인하면 들어갈 수 있습니다'].map((s) => s.replaceAll(' ', '\u00a0')).join(' ');

/** 로그인해야 열리는 화면인가. */
export const isLoginGate = (screen: string): screen is LoginGate => Object.hasOwn(LOGIN_REASON, screen);

/**
 * 닉네임 칸의 확인 상태(계정 만들기만). unknown = 서버에 묻지 못함(인터넷·서버·횟수 제한) — 규칙은 맞으니 보내기를 막지 않는다
 * (가입 때 서버가 중복·금칙어를 다시 본다). 칸 아래는 규칙 그대로(맞다고도 틀렸다고도 하지 않는다).
 */
export type NickCheck =
  | { kind: 'idle' }
  | { kind: 'checking' }
  | { kind: 'ok' }
  | { kind: 'unknown' }
  | { kind: 'problem'; problem: NickProblem | 'taken' };

/** 칸 아래 한 줄: rule = 규칙 안내(흐리게) · ok = 맞음(확인 표시) · bad = 고칠 것(주의 색). */
export interface Hint {
  text: string;
  tone: 'rule' | 'ok' | 'bad';
}

/** 멈춘 뒤 이만큼 지나면 닉네임을 묻는다(설계 2-0). */
export const NICK_CHECK_DELAY_MS = 400;

/**
 * 닉네임 문제 문구(src/online/nickname.ts의 초안을 칸 아래 한 줄로 다듬은 것 + 중복).
 * 글자 종류 위반(chars)은 친 글자를 보고 셋으로 나눈다: 낱자(jamo) · 띄어쓰기(space) · 그 밖(chars) — nickProblemText.
 */
export const NICK_TEXT: Readonly<Record<NickProblem | 'taken' | 'jamo' | 'space', string>> = {
  short: `${NICK_MIN}자 이상 입력해 주세요`,
  long: `${NICK_MAX}자까지 쓸 수 있습니다`,
  jamo: 'ㅋ, ㅠ처럼 자음·모음만 따로 쓸 수 없습니다',
  space: '띄어쓰기 없이 입력해 주세요',
  chars: '한글·영문·숫자와 - _만 쓸 수 있습니다',
  edge: '기호(- _)는 맨 앞이나 맨 끝에 올 수 없습니다',
  double: '기호(- _)는 연달아 쓸 수 없습니다',
  banned: '쓸 수 없는 닉네임입니다',
  taken: '이미 사용 중인 닉네임입니다',
};

export const ACCOUNT_TEXT = {
  signupTab: '계정 만들기',
  nickRule: `한글·영문·숫자 ${NICK_MIN}~${NICK_MAX}자`,
  nickOk: '사용할 수 있는 닉네임입니다',
  passwordRule: `${PASSWORD_MIN}자 이상`,
  passwordShort: `${PASSWORD_MIN}자 이상 입력해 주세요`,
  passwordLong: `${PASSWORD_MAX}자까지 쓸 수 있습니다`,
  passwordCommon: '너무 흔한 비밀번호라 쓸 수 없습니다',
  passwordNick: '닉네임과 다른 비밀번호를 입력해 주세요',
  mismatch: '비밀번호가 서로 다릅니다',
  match: '비밀번호가 같습니다',
  forget: '비밀번호를 잊으면 되찾을 수 없습니다',
  /** 계정 만들기의 나이 확인(누르면 표시된다)과 그 옆의 링크. */
  age: '만 14세 이상입니다',
  policy: '개인정보 처리방침',
  /** 나이 확인과 처리방침 링크에서 Enter의 이름(조작 안내 줄). */
  check: '체크',
  openTab: '새 탭에서 열기',
  wrongLogin: '닉네임 또는 비밀번호가 맞지 않습니다',
  wrongPassword: '비밀번호가 맞지 않습니다',
  offline: '인터넷에 연결되지 않았습니다. 연결을 확인하고 다시 시도해 주세요',
  server: '서버에 문제가 있습니다. 잠시 뒤 다시 시도해 주세요',
  version: '새 버전이 나왔습니다. 새로 고침한 뒤 다시 해 주세요',
  /** 계정 지우기 첫 문장: 「<닉네임>」 뒤에 붙는다. 기록은 계정에만 있어(계정 기록) 계정과 함께 모두 지워진다 — 남는 것은 말하지 않는다. */
  deleteRest: ' 계정과 기록을 모두 지웁니다.',
  /** 계정 지우기 둘째 줄(첫 문장과 같은 크기·색, 줄을 바꿔 — 「되돌릴 수 / 없습니다.」로 끊기지 않게). */
  deleteUndo: '되돌릴 수 없습니다.',
  next: '다음',
  /** 설정 화면 「계정」 줄: 로그아웃을 보내는 중(설명 칸 문장). */
  loggingOut: '로그아웃하는 중입니다.',
  /**
   * 설정 화면 「계정」 줄의 로그아웃 실패(설명 칸 한 줄 — 로그인 상태는 그대로): 인터넷 · 그 밖(서버·횟수 제한).
   * 단추는 확인 상태 그대로라 한 번 더 누르면 바로 다시 보낸다 — 그래서 「다시 눌러 주세요」.
   */
  logoutOffline: '로그아웃하지 못했습니다. 인터넷 연결을 확인하고 다시 눌러 주세요.',
  logoutServer: '로그아웃하지 못했습니다. 잠시 뒤 다시 눌러 주세요.',
} as const;

/** 카드 맨 아래 버튼(보내는 동안은 busy). 계정 만들기 탭 이름도 단추와 같은 말이다. */
export const SUBMIT_LABEL: Readonly<Record<CardMode, { idle: string; busy: string }>> = {
  signup: { idle: ACCOUNT_TEXT.signupTab, busy: '만드는 중' },
  login: { idle: '로그인', busy: '로그인하는 중' },
  delete: { idle: '계정 지우기', busy: '지우는 중' },
};

/** 칸 차례(모양마다 보이는 칸만). */
export const CARD_FIELDS: Readonly<Record<CardMode, readonly CardStop[]>> = {
  signup: ['nick', 'password', 'again', 'age'],
  login: ['nick', 'password'],
  delete: ['password'],
};

/**
 * 닉네임을 물을 때가 됐나: 마지막 입력에서 400ms가 지났고 한글 조합 중이 아니다.
 * 조합 중의 글자(「다」를 치는 동안의 「ㄷ」)는 낱자라 규칙에 걸린다 — 조합이 끝나야(compositionend) 센다.
 */
export function nickCheckDue(lastInputAt: number, now: number, composing = false): boolean {
  return !composing && now - lastInputAt >= NICK_CHECK_DELAY_MS;
}

/** 브라우저에서 먼저 보는 규칙(서버와 같은 코드). 규칙에 맞으면 'ask' — 중복·금칙어는 서버에 묻는다. */
export function localNickCheck(value: string): NickCheck | 'ask' {
  if (value.trim() === '') return { kind: 'idle' };
  const problem = checkNick(value);
  return problem ? { kind: 'problem', problem } : 'ask';
}

/** 닉네임 확인 답(GET /api/nickname) → 칸의 상태. 쓸 수 없는데 까닭이 없으면 「쓸 수 없는 닉네임」으로. 묻지 못했으면 unknown. */
export function nickCheckOf(r: ApiResult<NickAnswer>): NickCheck {
  if (!r.ok) return { kind: 'unknown' };
  if (r.value.available) return { kind: 'ok' };
  return { kind: 'problem', problem: r.value.problem ?? 'banned' };
}

/**
 * 가입을 보낸 뒤 서버가 닉네임을 거절했으면(그사이 남이 가져간 중복 · 규칙) 닉네임 칸의 상태 — 화면은 단추 위 한 줄 대신 칸에 알린다
 * (칸에는 「사용할 수 있는 닉네임입니다」가 남아 있어 둘이 엇갈린다). 닉네임과 무관하면 undefined.
 */
export function nickFromFailure(mode: CardMode, failure: ApiFailure, detail?: string): NickCheck | undefined {
  if (mode !== 'signup') return undefined;
  if (failure === 'taken') return { kind: 'problem', problem: 'taken' };
  if (failure === 'nick') return { kind: 'problem', problem: isNickProblem(detail) ? detail : 'banned' };
  return undefined;
}

/**
 * 카드를 여는 모양: 로그인은 이 기기에서 로그인한 적이 있으면(last) 로그인 탭 + 닉네임 미리 채움, 처음이면 계정 만들기 탭
 * (로그인 탭을 정해 열면(tab) 처음이어도 로그인 탭). 로그인 문으로 열었으면(then) 맨 위의 까닭 한 줄(reason)도 — 손님 레이스 결과에서
 * 열었으면(from) 결과표 아래 한 줄 그대로.
 */
export function openCard(intent: AccountIntent, last?: string): { mode: CardMode; nick: string; reason?: string } {
  if (intent.kind === 'delete') return { mode: 'delete', nick: '' };
  const start = last || intent.tab === 'login' ? { mode: 'login' as const, nick: last ?? '' } : { mode: 'signup' as const, nick: '' };
  const reason = intent.then === 'room' && intent.host ? roomReason(intent.host) : intent.then ? LOGIN_REASON[intent.then] : intent.from === 'raceResult' ? GUEST_RACE_NOTE : undefined;
  return reason ? { ...start, reason } : start;
}

/** 홑자모(ㅋ·ㅠ — 호환 자모와 조합용 자모). */
const JAMO = /[ᄀ-ᇿㄱ-ㆎꥠ-꥿ힰ-퟿]/u;

/** 문제 → 칸 아래 문구. 글자 종류 위반은 친 글자(raw)를 보고 낱자 · 띄어쓰기 · 그 밖으로 나눈다. */
export function nickProblemText(problem: NickProblem | 'taken', raw: string): string {
  if (problem !== 'chars') return NICK_TEXT[problem];
  if (JAMO.test(raw)) return NICK_TEXT.jamo;
  if (/\s/u.test(raw.trim())) return NICK_TEXT.space;
  return NICK_TEXT.chars;
}

/** 닉네임 칸 아래 한 줄(계정 만들기). 확인하는 동안에는 규칙을 그대로 두고 칸 안의 작은 표시만 바뀐다(한 줄이 깜빡이지 않게). */
export function nickHint(check: NickCheck, raw = ''): Hint {
  switch (check.kind) {
    case 'ok':
      return { text: ACCOUNT_TEXT.nickOk, tone: 'ok' };
    case 'problem':
      return { text: nickProblemText(check.problem, raw), tone: 'bad' };
    default:
      return { text: ACCOUNT_TEXT.nickRule, tone: 'rule' };
  }
}

/** 새 비밀번호의 문제 → 문구(칸 아래 · 서버 답). */
const PASSWORD_TEXT: Readonly<Record<PasswordProblem, string>> = {
  short: ACCOUNT_TEXT.passwordShort,
  long: ACCOUNT_TEXT.passwordLong,
  common: ACCOUNT_TEXT.passwordCommon,
  nick: ACCOUNT_TEXT.passwordNick,
};

/**
 * 비밀번호 칸 아래 한 줄(계정 만들기). 치는 동안 짧다고 나무라지 않는다 — 규칙이 채워지면 확인 표시, 칸을 떠난 뒤(left)에도 짧으면 문제.
 * 너무 긴 것 · 아주 흔한 것 · 닉네임(nick)과 같은 것은 치는 동안에도 바로.
 */
export function passwordHint(value: string, left: boolean, nick = ''): Hint {
  const problem = value === '' ? undefined : checkNewPassword(value, nick);
  if (problem && (problem !== 'short' || left)) return { text: PASSWORD_TEXT[problem], tone: 'bad' };
  return { text: ACCOUNT_TEXT.passwordRule, tone: value === '' || problem ? 'rule' : 'ok' };
}

/**
 * 비밀번호 확인 칸 아래 한 줄: 평소에는 비밀번호를 잊으면 되찾을 수 없다는 말(두 번 적게 하는 까닭 — 2026-12-29에 단추 위에서 옮겼다),
 * 같으면 같다고(나이 확인이 남아 단추가 아직 꺼져 있어도 비밀번호는 다 됐다고 알게), 다르면 다르다고 — 다 친 뒤(left — 또는 비밀번호만큼 쳤을 때)에만.
 */
export function confirmHint(password: string, again: string, left: boolean, nick = ''): Hint {
  if (again !== '' && again === password && checkNewPassword(password, nick) === undefined) return { text: ACCOUNT_TEXT.match, tone: 'ok' };
  const wrong = again !== '' && again !== password && (left || [...again].length >= [...password].length);
  return wrong ? { text: ACCOUNT_TEXT.mismatch, tone: 'bad' } : { text: ACCOUNT_TEXT.forget, tone: 'rule' };
}

export interface CardForm {
  mode: CardMode;
  nick: NickCheck;
  /** 닉네임 칸의 글자(로그인은 확인하지 않고 차 있기만 본다). */
  nickValue?: string;
  password: string;
  again: string;
  /** 「만 14세 이상입니다」에 표시했다(계정 만들기만). */
  age?: boolean;
  /** 보내는 중. */
  busy?: boolean;
  /** 횟수 제한으로 기다리는 중(단추를 끈다). */
  locked?: boolean;
}

/** 그 칸이 채워졌나(보낼 수 있는 꼴인가). */
function satisfied(f: CardForm, field: CardStop): boolean {
  if (field === 'age') return f.age === true;
  if (field === 'nick') return f.mode === 'signup' ? f.nick.kind === 'ok' || f.nick.kind === 'unknown' : (f.nickValue ?? '').trim() !== '';
  if (field === 'password') return f.mode === 'signup' ? checkNewPassword(f.password, f.nickValue ?? '') === undefined : f.password !== '';
  return f.again !== '' && f.again === f.password;
}

/** 보내기 단추를 켤 수 있나. */
export function canSubmit(f: CardForm): boolean {
  return !f.locked && CARD_FIELDS[f.mode].every((field) => satisfied(f, field));
}

/** 처음 포커스할 칸: 비어 있는 첫 칸(로그인 탭에 닉네임을 미리 채웠으면 비밀번호). 다 차 있으면 첫 칸. */
export function firstEmpty(f: CardForm): CardStop {
  const fields = CARD_FIELDS[f.mode];
  const empty = (field: CardStop): boolean => (field === 'age' ? f.age !== true : (field === 'nick' ? (f.nickValue ?? '') : field === 'password' ? f.password : f.again) === '');
  return fields.find(empty) ?? fields[0]!;
}

/** 확인을 기다리는 닉네임(계정 만들기 — 멈추기 전 · 확인 중): 고칠 칸이 아니다(답이 오면 맞거나 문제가 된다). */
function pending(f: CardForm, field: CardStop): boolean {
  if (field !== 'nick' || f.mode !== 'signup') return false;
  return f.nick.kind === 'checking' || (f.nick.kind === 'idle' && (f.nickValue ?? '').trim() !== '');
}

/**
 * Enter가 하는 일: 다 맞으면 보내기('submit'), 아니면 고칠 칸으로 — 지금 칸이 그 첫 칸이면 다음 칸(치는 중인 닉네임을 확인하는 동안에도 다음으로
 * 넘어간다), 아니면 문제 있는 첫 칸. 확인을 기다리는 닉네임은 고칠 칸으로 치지 않는다(비밀번호에서 Enter를 눌렀는데 확인이 늦어 닉네임으로
 * 되돌아가지 않게) — 나머지가 다 맞으면 답을 기다린다(null — 답이 오면 단추가 켜진다). 보내는 중·기다리는 중이면 아무것도 하지 않는다(null).
 * 나이 확인에 서서 아직 표시하지 않았으면 표시부터 한다('check').
 */
export function enterTarget(f: CardForm, current?: CardStop | 'seg' | 'submit'): CardStop | 'submit' | 'check' | null {
  if (f.busy || f.locked) return null;
  if (current === 'age' && f.age !== true) return 'check';
  if (canSubmit(f)) return 'submit';
  const fields = CARD_FIELDS[f.mode];
  const first = fields.find((field) => !satisfied(f, field) && !pending(f, field));
  if (first === undefined) return null;
  if (current !== first) return first;
  // 글자 칸이 남았으면 다음 칸으로. 마지막 글자 칸이 틀렸으면 그 자리에 둔다(나이 확인으로 넘기면 고칠 것을 두고 지나간다)
  const next = fields[fields.indexOf(first) + 1];
  return next === undefined || next === 'age' ? first : next;
}

/** 조작 안내 줄의 Enter 이름: 보내기면 단추 이름(단추에 포커스가 있어도), 나이 확인에 표시하면 「체크」, 다른 칸으로 가면 「다음」, 아무 일도 없으면(제자리 · 보내는 중) 안내하지 않는다. */
export function enterLabel(f: CardForm, current?: CardStop | 'seg' | 'submit'): string | null {
  const t = enterTarget(f, current);
  if (t === 'submit') return SUBMIT_LABEL[f.mode].idle;
  if (t === 'check') return ACCOUNT_TEXT.check;
  return t === null || t === current ? null : ACCOUNT_TEXT.next;
}

/** 기다릴 시간(서버가 알려 준 초 — 위쪽 어림)을 「15분」 「1시간」으로. 모르면 「잠시」. */
export function waitText(sec: number | undefined): string {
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
      // 가입 한도는 인터넷 하나를 여럿이 쓰는 곳(PC방 · 학교)에서도 걸린다 — 한 번도 만든 적 없는 사람에게 여러 번 만들었다고 하지 않는다
      return mode === 'signup'
        ? `지금은 계정을 만들 수 없습니다. ${waitText(retryAfterSec)} 뒤에 다시 해 주세요`
        : `로그인을 너무 여러 번 시도했습니다. ${waitText(retryAfterSec)} 뒤에 다시 해 주세요`;
    case 'offline':
      return ACCOUNT_TEXT.offline;
    case 'version':
      return ACCOUNT_TEXT.version;
    case 'taken':
      return NICK_TEXT.taken;
    case 'nick':
      return NICK_TEXT[isNickProblem(detail) ? detail : 'banned'];
    case 'password':
      return detail !== undefined && Object.hasOwn(PASSWORD_TEXT, detail) ? PASSWORD_TEXT[detail as PasswordProblem] : ACCOUNT_TEXT.passwordShort;
    default:
      return ACCOUNT_TEXT.server;
  }
}

/** 실패 뒤 카드가 할 일: 로그인·지우기가 틀리면 비밀번호 칸을 비운다(포커스는 그대로), 횟수 제한이면 기다리는 동안 단추를 끈다. */
export function afterFailure(mode: CardMode, failure: ApiFailure): { clearPassword: boolean; lock: boolean } {
  return { clearPassword: failure === 'auth' && mode !== 'signup', lock: failure === 'limited' };
}

/**
 * 계정 지우기의 auth가 로그인이 풀린 것인가(비밀번호만 틀리면 서버가 detail 'password'를 붙인다 — 그 밖의 auth는 열쇠 만료·지움).
 * 그러면 「비밀번호가 맞지 않습니다」가 아니라 로그인 전으로 돌아간다(설계 2-5).
 */
export function signedOut(mode: CardMode, failure: ApiFailure, detail?: string): boolean {
  return mode === 'delete' && failure === 'auth' && detail !== 'password';
}

/** 횟수 제한에 서버가 기다릴 시간을 알려 주지 않았을 때(앞단 방화벽의 429 등) 단추를 끄는 시간. */
export const LOCK_FALLBACK_SEC = 60;

/** 횟수 제한 뒤 단추를 끄는 시간(ms): 서버가 알려 준 초(그 한도의 창 길이 — 위쪽 어림), 모르면 1분. 지나면 다시 켜고 그 한 줄도 지운다(newLock). */
export function lockMs(retryAfterSec?: number): number {
  const sec = retryAfterSec !== undefined && retryAfterSec > 0 ? retryAfterSec : LOCK_FALLBACK_SEC;
  return sec * 1000;
}

/** 횟수 제한 잠금 하나. 화면은 탭(모양)마다 따로 기억한다 — 탭을 오가도 같은 한도면 풀리지 않는다. */
export interface CardLock {
  /** 풀리는 시각(부른 쪽 시계 — performance.now 등, ms). */
  until: number;
  /** 로그인: 잠긴 닉네임(로그인 한도는 닉네임마다 — 다른 닉네임은 걸리지 않는다). 계정 만들기(접속 주소마다)·지우기(그 계정)는 없다. */
  nick?: string;
  /** 잠긴 동안 단추 위 한 줄(failureText). */
  text: string;
}

/** 보낸 뒤 limited → 그 탭의 잠금(지금부터 lockMs 동안, 로그인은 보낸 닉네임에). */
export function newLock(mode: CardMode, now: number, nick: string, text: string, retryAfterSec?: number): CardLock {
  const until = now + lockMs(retryAfterSec);
  return mode === 'login' ? { until, nick, text } : { until, text };
}

/**
 * 그 탭에 지금 잠금이 걸려 있나: 시간이 남았고, 로그인은 잠긴 닉네임과 같은 이름일 때(nickKey — 대소문자·닮은 글자만 다르면 서버도 같은 이름).
 * 비밀번호만 고쳐서는 같은 한도라 그대로, 로그인의 닉네임을 다른 이름으로 고치면 풀리고 되돌리면 다시 걸린다.
 */
export function lockHolds(mode: CardMode, lock: CardLock | undefined, now: number, nick: string): boolean {
  if (!lock || now >= lock.until) return false;
  return mode !== 'login' || nickKey(lock.nick ?? '') === nickKey(nick);
}

/**
 * 탭을 바꿀 때 닉네임 칸: 로그인 탭에 미리 채운 내 닉네임(last) 그대로 계정 만들기로 가면 비운다(내 이름을 물으면 「이미 사용 중인…」이 뜬다).
 * 비운 채 로그인 탭으로 돌아오면 다시 채운다. 친 것은 그대로 둔다.
 */
export function nickOnSwitch(to: 'signup' | 'login', nick: string, last?: string): string {
  if (to === 'signup') return last !== undefined && nick === last ? '' : nick;
  return nick === '' && last ? last : nick;
}

/**
 * 설정 화면 「계정」 줄의 상태. armed = 로그아웃을 한 번 눌러 확인을 기다리는 중(일시정지 화면의 두 번 누르기와 같은 규칙),
 * busy = 로그아웃을 보낸 뒤 답을 기다리는 중, error = 로그아웃 실패 한 줄(로그인 상태는 그대로 — logoutOutcome).
 */
export type AccountRowView = { kind: 'guest' } | { kind: 'member'; nickname: string; armed?: boolean; busy?: boolean; error?: string };

/**
 * 「계정」 줄에 포커스했을 때 설명 칸(이름표 · 값 → 문장). 보내는 중에는 「로그아웃하는 중」(확인 문장의 「한 번 더 누르면」을 남기지 않는다 —
 * 눌러도 아무 일이 없다. 계정 카드의 보내기 단추가 「지우는 중」으로 바뀌는 것과 같다).
 */
export function accountDetail(v: AccountRowView): { value: string; summary: string } {
  if (v.kind === 'guest') return { value: '로그인 전', summary: '로그인하면 기록이 남고, 어느 PC에서나 볼 수 있습니다.' };
  if (v.busy) return { value: v.nickname, summary: ACCOUNT_TEXT.loggingOut };
  if (v.error) return { value: v.nickname, summary: v.error };
  if (v.armed) return { value: v.nickname, summary: '다시 로그인하려면 비밀번호가 필요합니다. 한 번 더 누르면 로그아웃합니다.' };
  return { value: v.nickname, summary: '기록은 이 계정에 남아 어느 PC에서나 볼 수 있습니다.' };
}

/**
 * 로그아웃 단추를 누름: 처음이면 확인 상태(armed — 보내지 않는다), 확인 상태에서 한 번 더면 보낸다(busy). 실패 한 줄은 누르면 걷힌다
 * (실패한 뒤에도 단추에 그대로 있었으면 확인 상태라 한 번에 다시 보낸다). 보내는 중·로그인 전이면 그대로.
 */
export function pressLogout(v: AccountRowView): { view: AccountRowView; send: boolean } {
  if (v.kind !== 'member' || v.busy) return { view: v, send: false };
  const base = { kind: 'member' as const, nickname: v.nickname, armed: true };
  return v.armed ? { view: { ...base, busy: true }, send: true } : { view: base, send: false };
}

/** 로그아웃 단추에서 포커스가 떠남(↑↓ · ←→ · 마우스): 확인 상태와 실패 한 줄을 걷는다. 보내는 중이면 그대로(답이 정한다). */
export function leaveLogout(v: AccountRowView): AccountRowView {
  if (v.kind !== 'member' || v.busy) return v;
  return { kind: 'member', nickname: v.nickname };
}

/**
 * 로그아웃 답 → 이 기기의 로그인 상태를 지울지. 성공이면 지운다. auth도 지운다(서버에서 이미 풀렸다 — 지금 서버는 로그아웃에 auth를 답하지 않지만).
 * 그 밖(인터넷 · 서버 · 횟수 제한)이면 로그인 열쇠(쿠키)가 살아 있을 수 있어 로그인 상태를 그대로 두고 설명 칸에 한 줄 — 지우면 화면은
 * 로그인 전인데 이 브라우저의 열쇠는 그대로 쓸 수 있어, 공용 PC에서 로그아웃했다고 믿고 떠나게 된다.
 */
export function logoutOutcome(r: ApiResult<null>): { signOut: true } | { signOut: false; error: string } {
  if (r.ok || r.error === 'auth') return { signOut: true };
  return { signOut: false, error: r.error === 'offline' ? ACCOUNT_TEXT.logoutOffline : ACCOUNT_TEXT.logoutServer };
}
