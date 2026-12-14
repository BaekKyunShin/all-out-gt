import './accountCard.css';
import { h, svg } from '../kit/dom';
import { button, segmented, type PickHandle } from '../kit/parts';
import { ACCOUNT_TEXT, SUBMIT_LABEL, canSubmit, confirmHint, nickHint, passwordHint, type CardField, type CardMode, type Hint, type NickCheck } from './accountModel';

/**
 * 계정 카드(설계 2-1 · 2-4): 작은 카드 하나 — 위에 두 칸 세그먼트 「계정 만들기 | 로그인」, 아래에 칸들과 버튼 하나.
 * 계정 지우기도 같은 카드(세그먼트 대신 제목 + 무엇이 지워지는지 + 비밀번호).
 * 로그인 문(기록 도전 · 기록 · 랭킹을 손님이 고름)으로 열면 세그먼트 위에 까닭 한 줄(reason — accountModel.LOGIN_REASON).
 *
 * - 칸은 이름표(왼쪽) │ 입력(오른쪽) + 아래 한 줄. 아래 한 줄은 늘 자리를 잡아 두어(규칙 안내 → 맞음/고칠 것) 카드가 출렁이지 않는다.
 * - 입력칸도 포커스 판의 대상(.k-f)이다: 지금 칸은 흰 판 위의 검은 글자 — 메뉴 전체의 「흰 판 = 지금 여기」 규칙 그대로.
 * - 닉네임 칸 안 오른쪽: 확인하는 동안 작은 점 셋(설계 2-0 — 멈춘 뒤 400ms, 한글 조합이 끝난 뒤. 순수 규칙은 accountModel).
 *   결과는 아래 한 줄이 말한다. 조합 중인지는 onInput의 composing으로 넘긴다(조합이 끝나면 한 번 더 composing=false로 부른다).
 * - 비밀번호는 확인 칸으로 두 번 받는다(되찾을 수 없다). 확인 칸 아래 줄은 다를 때만 — 같으면 보내기 단추가 켜진다.
 * - 보내기 단추는 하나(주 행동 — 왼쪽 빨간 띠). 보낼 수 없으면 흐리게, 보내는 동안은 단추 바닥에 진행 막대.
 * - 서버가 거절하면(틀림·횟수 제한·서버 오류) 단추 바로 위에 한 줄(주의 색). 카드는 위쪽이 고정이라 이 줄이 생겨도 위로 튀지 않는다.
 * 화면(메뉴의 `account`, 5.4)이 상태를 들고 set()으로 넘긴다. 입력칸은 한 번만 만들고 값·표시만 바꾼다(포커스·커서가 그대로).
 */

export interface AccountCardView {
  mode: CardMode;
  nick: string;
  nickCheck: NickCheck;
  password: string;
  /** 비밀번호 칸을 한 번 떠났다(짧으면 그때 알린다). */
  passwordLeft?: boolean;
  again: string;
  againLeft?: boolean;
  busy?: boolean;
  /** 횟수 제한으로 기다리는 중(단추를 끈다). */
  locked?: boolean;
  /** 보낸 뒤 실패 한 줄(failureText). */
  error?: string;
  /** 계정 지우기: 지울 계정의 닉네임. */
  nickname?: string;
  /** 로그인 문으로 열었을 때 카드 맨 위의 까닭 한 줄(LOGIN_REASON). 계정 지우기에는 없다. */
  reason?: string;
}

export interface AccountCardHandlers {
  onMode(mode: 'signup' | 'login'): void;
  /** 칸의 글자가 바뀜. composing = 한글 조합 중(이때는 닉네임을 묻지 않는다). */
  onInput(field: CardField, value: string, composing: boolean): void;
  onLeave(field: CardField): void;
  onSubmit(): void;
}

interface Field {
  row: HTMLElement;
  input: HTMLInputElement;
  hint: HTMLElement;
}

let seq = 0;

function checkIcon(parent: Element): void {
  const s = svg('svg', { class: 'ol-check', viewBox: '0 0 12 12', 'aria-hidden': 'true' }, parent);
  svg('path', { d: 'M2.4 6.3 5 8.8 9.7 3.4' }, s);
}

