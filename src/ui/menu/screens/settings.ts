import './settings.css';
import { h } from '../../kit/dom';
import { segmented, type Choice } from '../../kit/parts';
import { promptsKey, type Prompt } from '../../kit/promptBar';
import { leaveLogout, logoutOutcome, pressLogout, type AccountRowView } from '../../online/accountModel';
import { AccountRow } from '../../online/accountRow';
import { ASSIST_CHOICES, QUALITY_CHOICES, VOLUME_CHOICES } from '../model';
import type { MenuContext, MenuOnline, ScreenRender } from '../types';
import { MOVE_V, backPrompt, frame } from './common';
import { QUALITY_NOTE, accountPrompts, assistDetail, qualityDetail, volumeDetail, type AccountButton } from './settingsModel';

interface Def<T> {
  key: string;
  /** 항목 이름(줄의 이름표·설명 머리·접근성 이름이 모두 이 낱말이다). */
  label: string;
  choices: readonly Choice<T>[];
  value: T;
  store(value: T): void;
  /** 설명 칸을 만들고, 값이 바뀔 때마다 부를 함수를 돌려준다. */
  view(parent: HTMLElement): (value: T) => void;
}

/** 문장 안에서 떨어지면 어색한 낱말 묶음: 그 사이에서 줄이 바뀌지 않게 붙여 둔다. */
const TERMS: readonly string[] = ['계단 제거', '구동력 제어', '자세 제어', '누르는 동안', '드리프트를 이어', '이어 주고', '잠기지 않아', '출력을 줄이고'];
const bind = (text: string): string => TERMS.reduce((t, term) => t.replaceAll(term, term.replace(' ', '\u00A0')), text);

interface Line {
  /** 줄을 켜진(밝은)·꺼진(흐린) 모양으로 바꾸고 값 글자를 넣는다. */
  set(value: string, on: boolean): void;
  /** 가운데 칸(설명 글자 또는 막대). */
  mid: HTMLElement;
}

/**
 * 설명 칸의 표: 줄마다 (켜짐 표시) · 이름 · 가운데 칸 · 값. 세 항목이 같은 틀을 써서 높이와 자리가 같다.
 * mark = 줄 앞에 켜짐 표시(찬 점·빈 고리)를 둔다, value = 값을 글자 · 숫자 글꼴로 찍거나 두지 않는다(그때 가운데 칸이 끝까지 간다).
 */
function detailTable(parent: Element, names: readonly string[], opts: { mark: boolean; value: 'text' | 'number' | 'none' }): Line[] {
  const table = h('ul', `mn-set__table${opts.mark ? '' : ' is-plain'}${opts.value === 'none' ? ' is-bare' : ''}`, parent);
  // 값이 없으면 이름만 남는데, 이름은 위의 단추가 이미 읽어 준다.
  if (opts.value === 'none') table.setAttribute('aria-hidden', 'true');
  return names.map((name) => {
    const li = h('li', 'mn-set__line', table);
    if (opts.mark) h('span', 'mn-set__mark', li).setAttribute('aria-hidden', 'true');
    h('span', 'mn-set__lname', li, name);
    const mid = h('span', 'mn-set__lmid', li);
    const value = opts.value === 'none' ? undefined : h('span', `mn-set__lvalue${opts.value === 'number' ? ' k-num' : ''}`, li);
    return {
      mid,
      set(text, on) {
        li.classList.toggle('is-on', on);
        if (value) value.textContent = text;
      },
    };
  });
}

interface Row {
  el: HTMLElement;
  view: HTMLElement;
  label: string;
  /**
   * 포커스한 칸(이 줄 안의 `.k-f` — 없으면 지금 값)을 설명 칸에 풀어 쓴다. 돌려주는 값은 설명 칸 머리에 쓸 값
   * (세그먼트 줄 = 그 선택지의 이름, 「계정」 줄 = 닉네임 또는 「로그인 전」).
   */
  describe(focused: HTMLElement | null): string;
}

/** 줄을 떠날 때·화면을 치울 때 할 일이 있는 줄(「계정」 줄). */
interface AccountLine {
  row: Row;
  /** 포커스가 옮겨 간 뒤(이 줄 밖이면 null): 로그아웃 단추를 떠났으면 확인 상태를 푼다. 이 줄에 있으면 조작 안내 줄(Esc 뒤로 앞까지). */
  follow(focused: HTMLElement | null): Prompt[] | null;
  dispose(): void;
}

