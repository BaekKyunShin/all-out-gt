/**
 * 사이트 안 안내 창: 업데이트 기록 · 에셋 출처·라이선스 · 버그 제보.
 * 저장소로 내보내지 않고 같은 페이지의 <dialog>로 연다.
 * - 여는 링크는 `#info-…` 주소라 스크립트가 없어도 그 자리로 가서 펼쳐진다(site.css :target).
 * - showModal()이 뒤쪽을 막고 Esc로 닫힌다. 닫히면 연 버튼으로 초점을 돌려준다.
 *
 * 버그 제보 받는 곳은 빌드 설정 두 가지 중 하나로 정한다(둘 다 있으면 Tally가 먼저).
 * - VITE_TALLY_FORM_ID: Tally 양식 ID(tally.so/r/뒤의 영문·숫자). 창 안에 Tally 양식을 끼워 보여 준다.
 *   스크립트(tally.so/widgets/embed.js)는 창을 처음 열 때 한 번만 불러온다. 숨은 칸 ua·screen에 브라우저 정보와 화면 크기를 넘긴다.
 * - VITE_BUG_FORM_ENDPOINT: Formspree처럼 폼 데이터를 POST로 받는 https 주소. 우리 양식을 그대로 쓴다.
 * 둘 다 비어 있으면 보내기 버튼이 꺼진 채로 「제보 접수는 곧 열려요」만 보이고, 아무 데도 보내지 않는다.
 */

declare global {
  interface Window {
    Tally?: { loadEmbeds: () => void };
  }
}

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

/** Tally 양식 ID: 영문·숫자 3~20자만 받는다. 아니면 빈 값(쓰지 않음). */
export function tallyFormId(raw: string | undefined): string {
  const v = (raw ?? '').trim();
  return /^[A-Za-z0-9]{3,20}$/.test(v) ? v : '';
}

/** 창 안에 끼울 Tally 주소. 숨은 칸 ua(300자까지)·screen을 같은 이름의 주소 값으로 넘긴다. */
export function tallyEmbedUrl(id: string, info: { ua: string; screen: string }): string {
  const q = [
    'alignLeft=1',
    'hideTitle=1',
    'transparentBackground=1',
    'dynamicHeight=1',
    `ua=${encodeURIComponent(info.ua.slice(0, 300))}`,
    `screen=${encodeURIComponent(info.screen)}`,
  ].join('&');
  return `https://tally.so/embed/${id}?${q}`;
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
    d.dispatchEvent(new Event('info:open'));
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

  mountBugForm();

  // 주소에 #info-…가 붙어 오면 그 창을 바로 연다.
  const fromHash = dialogs.find((d) => location.hash === `#${d.id}`);
  if (fromHash) open(fromHash.dataset.info ?? '', null);
}

/** Tally 양식을 창 안에 끼운다. 스크립트는 창을 처음 열 때 한 번만 불러온다. */
function mountTally(form: HTMLFormElement, id: string): void {
  const box = document.querySelector<HTMLElement>('[data-bug-tally]');
  const dialog = form.closest('dialog');
  if (!box || !dialog) return;
  form.hidden = true;
  box.hidden = false;

  const frame = document.createElement('iframe');
  frame.title = '버그 제보 양식';
  frame.loading = 'lazy';
  frame.dataset.tallySrc = tallyEmbedUrl(id, {
    ua: navigator.userAgent,
    screen: `${window.screen.width}x${window.screen.height}`,
  });
  box.prepend(frame);

  const fallback = (): void => {
    if (!frame.src) frame.src = frame.dataset.tallySrc ?? '';
    if (box.querySelector('.bug-tally__alt')) return;
    const p = document.createElement('p');
    p.className = 'bug-tally__alt';
    const a = document.createElement('a');
    a.href = `https://tally.so/r/${id}`;
    a.target = '_blank';
    a.rel = 'noopener';
    a.textContent = '제보 양식 새 창으로 열기';
    p.append('양식이 보이지 않으면 ', a);
    box.append(p);
  };

  let started = false;
  dialog.addEventListener('info:open', () => {
    if (started) return;
    started = true;
    const s = document.createElement('script');
    s.src = 'https://tally.so/widgets/embed.js';
    s.async = true;
    s.onload = (): void => {
      if (window.Tally) window.Tally.loadEmbeds();
      else fallback();
    };
    s.onerror = fallback;
    document.head.append(s);
  });
}

function mountBugForm(): void {
  const form = document.querySelector<HTMLFormElement>('[data-bug-form]');
  if (!form) return;
  const ua = form.querySelector<HTMLInputElement>('[data-bug-ua]');
  const status = form.querySelector<HTMLElement>('[data-bug-status]');
  const send = form.querySelector<HTMLButtonElement>('[data-bug-send]');
  const tally = tallyFormId(import.meta.env.VITE_TALLY_FORM_ID as string | undefined);
  if (tally) {
    mountTally(form, tally);
    return;
  }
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
