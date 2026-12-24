import './room.css';
import { h, svg } from '../../kit/dom';
import { isSelectCode } from '../../kit/focusNav';
import { button, focusable } from '../../kit/parts';
import { promptsKey, type Prompt } from '../../kit/promptBar';
import { deskOf } from '../../online/roomDesk';
import { check } from '../../online/roomMarks';
import { inviteLink, LOBBY_TEXT, type GoButton, type LobbyFocus, type LobbyView } from '../../online/roomModel';
import type { LobbyAct } from '../../online/roomPress';
import type { ScreenRender } from '../types';
import { painter } from './common';
import { chatBox } from './roomChatBox';
import { askQuality } from './roomQuality';
import { seatList, show } from './roomSeats';

/**
 * 친구 방 대기실(설계 2-2, 모습과 문구는 사용자가 확정한 시안 lab/room.html): 설 방이 있을 때만 열린다(roomPlace).
 * 무엇을 보이고 누르면 무엇을 하는지는 뷰모델(roomModel · roomPress)과 그 상태를 쥔 RoomDesk가 정한다. 여기서는 바뀐 곳만 고쳐 그리고, 누른 것을 넘기고,
 * 돌려받은 할 일(LobbyAct)을 한다.
 */
export const room: ScreenRender = (ctx, root) => {
  const online = ctx.on.online!, link = online.room!;
  const desk = deskOf(link, online.roomAi!);

  // ── 틀 ──
  h('h1', 'k-title mn-head k-enter', root, LOBBY_TEXT.title);
  const setup = h('p', 'rm-setup k-enter', root);
  const col = h('div', 'rm-col', root), body = h('div', 'rm-body', col);
  const press = (key: LobbyFocus): void => {
    desk.focus(key);
    does(desk.enter());
  };
  const seats = seatList(body, press);
  const invite = addRow(body, () => press('invite'));
  const inviteCode = codeTag(invite.row);
  const addAi = addRow(body, () => press('addAi'));
  addAi.set(LOBBY_TEXT.addAi, false);
  const hint = h('span', 'rm-add__hint', addAi.row);
  const note = h('p', 'rm-note k-enter', body);
  note.setAttribute('role', 'status');
  const url = h('span', 'rm-link', body);
  const actions = h('div', 'rm-actions k-enter', body);
  const go = button(actions, '', () => press('go'), 'go');
  go.classList.add('rm-go');
  // 자리 줄도 채팅 칸도 넓어 가까운 버튼이 가운데 것이다: 위아래에서 버튼 줄로 오면 언제나 주 버튼으로
  actions.dataset.navGroup = go.dataset.navEntry = '';
  const car = button(actions, LOBBY_TEXT.car, () => press('car')), setupGo = button(actions, LOBBY_TEXT.setup, () => press('setup'));
  const alone = h('div', 'rm-invite k-enter', body);
  const aloneCode = codeTag(alone, 'rm-code--alone');
  const waiting = h('p', 'rm-waiting', alone, LOBBY_TEXT.waiting);
  const chat = chatBox(col, {
    get draft() {
      return desk.draft;
    },
    typed: (text) => (desk.draft = text),
    open: (field) => ctx.focus.focus(field),
    scrolled: (atBottom) => desk.scrolled(atBottom),
  });
  for (const [key, el] of Object.entries({ go, car, setup: setupGo, invite: invite.btn, addAi: addAi.btn })) el.dataset.key = key;
  const at = (key: LobbyFocus): HTMLElement =>
    key === 'chat' ? chat.field : key === 'car' ? car : key === 'setup' ? setupGo : key === 'invite' ? invite.btn : key === 'addAi' ? addAi.btn : (seats.row(key) ?? go);

  // ── 그리기 ──
  const drawSetup = painter((words: LobbyView['setup']) => {
    setup.replaceChildren();
    words.forEach(({ text, fresh }, i) => {
      if (i > 0) h('span', 'rm-setup__dot', setup, '·');
      h('span', fresh ? 'rm-setup__new' : '', setup, text);
    });
  });
  const drawHint = painter((lines: LobbyView['aiHint']) => {
    hint.replaceChildren();
    for (const line of lines) h('span', '', hint, line);
  });
  const drawGo = painter((b: GoButton) => {
    go.classList.toggle('is-quiet', !b.band);
    go.classList.toggle('is-busy', b.busy === true);
    go.setAttribute('aria-busy', String(b.busy === true));
    go.replaceChildren();
    if (b.check) check(go);
    const label = h('span', 'rm-go__label', go);
    if (b.nick) h('span', 'rm-go__nick', label, b.nick);
    h('span', '', label, b.label);
    if (b.sub) h('span', 'rm-go__sub', go, b.sub);
    if (b.progress !== undefined) h('span', 'rm-go__fill', go).style.setProperty('--p', String(b.progress));
  });
  const drawCode = painter((code: string) => (inviteCode.textContent = aloneCode.textContent = code));
  const drawNote = painter((n: LobbyView['note']) => {
    note.textContent = n?.text ?? '';
    note.classList.toggle('is-plain', n?.tone === 'plain');
  });
  // 같은 글이라도 다시 쓰면 골라 둔 것이 풀린다
  const drawLink = painter((text: string | null) => (url.textContent = text));
  const promptsOf = (v: LobbyView): Prompt[] => v.prompts.map((p) => (p.keys[0] === 'Esc' ? { ...p, action: esc } : p));

  let barKey = '';
  let timer = 0;
  let focused: { el: HTMLElement; box: string } | null = null;
  const draw = (): LobbyView | null => {
    const v = desk.view();
    if (!v) return null; // 방에서 나왔다: 메뉴가 곧 옮긴다
    root.classList.toggle('is-offline', v.offline);
    root.classList.toggle('is-asking', v.asking);
    drawSetup(v.setup);
    seats.draw(v.rows, v.solo, desk.winsShown(v.rows));
    show(invite.row, v.invite !== null);
    if (v.invite) invite.set(v.invite.label, v.invite.check);
    drawCode(v.code);
    show(addAi.row, v.addAi);
    drawHint(v.aiHint);
    show(note, v.note !== null);
    drawNote(v.note);
    show(url, v.link !== null);
    drawLink(v.link);
    drawGo(v.go);
    show(car, v.car);
    show(setupGo, v.setupButton);
    show(alone, v.solo && !v.offline);
    show(waiting, v.waiting);
    chat.draw(v.chat, desk.ui.focus === 'chat');
    clearTimeout(timer);
    const wait = desk.nextChange();
    if (wait !== null) timer = window.setTimeout(paint, wait);
    return v;
  };
  const paint = (): void => {
    const v = draw();
    if (!v) return;
    if (barKey !== (barKey = promptsKey(v.prompts))) ctx.setPrompts(promptsOf(v));
    // 포커스는 뷰모델이 정한 곳에 있고, 위에서 줄이 늘거나 줄면 흰 판이 따라간다(방금 옮긴 것이면 미끄러지게 둔다)
    const el = at(desk.ui.focus);
    if (ctx.focus.current !== el) ctx.focus.focus(el);
    const { x, y, width, height } = el.getBoundingClientRect(), box = [x, y, width, height].join();
    if (focused?.el === el && focused.box !== box) ctx.focus.refresh();
    focused = { el, box };
  };

  // ── 하기 ──
  const copy = async (): Promise<void> => {
    let ok = true;
    try {
      await navigator.clipboard.writeText(inviteLink(location.origin, link.view()!.code!));
    } catch {
      ok = false;
    }
    if (!root.isConnected) return;
    desk.copied(ok);
    // 막혔으면 손으로 복사하게 골라 둔다
    if (!ok) getSelection()?.selectAllChildren(url);
  };
  const say = (): void => {
    const text = chat.field.value.trim();
    // 보내지 못했으면(끊긴 순간) 글을 남긴다
    if (text && !link.send({ t: 'chat', text })) return;
    chat.field.value = desk.draft = '';
    if (text) chat.toBottom();
  };
  const does = (act: LobbyAct | null): void => {
    switch (act?.t) {
      case 'copy':
        return void copy();
      case 'retry':
        return link.retry();
      case 'reload':
        return ctx.on.reload?.();
      case 'garage':
      case 'setup':
        return ctx.go(act.t);
      case 'chat':
        return say();
      case 'leave':
        return link.leave();
      case 'send':
        link.send(act.msg);
    }
  };
  const esc = (): void => does(desk.esc());

  desk.arrived();
  desk.scrolled(true); // 새로 그린 목록은 바닥에 있다
  const first = draw();
  barKey = promptsKey(first?.prompts ?? []);
  const stop = desk.watch(paint);
  root.addEventListener('focusin', (e) => {
    const key = (e.target as HTMLElement).dataset.key as LobbyFocus | undefined;
    if (key) desk.focus(key);
  });

  const stopAsking = askQuality(ctx, root, desk);

  return {
    prompts: first ? promptsOf(first) : [],
    focus: at(desk.ui.focus),
    onKey(e) {
      const typing = desk.ui.focus === 'chat';
      if (e.code === 'Escape') {
        if (!e.repeat) esc();
        return true;
      }
      if (typing && isSelectCode(e.code)) {
        if (!e.repeat) does(desk.enter());
        return true;
      }
      if (e.code === 'KeyT' && desk.view()?.chat) {
        if (!e.repeat) chat.openByKey();
        return true;
      }
      if (e.code === 'PageUp' || e.code === 'PageDown') {
        chat.page(e.code === 'PageUp' ? -1 : 1);
        return true;
      }
      // 방에서는 Esc만 나가기다: 지우던 ⌫가 한 번 더 눌려도 아무 일이 없다
      return e.code === 'Backspace';
    },
    dispose() {
      clearTimeout(timer);
      stopAsking();
      stop();
      chat.dispose();
    },
  };
};

