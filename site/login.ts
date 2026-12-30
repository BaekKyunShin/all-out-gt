/**
 * 랜딩의 로그인 창(로그인 · 계정 만들기)이 들고 있는 상태와 규칙(사용자 결정 2026-12-20 — 포털·게임 런처 사이트처럼 랜딩에서 바로 로그인한다.
 * 예전에는 /play/?screen=account로 게임을 통째로 띄워 로그인했다). DOM은 모른다 — 창은 site/loginDialog.ts.
 *
 * 규칙·문구는 게임 계정 카드와 같다(src/ui/online/accountModel.ts의 순수 함수 그대로 — 붙인 화면 src/ui/menu/screens/account.ts와 같은 흐름):
 * - 열면 늘 로그인 탭(랜딩의 로그인 단추는 다른 PC에서 만든 계정으로 들어오는 사람이 누른다), 이 기기에서 로그인한 적이 있으면 닉네임을 미리 채운다.
 * - 닉네임 확인(계정 만들기만): 멈춘 뒤 400ms, 한글 조합 중이면 끝날 때까지 미룬다. 규칙은 브라우저가 먼저, 맞으면 서버에 묻고 늦게 온 답은 버린다.
 * - 보내기 실패: 단추 위 한 줄(가입 때의 닉네임 거절은 닉네임 칸), 로그인이 틀리면 비밀번호를 비우고, 횟수 제한이면 알려 준 시간 동안 단추를 끈다
 *   (탭마다 — 로그인은 잠긴 닉네임일 때만. 창을 닫았다 열어도 이 페이지 동안은 기억한다).
 * - 보내는 중에 닫아도 늦게 온 성공은 알린다(서버에서는 이미 로그인했다 — 로그인 기억을 쓰고 머리띠를 맞춘다). 늦은 실패·닉네임 답은 버린다.
 */
import { asAccount } from '../src/online/account';
import type { Api, ApiResult } from '../src/online/api';
import type { AccountAnswer } from '../src/online/types';
import {
  NICK_CHECK_DELAY_MS,
  afterFailure,
  canSubmit,
  enterTarget,
  failureText,
  firstEmpty,
  localNickCheck,
  lockHolds,
  newLock,
  nickCheckDue,
  nickCheckOf,
  nickFromFailure,
  nickOnSwitch,
  openCard,
  type CardField,
  type CardForm,
  type CardLock,
  type CardStop,
  type NickCheck,
} from '../src/ui/online/accountModel';

export type LoginMode = 'signup' | 'login';
export type { CardField, CardStop };

/** 창이 그릴 것 전부(게임 계정 카드의 AccountCardView에서 계정 지우기를 뺀 것). */
export interface LoginView {
  mode: LoginMode;
  nick: string;
  nickCheck: NickCheck;
  password: string;
  again: string;
  /** 비밀번호 칸을 한 번 떠났다(짧으면 그때 알린다). */
  passwordLeft: boolean;
  againLeft: boolean;
  /** 「만 14세 이상입니다」에 표시했다(계정 만들기만). */
  age: boolean;
  /** 보내는 중. */
  busy: boolean;
  /** 횟수 제한으로 기다리는 중(단추를 끈다). */
  locked: boolean;
  /** 보낸 뒤 실패 한 줄(failureText). */
  error?: string;
}

export interface LoginDeps {
  api: Pick<Api, 'nickname' | 'signup' | 'login'>;
  /** 이 기기에서 마지막으로 로그인한 닉네임(열 때마다 다시 읽는다 — 로그인 탭 미리 채우기). */
  lastNickname(): string | undefined;
  /** 가입·로그인 성공(서버가 답한 계정). 창을 닫은 뒤에 온 성공에도 부른다. */
  signedIn(account: AccountAnswer): void;
  render(view: Readonly<LoginView>): void;
  /** 시계(ms). 기본은 performance.now. */
  now?: () => number;
}

/** 보내기 결과: 성공 · 실패(한 줄이나 칸에 알렸다) · 보내지 않음(보낼 꼴이 아님 · 보내는 중 · 잠김). */
export type SubmitOutcome = 'ok' | 'failed' | 'ignored';

