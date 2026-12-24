// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { clearFieldProblem, mountBugForm, showFieldProblem } from './info';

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

describe('버그 제보 — 어디에서 생겼나요', () => {
  it('서킷 셋 다음에 기록 도전·랭킹, 친구와 레이스, 로그인·계정을 고를 수 있다(로그인해야 쓰는 기능이라 제보가 따로 모이게)', () => {
    const options = [...form.querySelectorAll<HTMLOptionElement>('select[name="where"] option')].map((o) => o.textContent);
    expect(options).toEqual(['잘 모르겠어요', '크레센트 베이 서킷', '알프스 밸리 서킷', '네오 시티 서킷', '기록 도전·랭킹', '친구와 레이스', '로그인·계정', '게임 메뉴·설정', '이 페이지', '기타']);
  });
});

describe('버그 제보 — 접수 전 안내는 맨 위에', () => {
  it('「제보 접수는 곧 열려요」가 첫 칸보다 앞에 있다(다 쓰고 나서야 알지 않게)', () => {
    const closed = form.querySelector('[data-bug-closed]')!;
    const first = form.querySelector('.bug__field')!;
    expect(closed.compareDocumentPosition(first) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

describe('버그 제보 — 보내기(보내는 곳은 Formspree 같은 폼 접수 주소)', () => {
  const ENDPOINT = 'https://formspree.io/f/test';
  const send = (): HTMLButtonElement => form.querySelector<HTMLButtonElement>('[data-bug-send]')!;
  const status = (): HTMLElement => form.querySelector<HTMLElement>('[data-bug-status]')!;
  const write = (name: string, value: string): void => {
    form.querySelector<HTMLInputElement | HTMLTextAreaElement>(`[name="${name}"]`)!.value = value;
  };
  const submit = (): void => {
    form.dispatchEvent(new Event('submit', { cancelable: true }));
  };
  const settle = async (): Promise<void> => {
    for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
  };
  const answer = (ok: boolean): Response => new Response(JSON.stringify(ok ? { ok: true } : { errors: [] }), { status: ok ? 200 : 422 });

  it('보내는 곳이 없으면 닫힌 채로 둔다: 보내기는 꺼져 있고, 눌러도 아무 데도 보내지 않는다', async () => {
    const post = vi.fn();
    mountBugForm(form, '', post);
    expect(send().disabled).toBe(true);
    expect(form.dataset.open).toBeUndefined();
    write('message', '두 번째 코너에서 차가 벽을 뚫고 지나가요');
    submit();
    await settle();
    expect(post).not.toHaveBeenCalled();
  });

  it('보내는 곳이 있으면 연다: 보내기가 켜지고 「곧 열려요」는 숨는다(data-open)', () => {
    mountBugForm(form, ENDPOINT, vi.fn());
    expect(send().disabled).toBe(false);
    expect(form.dataset.open).toBe('1');
  });

  it('그 주소로 폼 데이터를 POST로 보낸다(JSON 답을 달라고 묻는다). 봇 거르기 칸은 싣지 않는다', async () => {
    const post = vi.fn(async () => answer(true));
    mountBugForm(form, ENDPOINT, post);
    write('message', '두 번째 코너에서 차가 벽을 뚫고 지나가요');
    write('email', 'me@example.com');
    submit();
    await settle();
    expect(post).toHaveBeenCalledTimes(1);
    const [url, init] = post.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(ENDPOINT);
    expect(init.method).toBe('POST');
    expect((init.headers as Record<string, string>).Accept).toBe('application/json');
    const body = init.body as FormData;
    expect(body.get('message')).toBe('두 번째 코너에서 차가 벽을 뚫고 지나가요');
    expect(body.get('email')).toBe('me@example.com');
    expect(body.get('browser')).not.toBe('');
    expect(body.has('_gotcha')).toBe(false);
    // 받은 메일 제목을 고정한다(Formspree의 subject 칸 — 없으면 「New submission from …」으로 와 다른 메일과 섞인다).
    expect(body.get('subject')).toBe('ALL OUT GT 버그 제보');
  });

  it('메일 제목은 보내고 칸을 비운 뒤에도 남는다(두 번째 제보도 같은 제목)', async () => {
    const post = vi.fn(async () => answer(true));
    mountBugForm(form, ENDPOINT, post);
    for (let i = 0; i < 2; i++) {
      write('message', '두 번째 코너에서 차가 벽을 뚫고 지나가요');
      submit();
      await settle();
    }
    expect(post).toHaveBeenCalledTimes(2);
    const second = (post.mock.calls[1] as unknown as [string, RequestInit])[1].body as FormData;
    expect(second.get('subject')).toBe('ALL OUT GT 버그 제보');
  });

  it('보내고 나면 고맙다는 말을 하고 칸을 비운다(브라우저 정보는 다시 채운다)', async () => {
    mountBugForm(form, ENDPOINT, vi.fn(async () => answer(true)));
    write('message', '두 번째 코너에서 차가 벽을 뚫고 지나가요');
    submit();
    await settle();
    expect(status().textContent).toBe('보냈어요. 알려 주셔서 고마워요.');
    expect(status().dataset.tone).toBe('ok');
    expect(form.querySelector<HTMLTextAreaElement>('[name="message"]')!.value).toBe('');
    expect(form.querySelector<HTMLInputElement>('[name="browser"]')!.value).not.toBe('');
    expect(send().disabled).toBe(false);
  });

  it('보내는 동안에는 단추를 끄고 진행 막대를 띄운다(두 번 보내지 않게)', async () => {
    let done: (r: Response) => void = () => {};
    const post = vi.fn(() => new Promise<Response>((r) => (done = r)));
    mountBugForm(form, ENDPOINT, post);
    write('message', '두 번째 코너에서 차가 벽을 뚫고 지나가요');
    submit();
    await settle();
    expect(send().disabled).toBe(true);
    expect(send().classList.contains('is-busy')).toBe(true);
    submit();
    await settle();
    expect(post).toHaveBeenCalledTimes(1);
    done(answer(true));
    await settle();
    expect(send().classList.contains('is-busy')).toBe(false);
  });

  for (const [what, post] of [
    ['접수처가 거절하면', async (): Promise<Response> => answer(false)],
    ['연결이 끊기면', async (): Promise<Response> => Promise.reject(new TypeError('Failed to fetch'))],
  ] as const) {
    it(`${what} 다시 누르라고 말하고, 쓴 글은 그대로 둔다`, async () => {
      mountBugForm(form, ENDPOINT, vi.fn(post));
      write('message', '두 번째 코너에서 차가 벽을 뚫고 지나가요');
      submit();
      await settle();
      expect(status().textContent).toBe('보내지 못했어요. 잠시 뒤에 다시 눌러 주세요.');
      expect(status().dataset.tone).toBe('error');
      expect(form.querySelector<HTMLTextAreaElement>('[name="message"]')!.value).toBe('두 번째 코너에서 차가 벽을 뚫고 지나가요');
      expect(send().disabled).toBe(false);
    });
  }

  it('고칠 것이 있으면 보내지 않고 그 칸 아래에 말한다', async () => {
    const post = vi.fn();
    mountBugForm(form, ENDPOINT, post);
    write('message', '짧음');
    submit();
    await settle();
    expect(post).not.toHaveBeenCalled();
    expect(hint('message')?.textContent).toBe('어떤 문제였는지 10자 이상 적어 주세요.');
  });
});
