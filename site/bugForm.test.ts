// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isChallengeTrack, TRACKS } from '../src/data/tracks';
import { clearFieldProblem, mountBugForm, mountInfo, showFieldProblem } from './info';

/**
 * 버그 제보 창(설계 docs/plans/2026-12-25-bug-report-design.md): 폼 → 보내는 중 → 접수됨(같은 창에서 폼 자리가 바뀐다) → 닫았다 열면 새 폼.
 * 고칠 것은 로그인 창과 같은 문법으로 칸 바로 아래 한 줄에(주의 노랑 + aria-invalid), 보내지 못했다는 말은 단추 위 한 줄에.
 */
// 경로는 저장소 뿌리 기준(이 시험에서는 import.meta.url이 file: 주소로 오지 않는다).
const html = readFileSync('site/index.html', 'utf8');
const ENDPOINT = 'https://formspree.io/f/test';
let dialog: HTMLDialogElement;
let form: HTMLFormElement;
beforeEach(() => {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  document.body.innerHTML = `<a href="#info-bug" data-info-open="bug">버그 제보</a>${doc.querySelector('#info-bug')!.outerHTML}`;
  dialog = document.querySelector<HTMLDialogElement>('#info-bug')!;
  form = document.querySelector<HTMLFormElement>('[data-bug-form]')!;
  dialog.showModal();
});
afterEach(() => vi.restoreAllMocks());

const input = (name: string): HTMLInputElement => form.querySelector<HTMLInputElement>(`[name="${name}"]`)!;
const hint = (name: string): HTMLElement | null => document.getElementById(input(name).getAttribute('aria-describedby') ?? '');
const send = (): HTMLButtonElement => form.querySelector<HTMLButtonElement>('[data-bug-send]')!;
const status = (): HTMLElement => form.querySelector<HTMLElement>('[data-bug-status]')!;
const title = (): HTMLElement => dialog.querySelector<HTMLElement>('#info-bug-title')!;
const done = (): HTMLElement => dialog.querySelector<HTMLElement>('[data-bug-done]')!;
const write = (name: string, value: string): void => {
  input(name).value = value;
};
const submit = (): void => {
  form.dispatchEvent(new Event('submit', { cancelable: true }));
};
const settle = async (): Promise<void> => {
  for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
};
const answer = (ok: boolean): Response => new Response(JSON.stringify(ok ? { ok: true } : { errors: [] }), { status: ok ? 200 : 422 });
const FAILED = '보내지 못했습니다. 잠시 뒤 다시 시도해 주세요.';
const BUG = '두 번째 코너에서 차가 벽을 뚫고 지나감';

describe('버그 제보 — 고칠 것은 그 칸 아래 한 줄에', () => {
  it('칸 아래에 한 줄을 만들고 칸이 aria-invalid·aria-describedby를 단다. 이름표 밖이라 칸 이름에 섞이지 않는다', () => {
    showFieldProblem(form, 'email', '이메일 주소를 다시 확인해 주세요.');
    expect(input('email').getAttribute('aria-invalid')).toBe('true');
    expect(hint('email')?.textContent).toBe('이메일 주소를 다시 확인해 주세요.');
    expect(hint('email')?.dataset.tone).toBe('bad');
    expect(hint('email')?.closest('.bug__field')).toBe(input('email').closest('.bug__field'));
    expect(hint('email')?.closest('label')).toBeNull();
  });

  it('두 번 보여도 줄은 하나고, 고치기 시작하면 비운다', () => {
    showFieldProblem(form, 'message', 'a');
    showFieldProblem(form, 'message', 'b');
    expect(input('message').closest('.bug__field')!.querySelectorAll('.bug__hint')).toHaveLength(1);
    const line = hint('message')!;
    clearFieldProblem(input('message'));
    expect(input('message').hasAttribute('aria-invalid')).toBe(false);
    expect(line.textContent).toBe('');
    expect(line.dataset.tone).toBeUndefined();
  });
});