/**
 * 설정: 왼쪽 단 — 가림막 위 맨 글자 + 헤어라인(차고·레이스 설정과 같은 그릇). 위는 항목 줄(이름 · 값), 아래는 포커스한 값의
 * 설명이 늘 같은 자리에 나온다(이름표 한 줄 → 설명 문장 → 표). 덩어리는 조작 안내 줄 바로 위에 붙는다.
 * 값은 ←→로 바로 바뀌고 저장된다. 화면을 다시 그리지 않고 설명 칸의 글자만 바꾼다.
 */
export const settings: ScreenRender = (ctx, root) => {
  const save = ctx.save;
  const s = save.data.settings;
  const body = frame(root, '설정');
  body.classList.add('mn-settings');

  const sheet = h('div', 'mn-set__sheet k-enter', body);
  sheet.dataset.plateHost = '';
  const list = h('div', 'mn-set__list', sheet);
  const detail = h('div', 'mn-set__detail k-enter', sheet);
  // 머리는 이름표 한 줄("그래픽 품질 · 높음"): 포커스한 값은 바로 위 흰 판에 이미 크게 있으므로 되풀이하지 않고, 설명 문장부터 읽힌다.
  const head = h('div', 'mn-set__dhead', detail);
  const headLabel = h('span', 'k-label', head);
  h('span', 'mn-set__dsep', head, ' · ').setAttribute('aria-hidden', 'true');
  const headValue = h('strong', 'mn-set__dvalue', head);
  const views = h('div', 'mn-set__views', detail);

  const rows: Row[] = [];
  const add = <T>(def: Def<T>): void => {
    const el = h('div', 'mn-set__row k-enter', list);
    // 이름은 조작부(radiogroup)의 aria-label이 준다. 보이는 이름표는 읽어 주지 않는다.
    h('span', 'mn-set__name', el, def.label).setAttribute('aria-hidden', 'true');
    const view = h('div', 'mn-set__view', views);
    view.id = `mn-set-${def.key}`;
    const update = def.view(view);
    // 보이지 않는 칸도 지금 값으로 채워 둔다: 설명 칸 높이가 처음부터 가장 긴 설명에 맞는다.
    update(def.value);
    const pick = segmented(el, { label: def.label, choices: def.choices, value: def.value, onChange: def.store });
    pick.el.setAttribute('aria-describedby', view.id);
    rows.push({
      el,
      view,
      label: def.label,
      describe(focused) {
        const at = focused ? pick.options.indexOf(focused as HTMLButtonElement) : -1;
        const index = at >= 0 ? at : Math.max(0, pick.options.findIndex((o) => o.classList.contains('is-selected')));
        const choice = def.choices[index] ?? def.choices[0]!;
        update(choice.value);
        return choice.label;
      },
    });
  };

  add({
    key: 'quality',
    label: '그래픽 품질',
    choices: QUALITY_CHOICES,
    value: s.quality,
    // 직접 고른 품질이 곧 답이다: 출발 전 저사양 품질 안내는 다시 묻지 않는다.
    store: (v) =>
      save.update((d) => {
        d.settings.quality = v;
        d.settings.qualityCheck = 'answered';
      }),
    view(parent) {
      const summary = h('p', 'mn-set__summary', parent);
      // 언제 적용되는지는 설명 문장 바로 아래 줄에 둔다(값 이름 옆에 띄우지 않는다).
      h('p', 'mn-set__dnote', parent, QUALITY_NOTE);
      // 그 단계의 실제 수치 네 줄.
      const first = qualityDetail(s.quality, window.devicePixelRatio).lines;
      const lines = detailTable(parent, first.map((l) => l.name), { mark: false, value: 'number' });
      first.forEach((l, i) => (lines[i]!.mid.textContent = bind(l.what)));
      return (v) => {
        const d = qualityDetail(v, window.devicePixelRatio);
        summary.textContent = bind(d.summary);
        d.lines.forEach((l, i) => lines[i]!.set(l.value, true));
      };
    },
  });

  add({
    key: 'assists',
    label: '주행 보조',
    choices: ASSIST_CHOICES,
    value: s.assists,
    store: (v) => save.update((d) => (d.settings.assists = v)),
    view(parent) {
      const summary = h('p', 'mn-set__summary', parent);
      // 네 장치와 이 단계에서 켜지는지.
      const systems = assistDetail(s.assists).systems;
      const lines = detailTable(parent, systems.map((sys) => sys.name), { mark: true, value: 'text' });
      systems.forEach((sys, i) => (lines[i]!.mid.textContent = bind(sys.what)));
      return (v) => {
        const d = assistDetail(v);
        summary.textContent = bind(d.summary);
        d.systems.forEach((sys, i) => lines[i]!.set(sys.on ? '켬' : '끔', sys.on));
      };
    },
  });

  add({
    key: 'volume',
    label: '소리 크기',
    choices: VOLUME_CHOICES,
    value: s.volume,
    store: (v) => save.update((d) => (d.settings.volume = v)),
    view(parent) {
      const summary = h('p', 'mn-set__summary', parent);
      // 단계마다 한 줄: 얼마나 큰지 막대로만 놓고(숫자는 뜻이 없다 — 사용자 결정 2026-12-28), 지금 단계만 밝힌다.
      const steps = volumeDetail(s.volume).steps;
      const lines = detailTable(parent, steps.map((step) => step.name), { mark: true, value: 'none' });
      steps.forEach((step, i) => {
        const bar = h('span', 'mn-set__bar', lines[i]!.mid);
        bar.style.setProperty('--v', String(step.level));
      });
      return (v) => {
        const d = volumeDetail(v);
        summary.textContent = d.summary;
        d.steps.forEach((step, i) => lines[i]!.set('', step.on));
      };
    },
  });

  /** 설명 칸을 row의 포커스한 칸(없으면 지금 값)으로 바꾼다. */
  const show = (row: Row, focused: HTMLElement | null): void => {
    headLabel.textContent = row.label;
    headValue.textContent = row.describe(focused);
    for (const r of rows) {
      r.el.classList.toggle('is-active', r === row);
      r.view.classList.toggle('is-on', r === row);
    }
  };

  const basePrompts: readonly Prompt[] = [MOVE_V, { keys: ['←', '→'], label: '값 바꾸기' }, backPrompt(ctx)];
  let shownPrompts = promptsKey(basePrompts);
  let alive = true;
  let account: AccountLine | null = null;

  // 포커스가 옮겨 가면(방향키·마우스 올림) 그 칸의 설명으로 바꾸고, 조작 안내 줄을 그 줄에 맞춘다(바뀔 때만).
  // 포커스 범위가 붙이는 `.is-focus`를 지켜본다(「계정」 줄은 상태가 바뀔 때도 부른다).
  const follow = (): void => {
    if (!alive) return;
    const focused = list.querySelector<HTMLElement>('.k-f.is-focus');
    const own = account?.follow(focused) ?? null;
    const row = focused && rows.find((r) => r.el.contains(focused));
    if (focused && row) show(row, focused);
    const next = own ? [...own, backPrompt(ctx)] : basePrompts;
    const key = promptsKey(next);
    if (key === shownPrompts) return;
    shownPrompts = key;
    ctx.setPrompts(next);
  };

  // 「계정」 줄(온라인 기록판이 있을 때만): 줄 목록 맨 아래, 설명은 같은 설명 칸에 겹친다.
  const online = ctx.on.online;
  if (online) {
    account = accountLine(ctx, online, list, views, follow);
    rows.push(account.row);
  }

  // 처음: 첫 줄의 지금 값(포커스가 놓일 자리).
  show(rows[0]!, null);

  const watch = typeof MutationObserver === 'undefined' ? null : new MutationObserver(follow);
  watch?.observe(list, { subtree: true, attributes: true, attributeFilter: ['class'] });

  return {
    prompts: basePrompts,
    dispose() {
      alive = false;
      watch?.disconnect();
      account?.dispose();
    },
  };
};

