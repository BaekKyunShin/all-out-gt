import './accountCard.css';
import { h, svg } from '../kit/dom';
import { button, focusable, segmented, type PickHandle } from '../kit/parts';
import {
  ACCOUNT_TEXT,
  SUBMIT_LABEL,
  canSubmit,
  confirmHint,
  nickHint,
  passwordHint,
  type CardMode,
  type ConfirmStyle,
  type Hint,
  type NickCheck,
} from './accountModel';

/**
 * 계정 카드(설계 2-1 · 2-4): 작은 카드 하나 — 위에 두 칸 세그먼트 「새로 만들기 | 로그인」, 아래에 칸들과 버튼 하나.
 * 계정 지우기도 같은 카드(세그먼트 대신 제목 + 무엇이 지워지는지 한 문장 + 비밀번호).
 *
 * - 칸은 이름표(왼쪽) │ 입력(오른쪽) + 아래 한 줄. 아래 한 줄은 늘 자리를 잡아 두어(규칙 안내 → 맞음/고칠 것) 카드가 출렁이지 않는다.
 * - 입력칸도 포커스 판의 대상(.k-f)이다: 지금 칸은 흰 판 위의 검은 글자 — 메뉴 전체의 「흰 판 = 지금 여기」 규칙 그대로.
 * - 닉네임 칸 안 오른쪽: 확인하는 동안 작은 점 셋(설계 2-0 — 멈춘 뒤 400ms, 순수 규칙은 accountModel). 결과는 아래 한 줄이 말한다.
 * - 보내기 단추는 하나(주 행동 — 왼쪽 빨간 띠). 보낼 수 없으면 흐리게, 보내는 동안은 단추 바닥에 진행 막대.
 * - 서버가 거절하면(틀림·횟수 제한·서버 오류) 단추 바로 위에 한 줄(주의 색).
 * 화면(메뉴의 `account`, 5.4)이 상태를 들고 set()으로 넘긴다. 입력칸은 한 번만 만들고 값·표시만 바꾼다(포커스·커서가 그대로).
 */

export interface AccountCardView {
  mode: CardMode;
  /** 새로 만들기의 비밀번호 확인 방식(확인 칸 · 보기 단추). */
  confirm: ConfirmStyle;
  nick: string;
  nickCheck: NickCheck;
  password: string;
  /** 비밀번호 칸을 한 번 떠났다(짧으면 그때 알린다). */
  passwordLeft?: boolean;
  /** 「보기」로 비밀번호를 글자로 보이는 중. */
  shown?: boolean;
  again: string;
  againLeft?: boolean;
  busy?: boolean;
  /** 보낸 뒤 실패 한 줄(failureText). */
  error?: string;
  /** 계정 지우기: 지울 계정의 닉네임. */
  nickname?: string;
}

export interface AccountCardHandlers {
  onMode(mode: 'signup' | 'login'): void;
  onInput(field: 'nick' | 'password' | 'again', value: string): void;
  onLeave(field: 'nick' | 'password' | 'again'): void;
  onReveal(): void;
  onSubmit(): void;
}

interface Field {
  row: HTMLElement;
  label: HTMLLabelElement;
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
  readonly fields: Readonly<Record<'nick' | 'password' | 'again', HTMLInputElement>>;
  readonly reveal: HTMLButtonElement;
  readonly submit: HTMLButtonElement;
  private readonly f: Record<'nick' | 'password' | 'again', Field>;
  private readonly status: HTMLElement;
  private readonly title: HTMLElement;
  private readonly lead: HTMLElement;
  private readonly leadName: HTMLElement;
  private readonly note: HTMLElement;
  private readonly error: HTMLElement;
  private readonly submitLabel: HTMLElement;

