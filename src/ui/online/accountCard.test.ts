// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { AccountCard, type AccountCardView } from './accountCard';
import type { CardField } from './accountModel';

function mount(): { card: AccountCard; inputs: [CardField, string, boolean][] } {
  const inputs: [CardField, string, boolean][] = [];
  const card = new AccountCard(document.body, {
    onMode: () => {},
    onInput: (f, v, c) => inputs.push([f, v, c]),
    onLeave: () => {},
    onSubmit: () => {},
  });
  return { card, inputs };
}

const view = (over: Partial<AccountCardView> = {}): AccountCardView => ({ mode: 'signup', nick: '', nickCheck: { kind: 'idle' }, password: '', again: '', ...over });

describe('AccountCard — 한글 조합', () => {
  it('조합 중의 입력은 composing으로 알리고, 조합이 끝나면 완성된 글자로 한 번 더 알린다', () => {
    const { card, inputs } = mount();
    const nick = card.fields.nick;
    nick.dispatchEvent(new Event('compositionstart'));
    nick.value = 'ㄷ';
    nick.dispatchEvent(new Event('input'));
    nick.value = '달';
    nick.dispatchEvent(new Event('compositionend'));
    expect(inputs).toEqual([
      ['nick', 'ㄷ', true],
      ['nick', '달', false],
    ]);
  });

  it('조합이 아닌 입력은 바로(composing 거짓)', () => {
    const { card, inputs } = mount();
    card.fields.nick.value = 'racer';
    card.fields.nick.dispatchEvent(new Event('input'));
    expect(inputs).toEqual([['nick', 'racer', false]]);
  });
});

describe('AccountCard — 모양', () => {
  it('계정 만들기: 세 칸 + 확인 칸 아래 줄은 같을 때 비어 있다(자리는 남는다)', () => {
    const { card } = mount();
    card.set(view({ nick: '거북이', nickCheck: { kind: 'ok' }, password: 'abcdefgh', again: 'abcdefgh' }));
    expect(card.fields.again.closest<HTMLElement>('.ol-field')!.hidden).toBe(false);
    expect(card.el.querySelector('.ol-field--again .ol-hint')!.textContent).toBe('');
    expect(card.submit.disabled).toBe(false);
  });

  it('세그먼트 「계정 만들기」는 단추와 같은 말', () => {
    const { card } = mount();
    card.set(view());
    expect(card.seg.options.map((o) => o.textContent)).toEqual(['계정 만들기', '로그인']);
    expect(card.submit.textContent).toBe('계정 만들기');
  });

  it('횟수 제한으로 기다리는 동안은 단추를 끈다', () => {
    const { card } = mount();
    card.set(view({ mode: 'login', nick: '거북이', password: 'x', locked: true }));
    expect(card.submit.disabled).toBe(true);
  });

  it('계정 지우기: 닉네임은 글자로만, 「되돌릴 수 없습니다.」는 다음 줄 — 기록은 계정에만 있어 계정과 함께 모두 지워진다(남는 것 없음)', () => {
    const { card } = mount();
    card.set(view({ mode: 'delete', nickname: '<b>거북이</b>' }));
    expect(card.el.querySelector('.ol-card__leadname')!.innerHTML).toBe('&lt;b&gt;거북이&lt;/b&gt;');
    expect(card.el.querySelector('.ol-card__leadfirst')!.textContent).toBe('<b>거북이</b> 계정과 기록을 모두 지웁니다.');
    expect(card.el.querySelector('.ol-card__undo')!.textContent).toBe('되돌릴 수 없습니다.');
    // 읽어 주는 글은 두 문장이 띄어 이어진다.
    expect(card.el.querySelector('.ol-card__lead')!.textContent).toBe('<b>거북이</b> 계정과 기록을 모두 지웁니다. 되돌릴 수 없습니다.');
    // 「이 기기의 기록은 남습니다」는 없다(계정 기록 — 이 PC의 사본도 계정과 함께 지운다).
    expect(card.el.querySelector('.ol-card__keep')).toBeNull();
    expect(card.el.textContent).not.toContain('남습니다');
  });

  it('로그인 문으로 열면 카드 맨 위(세그먼트 위)에 까닭 한 줄, 없으면 감춘다 · 계정 지우기에는 없다', () => {
    const { card } = mount();
    const reason = (): HTMLElement => card.el.querySelector<HTMLElement>('.ol-card__reason')!;
    card.set(view({ reason: '기록 도전은 로그인하면 할 수 있습니다' }));
    expect(reason().hidden).toBe(false);
    expect(reason().textContent).toBe('기록 도전은 로그인하면 할 수 있습니다');
    expect(reason().compareDocumentPosition(card.seg.el) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    card.set(view({ mode: 'login', reason: '랭킹은 로그인하면 볼 수 있습니다' }));
    expect(reason().textContent).toBe('랭킹은 로그인하면 볼 수 있습니다');
    card.set(view());
    expect(reason().hidden).toBe(true);
    card.set(view({ mode: 'delete', reason: '기록 도전은 로그인하면 할 수 있습니다' }));
    expect(reason().hidden).toBe(true);
  });
});
