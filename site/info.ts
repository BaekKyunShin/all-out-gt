/**
 * 사이트 안 안내 창: 소식(지난 소식 모두 보기) · 에셋 출처·라이선스 · 버그 제보.
 * 저장소로 내보내지 않고 같은 페이지의 <dialog>로 연다.
 * - 여는 링크는 `#info-…` 주소라 스크립트가 없어도 그 자리로 가서 펼쳐진다(site.css :target).
 * - showModal()이 뒤쪽을 막고 Esc로 닫힌다. 닫히면 연 버튼으로 초점을 돌려준다.
 *
 * 버그 제보 보내는 곳은 빌드 설정 VITE_BUG_FORM_ENDPOINT(폼 데이터를 POST로 받는 https 주소 — 지금은 Formspree 폼, 값은 .env.production).
 * 비어 있으면 보내기 버튼이 꺼진 채로 「제보 접수는 곧 열려요」만 보이고, 아무 데도 보내지 않는다.
 */

export interface BugDraft {
  message: string;
  email: string;
  trap: string;
}

/** 보내기 전 확인. 문제가 없으면 null, 있으면 고칠 칸과 안내 문구. 덫 칸이 차 있으면 'bot'. */
export function checkBug(d: BugDraft): { field: 'message' | 'email'; text: string } | 'bot' | null {
  if (d.trap.trim() !== '') return 'bot';
  const msg = d.message.trim();
  if (msg.length < 10) return { field: 'message', text: '어떤 문제였는지 10자 이상 적어 주세요.' };
  if (msg.length > 2000) return { field: 'message', text: '2000자 안으로 줄여 주세요.' };
  const email = d.email.trim();
  if (email !== '' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return { field: 'email', text: '이메일 주소를 다시 확인해 주세요. 비워 둬도 괜찮아요.' };
  }
  return null;
}

/** 보내는 곳 주소: https만 받는다. 아니면 빈 값(보내지 않음). */
export function bugEndpoint(raw: string | undefined): string {
  const v = (raw ?? '').trim();
  return /^https:\/\/[^\s]+$/.test(v) ? v : '';
}

export function mountInfo(): void {
  const dialogs = [...document.querySelectorAll<HTMLDialogElement>('dialog[data-info]')];
  if (dialogs.length === 0) return;
  let opener: HTMLElement | null = null;

  const open = (key: string, from: HTMLElement | null): void => {
    const d = dialogs.find((x) => x.dataset.info === key);
    if (!d || d.open) return;
    opener = from;
    d.showModal();
    d.scrollTop = 0;
  };

  document.addEventListener('click', (e) => {
    const a = (e.target as Element | null)?.closest<HTMLElement>('[data-info-open]');
    if (!a) return;
    e.preventDefault();
    // 부드러운 스크롤(Lenis, window에서 듣는다)은 막은 클릭도 # 링크면 「페이지 안 이동」으로 받아 뒤 페이지를 창 쪽으로 옮긴다 → 거기까지 보내지 않는다
    e.stopPropagation();
    open(a.dataset.infoOpen ?? '', a);
  });

  for (const d of dialogs) {
    d.addEventListener('click', (e) => {
      if (e.target === d) d.close(); // 바깥(배경)을 누르면 닫기
    });
    d.querySelector('[data-info-close]')?.addEventListener('click', () => d.close());
    d.addEventListener('close', () => {
      if (location.hash === `#${d.id}`) history.replaceState(null, '', location.pathname + location.search);
      opener?.focus({ preventScroll: true });
      opener = null;
    });
  }

  // 주소에 #info-…가 붙어 오면 그 창을 바로 연다.
  const fromHash = dialogs.find((d) => location.hash === `#${d.id}`);
  if (fromHash) open(fromHash.dataset.info ?? '', null);

  const bug = document.querySelector<HTMLFormElement>('[data-bug-form]');
  if (bug) mountBugForm(bug, bugEndpoint(import.meta.env.VITE_BUG_FORM_ENDPOINT as string | undefined));
}

/**
 * 고칠 것을 그 칸 바로 아래 한 줄에 보인다(로그인 창 문법 — 주의 노랑): 안내 줄이 있으면 그 줄을 바꾸고(원래 글은 data-idle에), 없으면 만든다.
 * 칸에는 aria-invalid(노랑 테두리 — 포커스가 떠나면 보인다)와 그 줄을 가리키는 aria-describedby를 단다. 보낼 때 그 칸에 포커스를 준다.
 */
