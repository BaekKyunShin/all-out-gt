import './accountRow.css';
import { h } from '../kit/dom';
import { focusable } from '../kit/parts';
import { accountDetail, type AccountRowView } from './accountModel';

/**
 * 설정 화면의 「계정」 줄(설계 2-4): 다른 설정 줄과 같은 짜임(이름 │ 조작부) — 헤어라인 하나로 위 세 줄(그래픽·보조·소리)과 나눈다.
 * - 로그인 전: 「로그인」 단추 하나 → 계정 카드(새로 만들기·로그인).
 * - 로그인: 닉네임 · 「로그아웃」 · 「계정 지우기」. 로그아웃은 한 번 누르면 확인 상태(armed — 일시정지 화면의 두 번 누르기와 같은 규칙,
 *   다시 로그인하려면 비밀번호가 필요해서), 보내는 동안은 단추 바닥에 진행 막대 + 설명 칸 「로그아웃하는 중입니다.」(busy — 계정 카드의
 *   보내기 단추와 같다), 실패하면 설명 칸의 문장이 그 한 줄로(주의 색). 계정 지우기는 계정 카드의 지우기 모양(비밀번호 한 번 더).
 * 포커스하면 아래 설명 칸에 이 줄의 설명이 뜬다(detail — 설정 화면이 다른 줄과 같은 자리에 넣는다, src/ui/menu/screens/settings.ts).
 * 밖(위 줄)에서 들어오는 포커스는 보이는 첫 단추(로그인 · 로그아웃 — data-nav-entry, 숨은 쪽은 받지 않는다)가 받는다.
 * 닉네임은 글자(textContent)로만 넣는다.
 */
export interface AccountRowHandlers {
  onLogin(): void;
  onLogout(): void;
  onDelete(): void;
}

export class AccountRow {
  readonly el: HTMLDivElement;
  /** 설명 칸에 넣는 이 줄의 설명(문장 한 단락). */
  readonly detail: HTMLParagraphElement;
  /** 지금 상태의 포커스 대상(로그인 · 로그아웃 · 계정 지우기). */
  readonly buttons: { login: HTMLButtonElement; logout: HTMLButtonElement; remove: HTMLButtonElement };
  private readonly nick: HTMLElement;
  private view: AccountRowView = { kind: 'guest' };

  constructor(parent: Element, on: AccountRowHandlers) {
    this.el = h('div', 'mn-set__row ol-acrow', parent);
    h('span', 'mn-set__name', this.el, '계정').setAttribute('aria-hidden', 'true');
    const ctl = h('div', 'ol-acrow__ctl', this.el);
    ctl.setAttribute('role', 'group');
    ctl.setAttribute('aria-label', '계정');
    ctl.dataset.navGroup = '';
    this.nick = h('span', 'ol-acrow__nick', ctl);
    // 단추들은 한 덩어리: 줄이 좁으면(긴 닉네임 · 1024 창) 함께 다음 줄로 내려간다.
    const btns = h('span', 'ol-acrow__btns', ctl);
    const login = focusable(btns, 'k-btn ol-acrow__btn', '로그인', () => on.onLogin());
    const logout = focusable(btns, 'k-btn ol-acrow__btn', '로그아웃', () => on.onLogout());
    const remove = focusable(btns, 'k-btn ol-acrow__btn ol-acrow__remove', '계정 지우기', () => on.onDelete());
    // 들어오는 포커스는 로그아웃 쪽으로(어느 값 칸에서 내려와도 같은 자리 — 계정 지우기에 먼저 닿지 않게)
    login.dataset.navEntry = '';
    logout.dataset.navEntry = '';
    this.buttons = { login, logout, remove };
    this.detail = h('p', 'mn-set__summary ol-acrow__detail');
  }

  /** 지금 줄 상태(마지막 set) — 쓰는 쪽(설정 화면)은 상태를 따로 들지 않고 이것을 읽는다. */
  get state(): AccountRowView {
    return this.view;
  }

  set(v: AccountRowView): void {
    this.view = v;
    const member = v.kind === 'member';
    this.el.dataset.state = member ? (v.armed ? 'armed' : 'member') : 'guest';
    this.nick.hidden = !member;
    this.nick.textContent = member ? v.nickname : '';
    this.buttons.login.hidden = member;
    this.buttons.logout.hidden = !member;
    this.buttons.remove.hidden = !member;
    // 확인 상태: 일시정지 화면처럼 단추 왼쪽에 빨간 띠 + 설명 칸 문장이 「한 번 더 누르면 …」으로 바뀐다(단추 글자는 그대로).
    this.buttons.logout.classList.toggle('is-armed', member && !!v.armed);
    const busy = member && !!v.busy;
    this.buttons.logout.classList.toggle('is-busy', busy);
    this.buttons.logout.setAttribute('aria-busy', String(busy));
    this.detail.classList.toggle('is-bad', member && !!v.error);
    this.detail.textContent = accountDetail(v).summary;
  }

  /** 설명 칸 머리에 쓸 값(「로그인 전」 또는 닉네임). */
  headValue(): string {
    return accountDetail(this.view).value;
  }
}