export interface LoginController {
  readonly view: Readonly<LoginView>;
  open(): void;
  close(): void;
  setMode(mode: LoginMode): void;
  /** 칸의 글자가 바뀜. composing = 한글 조합 중(이때는 닉네임을 묻지 않는다 — 조합이 끝나면 한 번 더 composing=false로 부른다). */
  input(field: CardField, value: string, composing: boolean): void;
  leave(field: CardField): void;
  /** 나이 확인의 표시를 바꾼다. */
  setAge(on: boolean): void;
  /** Enter가 할 일(지금 자리에서): 보내기 · 나이 확인에 표시('check') · 옮겨 갈 자리 · 아무것도 아님(null). */
  enterTarget(current?: CardStop | 'submit'): CardStop | 'submit' | 'check' | null;
  /** 처음 포커스할 자리(비어 있는 첫 칸). */
  firstField(): CardStop;
  /** 연 뒤 무엇이든 쳤나(닉네임을 연 때와 다르게 · 비밀번호나 확인 칸에 글자 · 나이 확인) — 바깥 누르기로 닫지 않는다(친 것을 잃지 않게). */
  touched(): boolean;
  submit(): Promise<SubmitOutcome>;
}

const blank = (mode: LoginMode, nick: string): LoginView => ({
  mode,
  nick,
  nickCheck: { kind: 'idle' },
  password: '',
  again: '',
  passwordLeft: false,
  againLeft: false,
  age: false,
  busy: false,
  locked: false,
});