export function showFieldProblem(form: HTMLFormElement, name: string, text: string): void {
  const input = form.querySelector<HTMLElement>(`[name="${name}"]`);
  const field = input?.closest('.bug__field');
  if (!input || !field) return;
  let hint = field.querySelector<HTMLElement>('.bug__hint');
  if (!hint) {
    hint = document.createElement('span');
    hint.className = 'bug__hint';
    hint.dataset.idle = '';
    input.after(hint);
  }
  if (hint.dataset.idle === undefined) hint.dataset.idle = hint.textContent ?? '';
  hint.id ||= `bug-hint-${name}`;
  hint.textContent = text;
  hint.dataset.tone = 'bad';
  input.setAttribute('aria-invalid', 'true');
  input.setAttribute('aria-describedby', hint.id);
}

/** 고치기 시작했다: 원래 안내로 돌린다(없던 줄은 비운다). */
export function clearFieldProblem(input: HTMLElement): void {
  if (!input.hasAttribute('aria-invalid')) return;
  input.removeAttribute('aria-invalid');
  const hint = document.getElementById(input.getAttribute('aria-describedby') ?? '');
  if (!hint || hint.dataset.idle === undefined) return;
  hint.textContent = hint.dataset.idle;
  delete hint.dataset.idle;
  delete hint.dataset.tone;
}

/**
 * 버그 제보 폼을 붙인다. endpoint가 빈 값이면 닫힌 채(보내기 꺼짐 · 「곧 열려요」)로 두고 아무 데도 보내지 않는다.
 * post는 시험에서 바꿔 끼우는 보내기(기본 fetch).
 */
export function mountBugForm(form: HTMLFormElement, endpoint: string, post: typeof fetch = (u, i) => fetch(u, i)): void {
  const ua = form.querySelector<HTMLInputElement>('[data-bug-ua]');
  const status = form.querySelector<HTMLElement>('[data-bug-status]');
  const send = form.querySelector<HTMLButtonElement>('[data-bug-send]');

  if (ua && ua.value === '') ua.value = navigator.userAgent.slice(0, 400);
  form.querySelector('[data-bug-ua-clear]')?.addEventListener('click', () => {
    if (!ua) return;
    ua.value = '';
    ua.focus();
  });

  const say = (text: string, tone: 'ok' | 'error' = 'ok'): void => {
    if (!status) return;
    status.textContent = text;
    status.dataset.tone = tone;
  };

  if (endpoint && send) {
    send.disabled = false;
    form.dataset.open = '1';
  }
  form.addEventListener('input', (e) => {
    if (e.target instanceof HTMLElement) clearFieldProblem(e.target);
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!endpoint || !send || send.disabled) return; // 접수 전이거나 보내는 중: 어디에도 보내지 않는다
    const data = new FormData(form);
    const field = (name: string): string => String(data.get(name) ?? '');
    for (const el of form.querySelectorAll<HTMLElement>('[aria-invalid]')) clearFieldProblem(el);
    const problem = checkBug({ message: field('message'), email: field('email'), trap: field('_gotcha') });
    if (problem === 'bot') {
      say('보냈어요. 알려 주셔서 고마워요.');
      form.reset();
      return;
    }
    if (problem) {
      say('');
      showFieldProblem(form, problem.field, problem.text);
      form.querySelector<HTMLElement>(`[name="${problem.field}"]`)?.focus();
      return;
    }
    data.delete('_gotcha');
    send.disabled = true;
    send.classList.add('is-busy'); // 단추 바닥의 진행 막대(로그인 창과 같다)
    say('보내는 중이에요…');
    try {
      const res = await post(endpoint, { method: 'POST', body: data, headers: { Accept: 'application/json' } });
      if (!res.ok) throw new Error(String(res.status));
      form.reset();
      if (ua) ua.value = navigator.userAgent.slice(0, 400);
      say('보냈어요. 알려 주셔서 고마워요.');
    } catch {
      say('보내지 못했어요. 잠시 뒤에 다시 눌러 주세요.', 'error');
    } finally {
      send.disabled = false;
      send.classList.remove('is-busy');
    }
  });
}
