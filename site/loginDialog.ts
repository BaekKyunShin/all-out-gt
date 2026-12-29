/**
 * 랜딩의 로그인 창(site/index.html의 <dialog data-login-dialog>): 머리띠 「로그인」과 내 기록 카드 「로그인」(data-login-open)이 연다.
 * 상태·규칙은 site/login.ts(게임 계정 카드와 같은 순수 규칙), 여기는 창과 칸을 잇기만 한다.
 *
 * - showModal: 뒤쪽을 막고(초점이 창 안에만) Esc로 닫힌다. 닫기 단추 · 바깥(배경) 누르기로도 닫고, 연 단추로 초점을 돌려준다.
 *   바깥은 누르기 시작한 곳도 바깥일 때만(칸에서 글자를 고르다 바깥에서 놓아도 닫히지 않게), 칸에 무엇이든 쳤으면 바깥으로는 닫지 않는다
 *   (친 것을 잃지 않게 — Esc · 닫기 단추는 닫는다). 한글 조합 중의 Esc는 조합만 끝낸다.
 * - 탭: 마우스로 누르면 그 탭의 첫 빈칸으로 초점, 키보드(Enter · Space · ← →)면 탭에 그대로.
 * - 실패 한 줄(role=alert)은 늘 DOM에 두고 글자만 바꾼다(넣고 빼면 읽어 주는 프로그램이 놓친다).
 * - 웹 폼 그대로(비밀번호 관리자가 알아보게): <form> · 이름표 · autocomplete(username · current-password / new-password).
 *   Enter는 게임 카드와 같다 — 다 맞으면 보내기(requestSubmit — 폼 보내기), 아니면 고칠 칸으로. 한글 조합 중의 Enter는 조합만 끝낸다.
 * - 성공하면 게임과 같은 로그인 기억(src/online/account.ts AccountState.set — 번호·닉네임 + 마지막 닉네임)을 쓰고 창을 닫은 뒤 onSignedIn.
 *   로그인 열쇠는 서버가 준 HttpOnly 쿠키(같은 출처) — 둘이 있으니 「게임 시작」을 누르면 게임도 로그인한 채로 열린다.
 * - 계정 만들기의 마지막 줄은 나이 확인(웹 체크 상자 그대로 — Space로 켜고 끄고, Enter는 게임 카드처럼 표시한 뒤 보내기)과 개인정보 처리방침 링크.
 * - 칸 아래 한 줄은 계정 만들기만(게임 카드와 같다 — 로그인은 서버 답만 단추 위 한 줄로). 닉네임 칸 아래 한 줄은 바뀔 때만 다시 쓴다(aria-live — 같은 말을 거듭 읽지 않게).
 */
import { AccountState } from '../src/online/account';
import { httpApi, type Api } from '../src/online/api';
import { NICK_MAX } from '../src/online/nickname';
import type { AccountAnswer } from '../src/online/types';
import type { StorageLike } from '../src/save/store';
import { ACCOUNT_TEXT, SUBMIT_LABEL, canSubmit, confirmHint, nickHint, passwordHint, type Hint } from '../src/ui/online/accountModel';
import { loginController, type CardField, type CardStop, type LoginMode, type LoginView } from './login';

export interface LoginDialogOptions {
  dialog: HTMLDialogElement;
  /** 로그인 기억을 쓸 곳(localStorage — 없으면 서버 로그인만 되고 기억은 남지 않는다). */
  storage: StorageLike | null;
  api?: Pick<Api, 'nickname' | 'signup' | 'login'>;
  /**
   * 로그인했다(로그인 기억은 이미 썼다). shown = 창이 떠 있을 때 온 성공(창은 닫았다 — 초점을 어디로 옮길지는 부른 쪽이 정한다).
   * 보내는 중에 창을 닫아 늦게 온 성공이면 거짓.
   */
  onSignedIn(account: AccountAnswer, shown: boolean): void;
  /** 여는 단추를 눌렀을 때 열어도 되나(거짓이면 열지 않는다 — 다른 탭에서 이미 로그인해 다시 묻기만 할 때). */
  beforeOpen?: () => boolean;
  /** 창이 열리고 닫힐 때(첫 화면 사진 넘김 멈추기 등). */
  onToggle?: (open: boolean) => void;
  now?: () => number;
}

/** 여는 단추를 누른 것이 창을 열 누름인가: 왼쪽 단추 한 번만. 수정 키(새 탭 등)·가운데 단추는 링크 그대로(게임의 계정 화면). */
export function opensDialog(e: Pick<MouseEvent, 'button' | 'metaKey' | 'ctrlKey' | 'shiftKey' | 'altKey' | 'defaultPrevented'>): boolean {
  return !e.defaultPrevented && e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey;
}

const FIELDS: readonly CardField[] = ['nick', 'password', 'again'];
const MODES: readonly LoginMode[] = ['login', 'signup'];
const SVG = 'http://www.w3.org/2000/svg';

