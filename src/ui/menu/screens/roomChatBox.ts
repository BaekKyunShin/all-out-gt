import { h } from '../../kit/dom';
import { keycap } from '../../kit/promptBar';
import { cutChat, type ChatLine } from '../../online/roomChat';
import { LOBBY_TEXT } from '../../online/roomModel';
import { painter } from './common';
import { show } from './roomSeats';

export interface ChatBoxHooks {
  /** 치던 글(화면보다 오래 산다). */
  readonly draft: string;
  typed(text: string): void;
  /** 누르거나 T를 눌렀다: 칸에 포커스를 둔다. */
  open(field: HTMLElement): void;
  scrolled(atBottom: boolean): void;
}

export interface ChatBox {
  field: HTMLInputElement;
  draw(chat: { lines: readonly ChatLine[]; fresh: boolean } | null, typing: boolean): void;
  /** T로 연다: 그 T를 뗄 때까지 글자를 받지 않는다. */
  openByKey(): void;
  toBottom(smooth?: boolean): void;
  /** 지난 말을 한 화면씩. */
  page(dir: -1 | 1): void;
  dispose(): void;
}

/** 바닥에서 이만큼 안이면 바닥이다. */
const BOTTOM = 2;

/** 대기실 채팅: 왼쪽 열 아래, 상자 없이 맨 글자. 목록은 거꾸로 쌓여(column-reverse) scrollTop 0이 바닥이고 위로 갈수록 음수다. */
export function chatBox(parent: Element, on: ChatBoxHooks): ChatBox {
  const box = h('aside', 'rm-chat k-enter', parent);
  box.setAttribute('aria-label', LOBBY_TEXT.chat);
  const log = h('div', 'rm-chat__log', box);
  // 새 말은 화면 읽기 도구가 하던 말을 끊지 않고 읽는다
  log.setAttribute('role', 'log');
  log.setAttribute('aria-live', 'polite');
  const row = h('div', 'rm-chat__input', box);
  const field = h('input', 'k-f rm-chat__field');
  field.type = 'text';
  field.autocomplete = 'off';
  field.spellcheck = false;
  field.enterKeyHint = 'send';
  field.dataset.key = 'chat';
  field.setAttribute('aria-label', LOBBY_TEXT.chat);
  field.value = on.draft;

  // ── 지난 말 ──
  const atBottom = (): boolean => log.scrollTop > -BOTTOM;
  /** 말이 더 있는 쪽 끝만 옅게. */
  const edges = (): void => {
    log.classList.toggle('has-older', log.scrollHeight - log.clientHeight + log.scrollTop > 1);
    log.classList.toggle('has-newer', log.scrollTop < -1);
  };
  const toBottom = (smooth = false): void => log.scrollTo({ top: 0, behavior: smooth ? 'smooth' : 'instant' });
  /** 보던 한 줄을 남기고 한 화면. 아직 굴러가는 중에 또 눌러도, 굴린 자리를 줄에 맞춰 주지 않는 사파리에서도 글줄이 끝에 걸치지 않게 줄의 배수로 간다. */
  const page = (dir: -1 | 1): void => {
    if (!log.firstElementChild) return;
    const line = parseFloat(getComputedStyle(log.firstElementChild).lineHeight);
    log.scrollTo({ top: Math.round(log.scrollTop / line) * line + dir * Math.max(line, log.clientHeight - line), behavior: 'smooth' });
  };
  log.addEventListener('scroll', () => {
    edges();
    on.scrolled(atBottom());
  }, { passive: true });
  const sizes = new ResizeObserver(edges);
  sizes.observe(log);
  void document.fonts.ready.then(edges);

  const shown = new Map<ChatLine, HTMLElement>();
  let drawn: readonly ChatLine[] | null = null;
  const drawLines = (lines: readonly ChatLine[]): void => {
    if (lines === drawn) return;
    drawn = lines;
    // 올려 보는 동안에는 읽던 줄이 그 자리에 있게(바닥에 있으면 새 말을 따라간다)
    const anchor = atBottom() ? null : (log.firstElementChild as HTMLElement | null);
    const was = anchor?.getBoundingClientRect().top ?? 0;
    const keep = new Set(lines);
    for (const [line, el] of shown) {
      if (keep.has(line)) continue;
      el.remove();
      shown.delete(line);
    }
    for (const line of lines) {
      if (shown.has(line)) continue;
      const p = h('p', line.nick === null ? 'rm-chat__line is-room' : 'rm-chat__line');
      if (line.nick !== null) {
        const nick = h('span', 'rm-chat__nick', p, `${line.nick}:`);
        if (line.color !== null) nick.style.color = line.color;
      }
      h('span', '', p, line.text);
      log.prepend(p);
      shown.set(line, p);
    }
    if (anchor?.isConnected) log.scrollTop += anchor.getBoundingClientRect().top - was;
    edges();
  };

  // ── 입력 줄 ──
  const drawRow = painter(({ typing, empty, fresh, draft }: { typing: boolean; empty: boolean; fresh: boolean; draft: string }) => {
    row.classList.toggle('is-typing', typing);
    row.classList.toggle('is-empty', empty);
    for (const el of [...row.children]) if (el !== field) el.remove();
    keycap(row, 'T');
    if (draft) h('span', 'rm-chat__draft', row, draft);
    else h('span', '', row, LOBBY_TEXT.chat);
    if (fresh) {
      h('span', 'rm-chat__new', row, LOBBY_TEXT.fresh).addEventListener('click', (e) => {
        e.stopPropagation();
        toBottom(true);
      });
    }
  });
  row.append(field);
  row.addEventListener('click', () => on.open(field));
  const cut = (): void => {
    const { text, caret } = cutChat(field.value, field.selectionStart ?? field.value.length);
    if (text !== field.value) {
      field.value = text;
      field.setSelectionRange(caret, caret);
    }
    on.typed(text);
  };
  // 한글을 조합하는 동안 칸을 고치면 조합이 깨진다: 그 글자가 끝난 뒤에 자른다
  field.addEventListener('input', (e) => ((e as InputEvent).isComposing ? on.typed(field.value) : cut()));
  field.addEventListener('compositionend', cut);

  /**
   * T로 열면 그 T를 뗄 때까지 읽기 전용이다: 꾹 누르고 있으면 되풀이되는 글자(한글 자판이면 「ㅅㅅㅅ」)가 칸에 들어간다.
   * 바로 이어 다른 글자를 치면 그 글자부터 받는다.
   */
  const unlock = (): void => void (field.readOnly = false);
  field.addEventListener('keydown', (e) => {
    if (!(field.readOnly && e.code === 'KeyT')) unlock();
    if (e.code !== 'PageUp' && e.code !== 'PageDown') return;
    e.preventDefault();
    page(e.code === 'PageUp' ? -1 : 1);
  });
  field.addEventListener('keyup', (e) => e.code === 'KeyT' && unlock());
  field.addEventListener('blur', unlock);

  return {
    field, toBottom, page,
    draw(chat, typing) {
      const back = box.hidden && chat !== null;
      show(box, chat !== null);
      if (!chat) return;
      drawLines(chat.lines);
      drawRow({ typing, empty: chat.lines.length === 0, fresh: chat.fresh, draft: typing ? '' : on.draft });
      if (field.value !== on.draft) field.value = on.draft;
      // 감췄던 목록은 바닥에서 다시 시작한다
      if (back) on.scrolled(atBottom());
    },
    openByKey() {
      field.readOnly = true;
      on.open(field);
    },
    dispose: () => sizes.disconnect(),
  };
}
