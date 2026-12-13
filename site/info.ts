/**
 * 사이트 안 안내 창: 업데이트 기록 · 에셋 출처·라이선스 · 버그 제보.
 * 저장소로 내보내지 않고 같은 페이지의 <dialog>로 연다.
 * - 여는 링크는 `#info-…` 주소라 스크립트가 없어도 그 자리로 가서 펼쳐진다(site.css :target).
 * - showModal()이 뒤쪽을 막고 Esc로 닫힌다. 닫히면 연 버튼으로 초점을 돌려준다.
 *
 * 버그 제보 보내는 곳은 빌드 설정 VITE_BUG_FORM_ENDPOINT(Formspree 폼 주소처럼 폼 데이터를 POST로 받는 https 주소).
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

  mountBugForm();
}

function mountBugForm(): void {
  const form = document.querySelector<HTMLFormElement>('[data-bug-form]');
  if (!form) return;
  const ua = form.querySelector<HTMLInputElement>('[data-bug-ua]');
  const status = form.querySelector<HTMLElement>('[data-bug-status]');
  const send = form.querySelector<HTMLButtonElement>('[data-bug-send]');
  const endpoint = bugEndpoint(import.meta.env.VITE_BUG_FORM_ENDPOINT as string | undefined);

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

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!endpoint || !send) return; // 접수 전: 어디에도 보내지 않는다
    const data = new FormData(form);
    const field = (name: string): string => String(data.get(name) ?? '');
    for (const el of form.querySelectorAll('[aria-invalid]')) el.removeAttribute('aria-invalid');
    const problem = checkBug({ message: field('message'), email: field('email'), trap: field('_gotcha') });
    if (problem === 'bot') {
      say('보냈어요. 알려 주셔서 고마워요.');
      form.reset();
      return;
    }
    if (problem) {
      const input = form.querySelector<HTMLElement>(`[name="${problem.field}"]`);
      input?.setAttribute('aria-invalid', 'true');
      input?.focus();
      say(problem.text, 'error');
      return;
    }
    data.delete('_gotcha');
    send.disabled = true;
    say('보내는 중이에요…');
    try {
      const res = await fetch(endpoint, { method: 'POST', body: data, headers: { Accept: 'application/json' } });
      if (!res.ok) throw new Error(String(res.status));
      form.reset();
      if (ua) ua.value = navigator.userAgent.slice(0, 400);
      say('보냈어요. 알려 주셔서 고마워요.');
    } catch {
      say('보내지 못했어요. 잠시 뒤에 다시 눌러 주세요.', 'error');
    } finally {
      send.disabled = false;
    }
  });
}