export class AccountCard {
  readonly el: HTMLDivElement;
  readonly seg: PickHandle<'signup' | 'login'>;
  readonly fields: Readonly<Record<CardField, HTMLInputElement>>;
  readonly submit: HTMLButtonElement;
  private readonly f: Record<CardField, Field>;
  private readonly status: HTMLElement;
  private readonly reason: HTMLElement;
  private readonly title: HTMLElement;
  private readonly lead: HTMLElement;
  private readonly leadName: HTMLElement;
  private readonly keep: HTMLElement;
  private readonly note: HTMLElement;
  private readonly error: HTMLElement;
  private readonly submitLabel: HTMLElement;

  constructor(parent: Element, on: AccountCardHandlers) {
    this.el = h('div', 'ol-card', parent);
    this.el.dataset.plateHost = '';
    this.el.setAttribute('role', 'group');

    const top = h('div', 'ol-card__top', this.el);
    this.reason = h('p', 'ol-card__reason', top);
    this.seg = segmented(top, {
      label: '계정',
      choices: [
        { value: 'signup', label: ACCOUNT_TEXT.signupTab },
        { value: 'login', label: '로그인' },
      ],
      value: 'signup',
      onChange: (m) => on.onMode(m),
      cls: 'ol-card__seg',
    });
    this.title = h('h2', 'ol-card__title', top, '계정 지우기');
    // 첫 문장(닉네임 + 무엇을 지우는지) · 다음 줄 「되돌릴 수 없습니다.」 — 사이 띄어쓰기는 읽어 주는 글을 위해(화면에는 줄바꿈).
    this.lead = h('p', 'ol-card__lead', top);
    const first = h('span', 'ol-card__leadfirst', this.lead);
    this.leadName = h('strong', 'ol-card__leadname', first);
    first.append(ACCOUNT_TEXT.deleteRest);
    this.lead.append(' ');
    h('span', 'ol-card__undo', this.lead, ACCOUNT_TEXT.deleteUndo);
    this.keep = h('p', 'ol-card__keep', top, ACCOUNT_TEXT.deleteKeep);

    const form = h('div', 'ol-card__fields', this.el);
    const field = (key: CardField, label: string): Field => {
      const row = h('div', `ol-field ol-field--${key}`, form);
      const id = `ol-${key}-${++seq}`;
      const lab = h('label', 'ol-field__k', row, label);
      lab.htmlFor = id;
      const box = h('div', 'ol-field__box', row);
      const input = h('input', 'k-f ol-input', box);
      input.id = id;
      input.spellcheck = false;
      input.autocapitalize = 'off';
      input.setAttribute('autocorrect', 'off');
      // 한글 조합: 조합 중의 글자(「ㄷ」)는 낱자라 규칙에 걸린다 — 조합 중이라고 알리고, 끝나면 완성된 글자로 한 번 더 알린다.
      let composing = false;
      input.addEventListener('compositionstart', () => (composing = true));
      input.addEventListener('compositionend', () => {
        composing = false;
        on.onInput(key, input.value, false);
      });
      input.addEventListener('input', (e) => on.onInput(key, input.value, composing || (e as InputEvent).isComposing === true));
      input.addEventListener('blur', () => on.onLeave(key));
      const hint = h('span', 'ol-hint', row);
      hint.id = `${id}-hint`;
      input.setAttribute('aria-describedby', hint.id);
      return { row, input, hint };
    };
    const nick = field('nick', '닉네임');
    nick.input.maxLength = 12;
    this.status = h('span', 'ol-field__status', nick.input.parentElement!);
    this.status.setAttribute('aria-hidden', 'true');
    for (let i = 0; i < 3; i++) h('span', 'ol-dot', this.status);
    const password = field('password', '비밀번호');
    password.input.type = 'password';
    const again = field('again', '비밀번호 확인');
    again.input.type = 'password';
    again.input.autocomplete = 'new-password';
    this.f = { nick, password, again };
    this.fields = { nick: nick.input, password: password.input, again: again.input };

    this.note = h('p', 'ol-card__note', this.el, ACCOUNT_TEXT.forget);
    this.error = h('p', 'ol-card__error', this.el);
    this.error.setAttribute('role', 'alert');
    this.submit = button(this.el, '', () => on.onSubmit(), 'go');
    this.submit.classList.add('ol-card__submit');
    this.submitLabel = h('span', 'ol-card__submitlabel', this.submit);
  }