describe('버그 제보 — 칸', () => {
  it('무엇에 관한 제보인지: 게임의 서킷 모두(같은 순서) 다음에 기록 도전·랭킹, 친구와 레이스, 로그인·계정을 고를 수 있다', () => {
    const options = [...form.querySelectorAll<HTMLOptionElement>('select[name="where"] option')].map((o) => o.textContent);
    expect(options).toEqual(['잘 모르겠습니다', ...TRACKS.filter(isChallengeTrack).map((t) => t.name.ko), '기록 도전·랭킹', '친구와 레이스', '로그인·계정', '게임 메뉴·설정', '이 페이지', '부적절한 닉네임', '기타']);
  });

  it('랭킹에서 본 부적절한 닉네임도 여기로 알린다 — 고르는 칸의 물음이 자리(어디에서)만 묻지 않는다', () => {
    expect(form.querySelector(`label[for="${input('where').id}"]`)!.textContent).toBe('무엇에 관한 제보인가요?');
  });

  it('칸마다 이름표가 이어져 있다', () => {
    for (const name of ['message', 'where', 'email']) expect(form.querySelector(`label[for="${input(name).id}"]`), name).not.toBeNull();
  });

  it('긴 글을 말없이 자르지 않는다(넘치면 보낼 때 알린다)', () => {
    expect(input('message').hasAttribute('maxlength')).toBe(false);
  });

  it('창의 말은 모두 「-습니다」체다(로그인 창과 같다 — 사용자 결정 2026-12-25)', () => {
    expect(dialog.textContent).not.toMatch(/(어요|아요|해요|써요|워요|게요|려요|돼요)[.…)\s]/);
  });

  it('예시는 그대로 따라 쓸 본보기다: 「-습니다」체 두 문장으로 무엇을 하다 어떻게 됐는지와 언제인지까지(사용자 결정 2026-12-25)', () => {
    const lines = input('message').placeholder.split('\n');
    expect(lines).toHaveLength(2);
    for (const line of lines) expect(line).toMatch(/^예: [^.]{15,}니다\. [^.]{5,}니다\.$/);
  });

  it('접수 전 안내가 첫 칸보다 앞에 있다(다 쓰고 나서야 알지 않게)', () => {
    const closed = form.querySelector('[data-bug-closed]')!;
    expect(closed.compareDocumentPosition(form.querySelector('.bug__field')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

describe('버그 제보 — 보내기(보내는 곳은 Formspree 같은 폼 접수 주소)', () => {
  it('보내는 곳이 없으면 닫힌 채로 둔다: 보내기는 꺼져 있고, 눌러도 아무 데도 보내지 않는다', async () => {
    const post = vi.fn();
    mountBugForm(dialog, '', post);
    expect(send().disabled).toBe(true);
    expect(form.dataset.open).toBeUndefined();
    write('message', BUG);
    submit();
    await settle();
    expect(post).not.toHaveBeenCalled();
  });

  it('보내는 곳이 있으면 연다: 보내기가 켜지고 접수 전 안내는 숨는다(data-open)', () => {
    mountBugForm(dialog, ENDPOINT, vi.fn());
    expect(send().disabled).toBe(false);
    expect(form.dataset.open).toBe('1');
  });

  it('그 주소로 폼 데이터를 POST로 보낸다(JSON 답을 달라고 묻는다). 봇 거르기 칸은 싣지 않는다', async () => {
    const post = vi.fn(async () => answer(true));
    mountBugForm(dialog, ENDPOINT, post);
    write('message', BUG);
    write('email', 'me@example.com');
    submit();
    await settle();
    expect(post).toHaveBeenCalledTimes(1);
    const [url, init] = post.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(ENDPOINT);
    expect(init.method).toBe('POST');
    expect((init.headers as Record<string, string>).Accept).toBe('application/json');
    const body = init.body as FormData;
    expect(body.get('message')).toBe(BUG);
    expect(body.get('email')).toBe('me@example.com');
    expect(body.has('_gotcha')).toBe(false);
    // 받은 메일 제목을 고정한다(Formspree의 subject 칸 — 없으면 「New submission from …」으로 와 다른 메일과 섞인다).
    expect(body.get('subject')).toBe('ALL OUT GT 버그 제보');
  });

  it('첨부한다고 알린 브라우저 종류와 실제로 보내는 값이 같고, 두 번째 제보에도 제목과 함께 실린다', async () => {
    const post = vi.fn(async () => answer(true));
    mountBugForm(dialog, ENDPOINT, post);
    const shown = form.querySelector('[data-bug-browser]')!.textContent;
    expect(shown).not.toBe('');
    for (let i = 0; i < 2; i++) {
      write('message', BUG);
      submit();
      await settle();
      dialog.close();
      dialog.showModal();
    }
    expect(post).toHaveBeenCalledTimes(2);
    for (const call of post.mock.calls as unknown as [string, RequestInit][]) {
      expect((call[1].body as FormData).get('browser')).toBe(shown);
      expect((call[1].body as FormData).get('subject')).toBe('ALL OUT GT 버그 제보');
    }
  });

  it('짧아도 보낸다', async () => {
    const post = vi.fn(async () => answer(true));
    mountBugForm(dialog, ENDPOINT, post);
    write('message', '로그인이 안 됨');
    submit();
    await settle();
    expect(post).toHaveBeenCalledTimes(1);
  });

  it('고칠 것이 있으면 보내지 않고 그 칸 아래에 말한다', async () => {
    const post = vi.fn();
    mountBugForm(dialog, ENDPOINT, post);
    write('message', '   ');
    submit();
    await settle();
    expect(post).not.toHaveBeenCalled();
    expect(hint('message')?.textContent).toBe('어떤 문제를 겪으셨는지 적어 주세요.');
  });

  it('보내는 동안: 단추는 끄지 않고(초점이 떨어지지 않게) 진행을 알리며, 두 번 보내지 않고, 칸은 잠근다(덧쓴 글이 사라지지 않게)', async () => {
    let finish: (r: Response) => void = () => {};
    const post = vi.fn(() => new Promise<Response>((r) => (finish = r)));
    mountBugForm(dialog, ENDPOINT, post);
    write('message', BUG);
    send().focus();
    submit();
    await settle();
    expect(send().disabled).toBe(false);
    expect(document.activeElement).toBe(send());
    expect(send().getAttribute('aria-busy')).toBe('true');
    expect(send().classList.contains('is-busy')).toBe(true);
    expect(send().textContent).toBe('보내는 중');
    expect(input('message').readOnly).toBe(true);
    expect(input('email').readOnly).toBe(true);
    submit();
    await settle();
    expect(post).toHaveBeenCalledTimes(1);
    finish(answer(false));
    await settle();
    expect(send().getAttribute('aria-busy')).toBe('false');
    expect(send().classList.contains('is-busy')).toBe(false);
    expect(send().textContent).toBe('보내기');
    expect(input('message').readOnly).toBe(false);
  });

  for (const [what, post] of [
    ['접수처가 거절하면', async (): Promise<Response> => answer(false)],
    ['연결이 끊기면', async (): Promise<Response> => Promise.reject(new TypeError('Failed to fetch'))],
    ['답이 오지 않으면(기다리는 때를 넘기면)', (_u: unknown, i?: RequestInit): Promise<Response> => new Promise((_, no) => i?.signal?.addEventListener('abort', () => no(new Error('abort'))))],
  ] as const) {
    it(`${what} 다시 시도하라고 말하고, 쓴 글과 초점은 그대로 둔다`, async () => {
      mountBugForm(dialog, ENDPOINT, post as typeof fetch, { waitMs: 5 });
      write('message', BUG);
      send().focus();
      submit();
      await new Promise((r) => setTimeout(r, 20));
      await settle();
      expect(status().textContent).toBe(FAILED);
      expect(input('message').value).toBe(BUG);
      expect(document.activeElement).toBe(send());
      expect(done().hidden).toBe(true);
    });
  }

  it('다시 보내기 시작하면 지난 실패 안내를 지운다', async () => {
    let ok = false;
    mountBugForm(dialog, ENDPOINT, vi.fn(async () => answer(ok)));
    write('message', BUG);
    submit();
    await settle();
    expect(status().textContent).toBe(FAILED);
    ok = true;
    submit();
    expect(status().textContent).toBe('');
  });

  it('숨은 덫 칸이 차 있으면 보내지 않고, 접수됐다고 거짓으로 말하지도 않는다. 칸을 비워 두어 사람이면 다시 눌러 보낼 수 있다', async () => {
    const post = vi.fn(async () => answer(true));
    mountBugForm(dialog, ENDPOINT, post);
    write('message', BUG);
    write('_gotcha', '자동 채움');
    submit();
    await settle();
    expect(post).not.toHaveBeenCalled();
    expect(done().hidden).toBe(true);
    expect(status().textContent).toBe(FAILED);
    expect(input('message').value).toBe(BUG);
    submit();
    await settle();
    expect(post).toHaveBeenCalledTimes(1);
  });
});

describe('버그 제보 — 보내는 중에 창을 닫으면', () => {
  /** 보내기를 누르고 창을 닫은 뒤, 답이 늦게 온다. */
  const late = async (ok: boolean): Promise<{ post: ReturnType<typeof vi.fn>; toast: ReturnType<typeof vi.fn> }> => {
    let finish: (r: Response) => void = () => {};
    const post = vi.fn(() => new Promise<Response>((r) => (finish = r)));
    const toast = vi.fn();
    mountBugForm(dialog, ENDPOINT, post, { toast });
    write('message', BUG);
    submit();
    dialog.close();
    // 다시 열어 눌러도 두 번 보내지 않는다
    dialog.showModal();
    submit();
    dialog.close();
    finish(answer(ok));
    await settle();
    return { post, toast };
  };

  it('늦게 접수되면 페이지에 한 줄 알리고, 다시 열면 빈 폼이다', async () => {
    const { post, toast } = await late(true);
    expect(post).toHaveBeenCalledTimes(1);
    expect(toast).toHaveBeenCalledExactlyOnceWith('제보가 접수되었습니다. 알려 주셔서 감사합니다.');
    dialog.showModal();
    expect(form.hidden).toBe(false);
    expect(input('message').value).toBe('');
  });

  it('늦게 실패하면 페이지에 한 줄 알리고, 다시 열면 쓴 글과 까닭이 남아 있다', async () => {
    const { post, toast } = await late(false);
    expect(post).toHaveBeenCalledTimes(1);
    expect(toast).toHaveBeenCalledExactlyOnceWith('제보를 보내지 못했습니다. 쓰신 글은 그대로 남아 있습니다.');
    dialog.showModal();
    expect(input('message').value).toBe(BUG);
    expect(status().textContent).toBe(FAILED);
  });
});

describe('버그 제보 — 접수된 뒤', () => {
  const report = async (email = ''): Promise<void> => {
    mountBugForm(dialog, ENDPOINT, vi.fn(async () => answer(true)));
    write('message', BUG);
    write('email', email);
    submit();
    await settle();
  };

  it('폼 자리가 접수 안내로 바뀌고 제목이 초점을 받는다(창 이름·설명도 그 말)', async () => {
    await report();
    expect(form.hidden).toBe(true);
    expect(done().hidden).toBe(false);
    expect(title().textContent).toBe('제보가 접수되었습니다');
    expect(title().classList.contains('is-done')).toBe(true);
    expect(document.activeElement).toBe(title());
    expect(document.getElementById(title().getAttribute('aria-describedby')!)?.textContent).toBe('알려 주셔서 감사합니다.');
  });

  it('이메일을 적었으면 그 주소로 연락할 수 있다고 한 문장 더(답장을 약속하지 않는다)', async () => {
    await report('me@example.com');
    expect(done().querySelector('[data-bug-thanks]')!.textContent).toBe('알려 주셔서 감사합니다.\n더 확인할 내용이 있으면 이메일(me@example.com)로 연락드리겠습니다.');
  });

  it('닫았다 다시 열면 빈 폼이다', async () => {
    await report('me@example.com');
    dialog.close();
    dialog.showModal();
    expect(form.hidden).toBe(false);
    expect(done().hidden).toBe(true);
    expect(title().textContent).toBe('버그 제보');
    expect(title().classList.contains('is-done')).toBe(false);
    expect(title().hasAttribute('aria-describedby')).toBe(false);
    expect(input('message').value).toBe('');
    expect(input('email').value).toBe('');
  });

  it('접수 안내는 바깥을 눌러도 닫히지 않는다(창이 줄어 「보내기」를 한 번 더 누른 자리가 바깥이 된다)', async () => {
    const bug = mountBugForm(dialog, ENDPOINT, vi.fn(async () => answer(true)));
    expect(bug.dismissable()).toBe(true);
    write('message', BUG);
    submit();
    await settle();
    expect(bug.dismissable()).toBe(false);
  });

  it('이메일만 적었거나 보내는 중이어도 바깥 누르기로 닫히지 않는다', async () => {
    const bug = mountBugForm(dialog, ENDPOINT, vi.fn(() => new Promise<Response>(() => {})));
    write('email', 'me@');
    expect(bug.dismissable()).toBe(false);
    write('email', '');
    write('message', BUG);
    submit();
    write('message', '');
    expect(bug.dismissable()).toBe(false);
  });

  it('쓰던 중이나 실패한 뒤에 닫으면 쓴 글은 두고 실패 안내만 지운다', async () => {
    mountBugForm(dialog, ENDPOINT, vi.fn(async () => answer(false)));
    write('message', BUG);
    submit();
    await settle();
    dialog.close();
    dialog.showModal();
    expect(input('message').value).toBe(BUG);
    expect(status().textContent).toBe('');
  });
});

describe('버그 제보 — 창', () => {
  const mount = (finePointer = true): void => {
    dialog.close();
    vi.spyOn(window, 'matchMedia').mockImplementation((q) => ({ matches: finePointer, media: q }) as MediaQueryList);
    mountInfo();
    document.querySelector<HTMLElement>('[data-info-open]')!.click();
  };
  const press = (down: EventTarget, up: EventTarget = down): void => {
    down.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    up.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  };

  it('마우스가 있는 PC면 열자마자 글 칸에 초점, 휴대폰이면 제목에(자판이 창을 가리지 않게)', () => {
    mount();
    expect(document.activeElement).toBe(input('message'));
    dialog.close();
    mount(false);
    expect(document.activeElement).toBe(title());
  });

  it('바깥을 누르면 닫히지만, 쓰던 글이 있으면 닫히지 않는다', () => {
    mount();
    write('message', '로');
    press(dialog);
    expect(dialog.open).toBe(true);
    write('message', '');
    press(dialog);
    expect(dialog.open).toBe(false);
  });

  it('창 안에서 누르기 시작해 바깥에서 놓으면 닫히지 않는다(글을 끌어 고르다가)', () => {
    mount();
    press(input('message'), dialog);
    expect(dialog.open).toBe(true);
  });

  it('제보 창에 쓰던 글이 있어도 다른 안내 창은 바깥을 누르면 닫힌다', () => {
    document.body.insertAdjacentHTML('beforeend', '<a href="#info-log" data-info-open="log">소식</a><dialog id="info-log" data-info="log"><button data-info-close>닫기</button></dialog>');
    mount();
    write('message', BUG);
    dialog.close();
    document.querySelector<HTMLElement>('[data-info-open="log"]')!.click();
    const log = document.querySelector<HTMLDialogElement>('#info-log')!;
    expect(log.open).toBe(true);
    press(log);
    expect(log.open).toBe(false);
  });

  it('제보 창 위에 처리방침을 열었다 닫으면 초점은 그 링크로, 제보 창까지 닫으면 처음 연 링크로 돌아가고 적던 글은 그대로다', () => {
    document.body.insertAdjacentHTML('beforeend', '<dialog id="info-privacy" data-info="privacy"><button data-info-close>닫기</button></dialog>');
    mount();
    const opener = document.querySelector<HTMLElement>('body > [data-info-open="bug"]')!;
    const link = dialog.querySelector<HTMLElement>('[data-info-open="privacy"]')!;
    const policy = document.querySelector<HTMLDialogElement>('#info-privacy')!;
    write('message', BUG);
    link.click();
    expect([policy.open, dialog.open]).toEqual([true, true]);
    policy.close();
    expect([document.activeElement, dialog.open, input('message').value]).toEqual([link, true, BUG]);
    dialog.close();
    expect(document.activeElement).toBe(opener);
  });

  it('× 단추와 접수 안내의 「닫기」가 모두 닫는다', () => {
    mount();
    const close = [...dialog.querySelectorAll<HTMLElement>('[data-info-close]')];
    expect(close).toHaveLength(2);
    for (const b of close) {
      if (!dialog.open) document.querySelector<HTMLElement>('[data-info-open]')!.click();
      b.click();
      expect(dialog.open).toBe(false);
    }
  });
});