export function mountLogin(o: LoginDialogOptions): { open(opener?: HTMLElement | null): void } {
  const { dialog, storage } = o;
  const doc = dialog.ownerDocument;
  const q = <T extends Element>(sel: string): T => {
    const el = dialog.querySelector<T>(sel);
    if (!el) throw new Error(`로그인 창에 ${sel}이 없다`);
    return el;
  };
  const form = q<HTMLFormElement>('[data-login-form]');
  const panel = q<HTMLElement>('[role="tabpanel"]');
  const error = q<HTMLElement>('[data-login-error]');
  const submit = q<HTMLButtonElement>('[data-login-submit]');
  const dots = q<HTMLElement>('[data-login-dots]');
  const tabs = Object.fromEntries(MODES.map((m) => [m, q<HTMLButtonElement>(`[data-login-tab="${m}"]`)])) as Record<LoginMode, HTMLButtonElement>;
  const field = (k: CardField) => ({ row: q<HTMLElement>(`[data-login-row="${k}"]`), input: q<HTMLInputElement>(`[data-login-input="${k}"]`), hint: q<HTMLElement>(`[data-login-hint="${k}"]`) });
  const f = { nick: field('nick'), password: field('password'), again: field('again') };
  const ageRow = q<HTMLElement>('[data-login-row="age"]');
  const age = q<HTMLInputElement>('[data-login-age]');
  /** 채워야 하는 자리마다 초점을 받는 것. */
  const stops: Record<CardStop, HTMLElement> = { nick: f.nick.input, password: f.password.input, again: f.again.input, age };

  // 문구·길이는 게임과 같은 곳에서(HTML에는 자리만)
  f.nick.input.maxLength = NICK_MAX;
  tabs.login.textContent = SUBMIT_LABEL.login.idle;
  tabs.signup.textContent = ACCOUNT_TEXT.signupTab;
  q<HTMLElement>('[data-login-age-label]').textContent = ACCOUNT_TEXT.age;
  q<HTMLElement>('[data-login-policy]').textContent = ACCOUNT_TEXT.policy;

  /** 창을 연 단추(닫히면 초점을 돌려준다 — 로그인에 성공해 닫을 때는 부른 쪽이 정하니 비운다). */
  let opener: HTMLElement | null = null;
  /** 지금 누르기가 바깥(배경)에서 시작했나. */
  let downOnBackdrop = false;
  /** 칸마다 한글 조합 중인가. */
  const composing: Record<CardField, boolean> = { nick: false, password: false, again: false };
  /** 칸 아래 한 줄을 마지막으로 쓴 꼴(같으면 다시 쓰지 않는다). */
  const painted: Partial<Record<CardField, string>> = {};

  const paint = (k: CardField, hint: Hint | undefined): void => {
    const { row, input, hint: el } = f[k];
    const bad = hint?.tone === 'bad';
    row.classList.toggle('is-bad', bad);
    input.setAttribute('aria-invalid', String(bad));
    const shown = hint ? `${hint.tone}:${hint.text}` : '';
    if (painted[k] === shown) return;
    painted[k] = shown;
    el.dataset.tone = hint?.tone ?? 'none';
    el.replaceChildren();
    if (!hint) return;
    if (hint.tone === 'ok') {
      const s = doc.createElementNS(SVG, 'svg');
      s.setAttribute('class', 'login__check');
      s.setAttribute('viewBox', '0 0 12 12');
      s.setAttribute('aria-hidden', 'true');
      const p = doc.createElementNS(SVG, 'path');
      p.setAttribute('d', 'M2.4 6.3 5 8.8 9.7 3.4');
      s.append(p);
      el.append(s);
    }
    el.append(hint.text);
  };

  const render = (v: Readonly<LoginView>): void => {
    const signup = v.mode === 'signup';
    dialog.dataset.mode = v.mode;
    for (const m of MODES) {
      const on = m === v.mode;
      tabs[m].setAttribute('aria-selected', String(on));
      tabs[m].tabIndex = on ? 0 : -1;
    }
    panel.setAttribute('aria-labelledby', tabs[v.mode].id);
    const values: Record<CardField, string> = { nick: v.nick, password: v.password, again: v.again };
    for (const k of FIELDS) if (f[k].input.value !== values[k]) f[k].input.value = values[k];
    f.password.input.setAttribute('autocomplete', signup ? 'new-password' : 'current-password');
    f.again.row.hidden = !signup;
    ageRow.hidden = !signup;
    age.checked = v.age;
    paint('nick', signup ? nickHint(v.nickCheck, v.nick) : undefined);
    paint('password', signup ? passwordHint(v.password, v.passwordLeft, v.nick) : undefined);
    paint('again', signup ? confirmHint(v.password, v.again, v.againLeft, v.nick) : undefined);
    for (const k of FIELDS) f[k].row.classList.toggle('is-quiet', !signup);
    dots.dataset.s = signup ? v.nickCheck.kind : 'idle';
    if (error.textContent !== (v.error ?? '')) error.textContent = v.error ?? '';
    const busy = v.busy;
    form.classList.toggle('is-busy', busy);
    for (const k of FIELDS) f[k].input.readOnly = busy;
    submit.textContent = busy ? SUBMIT_LABEL[v.mode].busy : SUBMIT_LABEL[v.mode].idle;
    submit.classList.toggle('is-busy', busy);
    submit.setAttribute('aria-busy', String(busy));
    const ready = canSubmit({ mode: v.mode, nick: v.nickCheck, nickValue: v.nick, password: v.password, again: v.again, age: v.age, locked: v.locked });
    // 보내는 동안은 단추를 끄지 않는다(초점이 떨어지지 않게) — 두 번 보내기는 상태가 막는다
    submit.disabled = !ready && !busy;
  };

  const c = loginController({
    api: o.api ?? httpApi(),
    // 열 때마다 저장소에서 다시 읽는다(다른 탭·게임에서 로그인·로그아웃했을 수 있다)
    lastNickname: () => new AccountState(storage).lastNickname,
    signedIn(account) {
      new AccountState(storage).set(account);
      const shown = dialog.open;
      if (shown) {
        opener = null;
        dialog.close();
      }
      o.onSignedIn(account, shown);
    },
    render,
    now: o.now,
  });

  const open = (from: HTMLElement | null = null): void => {
    if (dialog.open) return;
    opener = from ?? (doc.activeElement instanceof HTMLElement ? doc.activeElement : null);
    c.open();
    dialog.showModal();
    dialog.scrollTop = 0;
    stops[c.firstField()].focus();
    o.onToggle?.(true);
  };

  for (const a of doc.querySelectorAll<HTMLElement>('[data-login-open]')) {
    a.addEventListener('click', (e) => {
      if (!opensDialog(e)) return;
      e.preventDefault();
      if (o.beforeOpen && !o.beforeOpen()) return;
      open(a);
    });
  }

  q('[data-login-close]').addEventListener('click', () => dialog.close());
  dialog.addEventListener('pointerdown', (e) => {
    downOnBackdrop = e.target === dialog;
  });
  dialog.addEventListener('click', (e) => {
    if (e.target === dialog && downOnBackdrop && !c.touched()) dialog.close();
    downOnBackdrop = false;
  });
  // Esc: 한글 조합 중이면 조합만 끝낸다(창을 닫지 않는다)
  dialog.addEventListener('cancel', (e) => {
    if (FIELDS.some((k) => composing[k])) e.preventDefault();
  });
  dialog.addEventListener('close', () => {
    c.close();
    for (const k of FIELDS) composing[k] = false;
    const back = opener;
    opener = null;
    back?.focus({ preventScroll: true });
    o.onToggle?.(false);
  });

  for (const k of FIELDS) {
    const { input } = f[k];
    input.addEventListener('compositionstart', () => (composing[k] = true));
    input.addEventListener('compositionend', () => {
      composing[k] = false;
      c.input(k, input.value, false);
    });
    input.addEventListener('input', (e) => c.input(k, input.value, composing[k] || (e as InputEvent).isComposing === true));
    input.addEventListener('blur', () => c.leave(k));
  }
  age.addEventListener('change', () => c.setAge(age.checked));

  for (const m of MODES) {
    tabs[m].addEventListener('click', (e) => {
      c.setMode(m);
      // 마우스로 누름(detail = 누른 횟수): 그 탭의 첫 빈칸으로. 키보드로 누른 click은 detail 0 — 탭에 그대로
      if (e.detail > 0) stops[c.firstField()].focus();
    });
  }
  q('[data-login-tabs]').addEventListener('keydown', (e) => {
    const ke = e as KeyboardEvent;
    const i = MODES.indexOf(dialog.dataset.mode as LoginMode);
    const n = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: MODES.length - 1 }[ke.key];
    if (n === undefined) return;
    ke.preventDefault();
    const next = MODES[(n + MODES.length) % MODES.length]!;
    c.setMode(next);
    tabs[next].focus();
  });

  form.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || e.isComposing || e.keyCode === 229) return;
    const k = (Object.keys(stops) as CardStop[]).find((key) => stops[key] === e.target);
    if (!k) return; // 탭 · 닫기 · 처리방침 · 보내기 단추의 Enter는 그것을 누른다
    e.preventDefault();
    const to = c.enterTarget(k);
    if (to === 'submit') {
      if (typeof form.requestSubmit === 'function') form.requestSubmit();
      else void send();
    } else if (to === 'check') c.setAge(true);
    else if (to) stops[to].focus();
  });

  const send = async (): Promise<void> => {
    const outcome = await c.submit();
    // 보내기 단추에서 보냈는데 단추가 꺼졌으면(비밀번호를 비움 · 잠금 · 닉네임 거절) 초점이 꺼진 단추에 남지 않게 고칠 칸으로
    if (outcome === 'failed' && dialog.open && submit.disabled && doc.activeElement === submit) stops[c.firstField()].focus();
  };
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    void send();
  });

  return { open };
}