/**
 * 「계정」 줄(설계 2-4, 확정 시안 `lab/leaderboard.html`의 settings-*): 로그인 전 「로그인」 → 계정 화면, 로그인하면 닉네임 · 로그아웃 · 계정 지우기
 * (→ 계정 화면의 지우기). 모습은 src/ui/online/accountRow, 규칙은 accountModel(pressLogout · leaveLogout · logoutOutcome).
 *
 * - 로그아웃은 두 번 누르기(일시정지 화면과 같은 규칙 — 다시 로그인하려면 비밀번호가 필요하다): 한 번 누르면 확인 상태, 한 번 더 누르면 보낸다.
 *   로그아웃 단추를 떠나면(↑↓ · ←→ · 마우스) 취소. 보내는 동안은 「로그아웃하는 중」 — 다시 눌러도·계정 지우기를 눌러도 아무 일도 없다.
 * - 답: 성공·auth면 로그인 상태를 지운다(마지막 닉네임은 남는다 — 다음 로그인 미리 채우기). 인터넷·서버·횟수 제한이면 로그인 그대로 두고
 *   설명 칸에 한 줄(로그인 열쇠가 살아 있을 수 있다 — logoutOutcome), 단추에 그대로 있으면 확인 상태라 Enter 한 번에 다시 보낸다.
 *   화면이 치워진 뒤 온 답은 계정 상태에만(성공이면 지우기, 실패는 버린다).
 * - 로그인 상태가 바뀌면(이 탭의 로그아웃 · 다른 탭의 로그인·로그아웃) 줄이 따라 바뀌고, 포커스한 단추가 숨으면 같은 줄의 보이는 단추로 옮긴다.
 *   계정 화면에서 돌아올 때(로그인·지우기 성공)는 메뉴 이력의 포커스 자리가 숨은 단추를 가리켜 FocusScope가 같은 줄의 받는 칸으로 옮긴다.
 */