  /** 포커스된 칸(조작 안내 줄의 Enter 이름·Enter가 갈 곳을 정할 때). */
  fieldOf(el: Element | null): CardField | 'seg' | 'submit' | undefined {
    if (!el) return undefined;
    if (el === this.submit) return 'submit';
    if (this.seg.el.contains(el)) return 'seg';
    return (Object.keys(this.fields) as CardField[]).find((k) => this.fields[k] === el);
  }

  set(v: AccountCardView): void {
    const signup = v.mode === 'signup';
    this.el.dataset.mode = v.mode;
    this.el.setAttribute('aria-label', v.mode === 'delete' ? '계정 지우기' : signup ? '계정 만들기' : '로그인');
    if (v.mode !== 'delete') this.seg.set(v.mode);
    this.seg.el.hidden = v.mode === 'delete';
    this.reason.textContent = v.mode === 'delete' ? '' : (v.reason ?? '');
    this.reason.hidden = this.reason.textContent === '';
    for (const el of [this.title, this.lead, this.keep]) el.hidden = v.mode !== 'delete';
    this.leadName.textContent = v.nickname ?? '';

    const { nick, password, again } = this.f;
    const put = (input: HTMLInputElement, value: string): void => {
      if (input.value !== value) input.value = value;
    };
    put(nick.input, v.nick);
    put(password.input, v.password);
    put(again.input, v.again);
    nick.row.hidden = v.mode === 'delete';
    nick.input.autocomplete = signup ? 'off' : 'username';
    password.input.autocomplete = signup ? 'new-password' : 'current-password';
    again.row.hidden = !signup;

    // 칸 아래 한 줄: 계정 만들기만 규칙·확인을 말한다(로그인·지우기는 비워 둔다 — 서버 답만 단추 위 한 줄로).
    const paint = (fld: Field, hint: Hint | undefined): void => {
      fld.hint.replaceChildren();
      fld.hint.dataset.tone = hint?.tone ?? 'none';
      fld.row.classList.toggle('is-bad', hint?.tone === 'bad');
      fld.input.setAttribute('aria-invalid', String(hint?.tone === 'bad'));
      if (!hint) return;
      if (hint.tone === 'ok') checkIcon(fld.hint);
      h('span', '', fld.hint, hint.text);
    };
    paint(nick, signup ? nickHint(v.nickCheck, v.nick) : undefined);
    paint(password, signup ? passwordHint(v.password, !!v.passwordLeft) : undefined);
    paint(again, signup ? confirmHint(v.password, v.again, !!v.againLeft) : undefined);
    this.status.dataset.s = signup ? v.nickCheck.kind : 'idle';
    for (const r of [nick, password, again]) r.row.classList.toggle('is-quiet', !signup);

    this.note.hidden = !signup;
    this.error.textContent = v.error ?? '';
    this.error.hidden = !v.error;

    const busy = !!v.busy;
    this.el.classList.toggle('is-busy', busy);
    for (const input of [nick.input, password.input, again.input]) input.readOnly = busy;
    const label = SUBMIT_LABEL[v.mode];
    this.submitLabel.textContent = busy ? label.busy : label.idle;
    this.submit.classList.toggle('is-busy', busy);
    this.submit.setAttribute('aria-busy', String(busy));
    const ready = canSubmit({ mode: v.mode, nick: v.nickCheck, nickValue: v.nick, password: v.password, again: v.again, locked: v.locked });
    // 보내는 동안은 단추에 포커스(흰 판)를 둔 채 진행 막대만 — disabled로 바꾸면 판이 떨어진다.
    this.submit.disabled = !ready && !busy;
  }
}
