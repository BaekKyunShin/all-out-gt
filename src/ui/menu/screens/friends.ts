import './friends.css';
import { readInvite } from '../../../online/room/invite';
import { h } from '../../kit/dom';
import { dirFromCode, isSelectCode } from '../../kit/focusNav';
import { button, focusable } from '../../kit/parts';
import { retryKeyLabel as backspaceLabel } from '../../kit/platform';
import type { Prompt } from '../../kit/promptBar';
import { DEAF_MS } from '../../online/roomPress';
import type { MenuContext, ScreenHandle, ScreenRender } from '../types';
import { MOVE_V, SELECT, backPrompt, isGuest } from './common';
import { CODE_LEN, digitOf, EMPTY, entryOf, eraseDigit, typeDigit, type CodeField, type EndText, type Entry } from './friendsModel';

/**
 * 「친구와 레이스」 들어가기(설계 2-1 · 2-6, 모습과 문구는 사용자가 확정한 시안 lab/roomEntry.html): 방 만들기 · 초대 코드, 또는 방이 끝난 까닭.
 * 무엇을 보일지는 방 연결(MenuRoom)의 모습이 정한다(entryOf). 들어가는 동안(초대 링크 · 로그인한 뒤에도) 이 화면에 있다가 방에 서면 대기실로 간다.
 */
export const friends: ScreenRender = (ctx, root) => {
  h('h1', 'k-title mn-head k-enter', root, '친구와 레이스');
  const body = h('div', 'mn-friends', root);
  const now = entry(ctx);
  return now.at === 'end' ? ending(ctx, body, now.end) : joining(ctx, body);
};

const entry = (ctx: MenuContext): Entry => entryOf(ctx.on.online?.room?.view() ?? null, Date.now());

const WRONG = '방을 찾을 수 없습니다. 코드가 틀렸거나 이미 닫힌 방입니다.';
const SHORT = `${CODE_LEN}자리를 모두 입력해 주세요.`;
/** 들어가는 중이라는 모습은 이만큼 늦게 보인다: 대개 금방 답이 와서, 바로 보이면 번쩍이기만 한다. 키는 바로 막는다. */
const BUSY_AFTER_MS = 200;
/** 까닭 화면의 버튼은 적어도 이만큼 일한다: 같은 답이 금방 오면 눌리지 않은 것처럼 보인다. */
const BUSY_LEAST_MS = 600;

/** 방 만들기 · 초대 코드(여섯째 숫자에 바로 들어간다). 진짜 입력칸이 아니라서 포커스가 어디 있든 숫자와 붙여 넣기를 받는다. */
function joining(ctx: MenuContext, body: HTMLElement): ScreenHandle {
  const room = ctx.on.online?.room;
  const waiting = (): boolean => entry(ctx).at === 'wait';
  /** 구역 하나: 제목 → 한 줄 → 할 것. */
  const part = (title: string, say: string): HTMLElement => {
    const el = h('section', 'mn-friends__part k-enter', body);
    const head = h('div', 'mn-friends__head', el);
    h('h2', 'mn-friends__t', head, title);
    h('p', 'mn-friends__d', head, say);
    return el;
  };

  const make = button(part('방 만들기', '새 방을 열고 친구를 초대합니다.'), '만들기', () => void (waiting() || room?.create()), 'go');
  make.classList.add('mn-friends__go', 'k-enter');
  make.setAttribute('aria-label', '방 만들기');

  // 덜 친 채 고르면 조용히 무시하지 않고 남은 일을 말한다(하나도 안 쳤으면 설명 줄이 이미 말한다)
  const field = focusable(part('친구 방에 들어가기', `친구에게 받은 초대 코드 ${CODE_LEN}자리를 입력하세요.`), 'mn-friends__code k-enter', '', () => {
    if (code.digits && code.digits.length < CODE_LEN) say(SHORT);
  });
  const row = h('span', 'mn-friends__cells', field);
  const cells = Array.from({ length: CODE_LEN }, () => h('span', 'mn-friends__cell k-num', row));
  const note = h('p', 'mn-friends__note', body);
  note.setAttribute('role', 'status');
  const say = (text: string): void => {
    note.textContent = text;
    note.hidden = !text;
  };

  /** 코드를 이 화면에서 쳤다: 없는 방이면 친 숫자를 고치게 한다. 초대 링크로 왔으면 고칠 것이 없으니 까닭 화면이다. */
  let typed = false;
  let code: CodeField = { digits: room?.view()?.code ?? '', wrong: false };
  let busy = false;
  let timer = 0;

  /** 지금 듣는 키만: 코드 칸에서는 Enter가 할 일이 없고(여섯째 숫자에 바로 들어간다), 숫자를 친 뒤에는 지우기만 알리면 된다. */
  const prompts = (): Prompt[] => {
    if (busy) return [backPrompt(ctx)];
    const onCode = ctx.focus.current === field;
    const digits = (label: string): Prompt => ({ keys: ['0–9'], label });
    const erase: Prompt = { keys: [backspaceLabel()], label: '지우기' };
    return [MOVE_V, ...(onCode ? [] : [SELECT]), ...(onCode && code.digits ? [...(code.wrong ? [digits('다시 입력')] : []), erase] : [digits('초대 코드')]), backPrompt(ctx)];
  };
  const paint = (): void => {
    cells.forEach((cell, i) => {
      cell.textContent = code.digits[i] ?? '';
      cell.classList.toggle('is-next', i === code.digits.length);
    });
    field.setAttribute('aria-label', `초대 코드 ${code.digits}`.trim());
    ctx.setPrompts(prompts());
  };
  const showBusy = (on: boolean): void => {
    clearTimeout(timer);
    timer = 0;
    busy = on;
    const at = room?.view()?.code == null ? make : field;
    for (const el of [make, field]) {
      el.classList.toggle('is-busy', on && el === at);
      el.setAttribute('aria-busy', String(on && el === at));
    }
    ctx.setPrompts(prompts());
  };

  /** 코드 칸을 고친다. 흰 판도 따라간다. */
  const edit = (next: CodeField): void => {
    code = next;
    say('');
    ctx.focus.focus(field);
    paint();
  };
  const fill = (next: CodeField): void => {
    edit(next);
    if (next.digits.length < CODE_LEN) return;
    typed = true;
    room?.enter(next.digits);
  };

  const changed = (): void => {
    const view = room?.view();
    if (typed && view?.code && view.link.at === 'off' && view.link.why === 'missing') {
      code = { digits: view.code, wrong: true };
      room!.leave(); // 끝난 방을 남기지 않는다: 이 화면의 말로 다 알렸다
      paint();
      return say(WRONG);
    }
    const now = entry(ctx);
    if (now.at === 'room') ctx.go('room');
    else if (now.at === 'end') ctx.redraw();
    else if (now.at === 'form') showBusy(false);
    else if (!busy && !timer) timer = window.setTimeout(() => showBusy(true), BUSY_AFTER_MS);
  };
  const stop = room?.subscribe(changed);

  const paste = (e: ClipboardEvent): void => {
    e.preventDefault();
    if (waiting()) return;
    const digits = readInvite(e.clipboardData?.getData('text/plain') ?? '');
    if (digits) return fill({ digits, wrong: false });
    edit(code.wrong ? EMPTY : code);
    say(SHORT);
  };
  /** 사파리는 이것을 막아야 입력칸 밖에서도 붙여 넣기를 알린다. */
  const beforePaste = (e: Event): void => e.preventDefault();
  document.addEventListener('paste', paste);
  document.addEventListener('beforepaste', beforePaste);

  // 「방 만들기」로 옮겨 가면 코드 이야기는 거둔다
  make.addEventListener('focus', () => say(''));
  body.addEventListener('focusin', () => queueMicrotask(() => body.isConnected && ctx.setPrompts(prompts())));

  paint();
  say('');
  if (waiting()) showBusy(true); // 들어가는 중에 열렸다(초대 링크 · 로그인한 뒤): 번쩍일 앞 모습이 없으니 바로 보인다
  return {
    prompts: prompts(),
    focus: code.digits ? field : make, // 코드가 채워져 열리면(초대 링크 · 로그인한 뒤) 지금 일하는 곳은 코드 칸이다
    onKey(e) {
      const digit = digitOf(e);
      const erase = e.code === 'Backspace';
      // 들어가는 동안에는 Esc만 듣는다. 메뉴가 모르는 키(F5 등)는 브라우저의 것이다
      if (waiting()) return digit !== undefined || erase || e.code === 'Tab' || dirFromCode(e.code) !== null || isSelectCode(e.code);
      if (digit !== undefined && !e.repeat) fill(typeDigit(code, digit));
      // 지울 것이 없어도 뒤로 가지 않는다: 지우다가 한 번 더 누르면 화면이 닫힌다
      else if (erase && code.digits) edit(eraseDigit(code));
      return digit !== undefined || erase;
    },
    dispose() {
      clearTimeout(timer);
      stop?.();
      document.removeEventListener('paste', paste);
      document.removeEventListener('beforepaste', beforePaste);
    },
  };
}