  constructor(parent: Element, on: AccountCardHandlers) {
    this.el = h('div', 'ol-card', parent);
    this.el.dataset.plateHost = '';
    this.el.setAttribute('role', 'group');

    const top = h('div', 'ol-card__top', this.el);
    this.seg = segmented(top, {
      label: '계정',
      choices: [
        { value: 'signup', label: '새로 만들기' },
        { value: 'login', label: '로그인' },
      ],
      value: 'signup',
      onChange: (m) => on.onMode(m),
      cls: 'ol-card__seg',
    });
    this.title = h('h2', 'ol-card__title', top, '계정 지우기');
    this.lead = h('p', 'ol-card__lead', top);
    this.leadName = h('strong', 'ol-card__leadname', this.lead);
    h('span', '', this.lead, ` 계정을 지웁니다. ${ACCOUNT_TEXT.deleteWarn}`);

    const form = h('div', 'ol-card__fields', this.el);
    const field = (key: 'nick' | 'password' | 'again', label: string): Field => {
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
      input.addEventListener('input', () => on.onInput(key, input.value));
      input.addEventListener('blur', () => on.onLeave(key));
      const hint = h('span', 'ol-hint', row);
      hint.id = `${id}-hint`;
      input.setAttribute('aria-describedby', hint.id);
      return { row, label: lab, input, hint };
    };
    const nick = field('nick', '닉네임');
    nick.input.maxLength = 12;
    this.status = h('span', 'ol-field__status', nick.input.parentElement!);
    this.status.setAttribute('aria-hidden', 'true');
    for (let i = 0; i < 3; i++) h('span', 'ol-dot', this.status);
    const password = field('password', '비밀번호');
    password.input.type = 'password';
    this.reveal = focusable(password.row, 'k-btn ol-reveal', '보기', () => on.onReveal());
    // 「보기」는 입력칸 오른쪽 옆(같은 줄): 이름표 · 칸 · 단추 세 칸, 아래 한 줄은 그 밑.
    password.row.insertBefore(this.reveal, password.hint);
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

  set(v: AccountCardView): void {
    const signup = v.mode === 'signup';
    this.el.dataset.mode = v.mode;
    this.el.dataset.confirm = v.confirm;
    this.el.setAttribute('aria-label', v.mode === 'delete' ? '계정 지우기' : signup ? '새 계정 만들기' : '로그인');
    if (v.mode !== 'delete') this.seg.set(v.mode);
    this.seg.el.hidden = v.mode === 'delete';
    this.title.hidden = v.mode !== 'delete';
    this.lead.hidden = v.mode !== 'delete';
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
    const toggle = signup && v.confirm === 'toggle';
    this.reveal.hidden = !toggle;
    password.row.classList.toggle('has-reveal', toggle);
    password.input.type = toggle && v.shown ? 'text' : 'password';
    this.reveal.textContent = v.shown ? '숨기기' : '보기';
    this.reveal.setAttribute('aria-pressed', String(!!v.shown));
    again.row.hidden = !(signup && v.confirm === 'field');

    // 칸 아래 한 줄: 새로 만들기만 규칙·확인을 말한다(로그인·지우기는 비워 둔다 — 서버 답만 아래 한 줄로).
    const paint = (fld: Field, hint: Hint | undefined): void => {
      fld.hint.replaceChildren();
      fld.hint.dataset.tone = hint?.tone ?? 'none';
      fld.row.classList.toggle('is-bad', hint?.tone === 'bad');
      fld.input.setAttribute('aria-invalid', String(hint?.tone === 'bad'));
      if (!hint) return;
      if (hint.tone === 'ok') checkIcon(fld.hint);
      h('span', '', fld.hint, hint.text);
    };
    paint(nick, signup ? nickHint(v.nickCheck) : undefined);
    paint(password, signup ? passwordHint(v.password, !!v.passwordLeft) : undefined);
    paint(again, signup && v.confirm === 'field' ? confirmHint(v.password, v.again, !!v.againLeft) : undefined);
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
    const ready = canSubmit({ mode: v.mode, confirm: v.confirm, nick: v.nickCheck, nickValue: v.nick, password: v.password, again: v.again });
    // 보내는 동안은 단추에 포커스(흰 판)를 둔 채 진행 막대만 — disabled로 바꾸면 판이 떨어진다.
    this.submit.disabled = !ready && !busy;
  }
}