export function loginController(deps: LoginDeps): LoginController {
  const { api } = deps;
  const now = deps.now ?? (() => performance.now());
  let v = blank('login', '');
  /** 연 때 읽은 마지막 닉네임(탭을 오갈 때 다시 채우기). */
  let last: string | undefined;
  /** 연 때 닉네임 칸의 글자(미리 채운 것 — touched의 기준). */
  let startNick = '';
  /** 열려 있다(닫히면 늦은 답·타이머가 창을 건드리지 않는다). */
  let alive = false;
  /** 열 때마다 오른다 — 닫기 전에 보낸 요청의 늦은 실패가 새로 연 창에 붙지 않게. */
  let opened = 0;
  /** 닉네임을 친 마지막 시각과 그때 한글 조합 중이었나(멈춘 뒤 400ms — nickCheckDue). */
  let typedAt = 0;
  let composing = false;
  let checkTimer: ReturnType<typeof setTimeout> | undefined;
  /** 닉네임 확인 차례: 글자를 고치거나 새로 물을 때마다 올라, 늦게 온 답을 버린다. */
  let checkSeq = 0;
  let lockTimer: ReturnType<typeof setTimeout> | undefined;
  /** 횟수 제한 잠금: 탭마다(이 페이지 동안 — 창을 닫았다 열어도 같은 한도면 그대로). */
  const locks: Partial<Record<LoginMode, CardLock>> = {};

  const form = (): CardForm => ({ mode: v.mode, nick: v.nickCheck, nickValue: v.nick, password: v.password, again: v.again, age: v.age, busy: v.busy, locked: v.locked });
  const render = (): void => {
    if (alive) deps.render(v);
  };

  // ── 닉네임 확인(계정 만들기만) ──
  const ask = (): void => {
    if (!alive || v.mode !== 'signup') return;
    const seq = ++checkSeq;
    const local = localNickCheck(v.nick);
    if (local !== 'ask') {
      v.nickCheck = local;
      render();
      return;
    }
    v.nickCheck = { kind: 'checking' };
    render();
    const asked = v.nick;
    void api.nickname(asked).then((r) => {
      if (!alive || seq !== checkSeq || asked !== v.nick || v.mode !== 'signup') return;
      v.nickCheck = nickCheckOf(r);
      render();
    });
  };
  /** 멈춘 뒤 400ms에 묻는다. 타이머가 조금 일찍 깨어도 묻기를 빠뜨리지 않게 남은 만큼 다시 잰다. */
  const tick = (): void => {
    if (!alive || composing) return;
    const t = now();
    if (nickCheckDue(typedAt, t, composing)) ask();
    else checkTimer = setTimeout(tick, NICK_CHECK_DELAY_MS - (t - typedAt));
  };
  const dropCheck = (): void => {
    clearTimeout(checkTimer);
    checkSeq++;
  };

  // ── 횟수 제한 잠금 ──
  /** 지금 탭의 잠금을 맞춘다: 걸려 있으면 단추를 끄고 그 한 줄을 두고 풀릴 때 다시 본다, 아니면 잠금과 그 한 줄을 걷는다. */
  const syncLock = (): void => {
    clearTimeout(lockTimer);
    const lock = locks[v.mode];
    const t = now();
    if (lock && lockHolds(v.mode, lock, t, v.nick)) {
      v.locked = true;
      v.error = lock.text;
      lockTimer = setTimeout(() => {
        syncLock();
        render();
      }, lock.until - t);
      return;
    }
    if (lock && t >= lock.until) delete locks[v.mode];
    if (v.locked) {
      v.locked = false;
      v.error = undefined;
    }
  };

  return {
    get view() {
      return v;
    },
    open() {
      alive = true;
      opened++;
      last = deps.lastNickname();
      const start = openCard({ kind: 'login', tab: 'login' }, last);
      v = blank(start.mode === 'signup' ? 'signup' : 'login', start.nick);
      startNick = start.nick;
      syncLock();
      render();
    },
    close() {
      alive = false;
      dropCheck();
      clearTimeout(lockTimer);
    },
    setMode(mode) {
      // 보내는 동안에는 탭을 바꾸지 않는다(답이 다른 탭에 붙지 않게) — 탭 표시를 되돌린다
      if (v.busy || mode === v.mode) return render();
      v.mode = mode;
      v.error = undefined;
      v.locked = false;
      v.nick = nickOnSwitch(mode, v.nick, last);
      dropCheck();
      v.nickCheck = { kind: 'idle' };
      syncLock();
      // 로그인 탭에서 친 닉네임은 계정 만들기로 오면 바로 묻는다(멈출 일이 없었다)
      if (mode === 'signup' && v.nick.trim() !== '') ask();
      render();
    },
    input(field, value, isComposing) {
      // 잠긴 동안에는 그 한 줄을 남겨 둔다(단추가 왜 꺼졌는지) — 잠금이 풀리는지는 값을 바꾼 뒤 syncLock이 본다
      if (!v.locked) v.error = undefined;
      if (field === 'nick') {
        v.nick = value;
        if (v.mode === 'signup') {
          typedAt = now();
          composing = isComposing;
          dropCheck();
          v.nickCheck = { kind: 'idle' };
          if (!isComposing) checkTimer = setTimeout(tick, NICK_CHECK_DELAY_MS);
        }
      } else if (field === 'password') v.password = value;
      else v.again = value;
      syncLock();
      render();
    },
    leave(field) {
      if (field === 'password') v.passwordLeft = true;
      if (field === 'again') v.againLeft = true;
      render();
    },
    setAge(on) {
      if (!v.busy) v.age = on;
      render();
    },
    enterTarget(current) {
      return enterTarget(form(), current);
    },
    firstField() {
      return firstEmpty(form());
    },
    touched() {
      return v.nick !== startNick || v.password !== '' || v.again !== '' || v.age;
    },
    async submit() {
      if (!alive || v.busy || !canSubmit(form())) return 'ignored';
      const mode = v.mode;
      const round = opened;
      const sentNick = v.nick;
      v.busy = true;
      v.error = undefined;
      render();
      let r: ApiResult<AccountAnswer> = mode === 'signup' ? await api.signup(sentNick, v.password) : await api.login(sentNick, v.password);
      const answer = r.ok ? asAccount(r.value) : undefined;
      // 성공 답에 계정이 없으면(서버·앞단 버그) 서버 오류로 — 틀린 계정으로 로그인 상태를 두지 않고 「보내는 중」에 멈추지 않게
      if (r.ok && answer === undefined) r = { ok: false, error: 'server', detail: 'account' };
      const here = alive && round === opened;
      if (r.ok) {
        if (here) {
          v.busy = false;
          v.password = '';
          v.again = '';
        }
        deps.signedIn(answer!);
        return 'ok';
      }
      if (!here) return 'failed';
      v.busy = false;
      const nick = nickFromFailure(mode, r.error, r.detail);
      const text = failureText(mode, r.error, r.retryAfterSec, r.detail);
      if (nick) v.nickCheck = nick;
      else v.error = text;
      const after = afterFailure(mode, r.error);
      if (after.clearPassword) v.password = '';
      if (after.lock) {
        locks[mode] = newLock(mode, now(), sentNick, text, r.retryAfterSec);
        syncLock();
      }
      render();
      return 'failed';
    },
  };
}