/** 목록 끝에 더하는 줄(「＋ 초대 링크 복사」 · 「＋ AI 차 추가」). */
function addRow(parent: Element, onClick: () => void): { row: HTMLElement; btn: HTMLButtonElement; set(label: string, done: boolean): void } {
  const row = h('div', 'rm-add k-enter', parent);
  const btn = focusable(row, 'rm-add__btn', '', onClick);
  const draw = painter(({ label, done }: { label: string; done: boolean }) => {
    btn.replaceChildren();
    if (done) check(btn).setAttribute('preserveAspectRatio', 'xMinYMid');
    else {
      const plus = svg('svg', { viewBox: '2 2 12 12', class: 'rm-plus', preserveAspectRatio: 'xMinYMid', 'aria-hidden': 'true' }, btn);
      svg('path', { d: 'M8 2.5v11M2.5 8h11', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.3, 'stroke-linecap': 'round' }, plus);
    }
    h('span', '', btn, label);
  });
  return { row, btn, set: (label, done) => draw({ label, done }) };
}

/** 방 코드: 이름표 + 숫자(숫자 글꼴, 세 자리씩). 숫자 요소를 돌려준다. */
function codeTag(parent: Element, cls = ''): HTMLElement {
  const el = h('span', `rm-code ${cls}`.trim(), parent);
  h('span', 'rm-code__k', el, LOBBY_TEXT.code);
  return h('span', 'rm-code__v k-num', el);
}