function accountLine(ctx: MenuContext, online: MenuOnline, list: HTMLElement, views: HTMLElement, changed: () => void): AccountLine {
  const { api, account } = online;
  const viewOf = (nickname: string | undefined): AccountRowView => (nickname === undefined ? { kind: 'guest' } : { kind: 'member', nickname });
  let alive = true;
  /** 마지막으로 본 포커스(로그아웃 단추를 떠났는지 알려고). */
  let last: HTMLElement | null = null;

  const row = new AccountRow(list, {
    onLogin: () => ctx.openAccount({ kind: 'login' }),
    onLogout: () => logout(),
    // 보내는 동안에는 열지 않는다(곧 로그아웃된다 — 열린 지우기 화면은 로그아웃 알림에 바로 닫힌다)
    onDelete: () => {
      const v = row.state;
      if (v.kind === 'member' && !v.busy) ctx.openAccount({ kind: 'delete' });
    },
  });
  row.el.classList.add('k-enter');
  // 줄 상태는 row.state 하나에 둔다(여기서 따로 들지 않는다)
  row.set(viewOf(account.nickname));
  const detailView = h('div', 'mn-set__view', views);
  detailView.id = 'mn-set-account';
  detailView.append(row.detail);
  row.el.querySelector('[role="group"]')?.setAttribute('aria-describedby', detailView.id);

  /** 줄 상태를 바꾼다: 포커스한 단추가 숨었으면 같은 줄의 보이는 단추로(로그인 ↔ 로그인 전), 배치가 바뀌었을 수 있으니 판도 다시 맞춘다. */
  const set = (next: AccountRowView): void => {
    row.set(next);
    const cur = ctx.focus.current;
    if (cur && row.el.contains(cur) && cur.hidden) ctx.focus.focus(next.kind === 'member' ? row.buttons.logout : row.buttons.login, { instant: true });
    else ctx.focus.refresh();
    changed();
  };

  function logout(): void {
    const pressed = pressLogout(row.state);
    set(pressed.view);
    if (!pressed.send || pressed.view.kind !== 'member') return;
    const sent = pressed.view.nickname;
    void api.logout().then((r) => {
      const out = logoutOutcome(r);
      // 서버에서는 이미 일어난 일: 화면을 치웠어도 지운다(줄은 계정 알림으로 따라 바뀐다).
      // 로그아웃 답은 같은 쿠키 저장소의 열쇠를 지운다 — 그사이 다른 탭이 받은 열쇠도. 그래서 성공이면 다른 탭 로그인이 끼어도 지운다.
      if (out.signOut) {
        account.clear();
        return;
      }
      // 실패: 그사이 화면을 치웠거나 로그인이 바뀌었으면(다른 탭) 버린다
      const now = row.state;
      if (!alive || account.nickname !== sent || now.kind !== 'member' || !now.busy) return;
      set({ kind: 'member', nickname: sent, armed: ctx.focus.current === row.buttons.logout, error: out.error });
    });
  }

  const unsubscribe = account.subscribe((now) => {
    if (alive) set(viewOf(now?.nickname));
  });

  const buttonOf = (el: HTMLElement): AccountButton => (el === row.buttons.login ? 'login' : el === row.buttons.remove ? 'remove' : 'logout');

  return {
    row: { el: row.el, view: detailView, label: '계정', describe: () => row.headValue() },
    follow(focused) {
      if (last === row.buttons.logout && focused !== last) row.set(leaveLogout(row.state));
      last = focused;
      return focused && row.el.contains(focused) ? accountPrompts(row.state, buttonOf(focused)) : null;
    },
    dispose() {
      alive = false;
      unsubscribe();
    },
  };
}