/** 방에서 나왔거나 들어가지 못한 까닭과 할 일 하나. */
function ending(ctx: MenuContext, body: HTMLElement, end: EndText): ScreenHandle {
  const room = ctx.on.online?.room;
  h('p', 'mn-friends__why k-enter', body, end.title).setAttribute('role', 'status');
  const more = h('p', 'mn-friends__more k-enter', body);
  for (const line of end.more) {
    h('span', '', more, line);
    more.append(' ');
  }
  const go = button(body, end.label, () => press(), 'go');
  go.classList.add('mn-friends__go', 'k-enter');

  const shown = performance.now();
  let busyFrom: number | null = null;
  let timer = 0;
  const prompts = (): Prompt[] => [...(busyFrom === null ? [SELECT] : []), backPrompt(ctx, '메뉴로')];
  const showBusy = (from: number | null): void => {
    busyFrom = from;
    go.classList.toggle('is-busy', from !== null);
    go.setAttribute('aria-busy', String(from !== null));
    ctx.setPrompts(prompts());
  };

  const press = (): void => {
    // 저절로 바뀐 화면이다: 앞 화면에서 누르던 Enter · Space가 새 방을 만들거나 다른 창의 방을 도로 빼앗지 않게
    if (busyFrom !== null || performance.now() < shown + DEAF_MS) return;
    if (end.act === 'menu') return ctx.back();
    if (end.act === 'reload') return ctx.on.reload?.();
    if (end.act === 'login') return isGuest(ctx.on) ? ctx.openAccount({ kind: 'login', then: 'room' }) : ctx.go('room');
    showBusy(performance.now());
    room?.[end.act]();
  };

  const settle = (): void => {
    timer = 0;
    const now = entry(ctx);
    if (now.at === 'end' && JSON.stringify(now.end) === JSON.stringify(end)) showBusy(null);
    else if (now.at !== 'wait') ctx.redraw();
  };
  const stop = room?.subscribe(() => {
    const now = entry(ctx);
    if (now.at === 'room') return ctx.go('room');
    if (now.at !== 'end' || timer) return;
    timer = window.setTimeout(settle, busyFrom === null ? 0 : Math.max(0, busyFrom + BUSY_LEAST_MS - performance.now()));
  });

  return {
    prompts: prompts(),
    focus: go,
    dispose() {
      clearTimeout(timer);
      stop?.();
    },
  };
}
