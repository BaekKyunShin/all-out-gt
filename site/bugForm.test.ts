// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import { clearFieldProblem, showFieldProblem } from './info';

/**
 * 버그 제보 폼의 「고칠 것」 표시(로그인 창과 같은 문법): 칸 바로 아래 한 줄이 주의 노랑으로 바뀌고 칸 테두리도 노랑(aria-invalid).
 * 보낼 때 그 칸에 포커스를 주므로(흰 판) 멀리 떨어진 상태 줄이 아니라 칸 아래에서 말한다. 고치기 시작하면 원래 안내로 돌아간다.
 */
// 경로는 저장소 뿌리 기준(이 시험에서는 import.meta.url이 file: 주소로 오지 않는다).
const html = readFileSync('site/index.html', 'utf8');
let form: HTMLFormElement;
beforeEach(() => {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  document.body.innerHTML = doc.querySelector('[data-bug-form]')!.outerHTML;
  form = document.querySelector<HTMLFormElement>('[data-bug-form]')!;
});
const input = (name: string): HTMLElement => form.querySelector<HTMLElement>(`[name="${name}"]`)!;
const hint = (name: string): HTMLElement | null => document.getElementById(input(name).getAttribute('aria-describedby') ?? '');

describe('버그 제보 — 고칠 것은 그 칸 아래 한 줄에', () => {
  it('안내 줄이 있는 칸(이메일): 그 줄이 노랑 「고칠 것」으로 바뀌고 칸이 aria-invalid·aria-describedby를 단다', () => {
    showFieldProblem(form, 'email', '이메일 주소를 다시 확인해 주세요.');
    expect(input('email').getAttribute('aria-invalid')).toBe('true');
    expect(hint('email')?.textContent).toBe('이메일 주소를 다시 확인해 주세요.');
    expect(hint('email')?.dataset.tone).toBe('bad');
  });

  it('안내 줄이 없는 칸(본문): 칸 아래에 한 줄을 만든다', () => {
    showFieldProblem(form, 'message', '어떤 문제였는지 10자 이상 적어 주세요.');
    expect(hint('message')?.textContent).toBe('어떤 문제였는지 10자 이상 적어 주세요.');
    expect(hint('message')?.closest('.bug__field')).toBe(input('message').closest('.bug__field'));
  });

  it('고치기 시작하면 원래 안내로 돌아가고(없던 줄은 비운다) 표시를 뗀다', () => {
    const was = form.querySelector('[name="email"]')!.closest('.bug__field')!.querySelector('.bug__hint')!.textContent;
    showFieldProblem(form, 'email', 'x');
    showFieldProblem(form, 'message', 'y');
    clearFieldProblem(input('email'));
    clearFieldProblem(input('message'));
    expect(input('email').hasAttribute('aria-invalid')).toBe(false);
    expect(hint('email')?.textContent).toBe(was);
    expect(hint('email')?.dataset.tone).toBeUndefined();
    expect(hint('message')?.textContent).toBe('');
  });

  it('같은 칸에 두 번 보여도 원래 안내를 잃지 않는다', () => {
    const was = form.querySelector('[name="email"]')!.closest('.bug__field')!.querySelector('.bug__hint')!.textContent;
    showFieldProblem(form, 'email', 'a');
    showFieldProblem(form, 'email', 'b');
    clearFieldProblem(input('email'));
    expect(hint('email')?.textContent).toBe(was);
  });
});

describe('버그 제보 — 접수 전 안내는 맨 위에', () => {
  it('「제보 접수는 곧 열려요」가 첫 칸보다 앞에 있다(다 쓰고 나서야 알지 않게)', () => {
    const closed = form.querySelector('[data-bug-closed]')!;
    const first = form.querySelector('.bug__field')!;
    expect(closed.compareDocumentPosition(first) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});
