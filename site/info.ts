/**
 * 사이트 안 안내 창: 소식(지난 소식 모두 보기) · 에셋 출처·라이선스 · 개인정보 처리방침 · 버그 제보.
 * 저장소로 내보내지 않고 같은 페이지의 <dialog>로 연다.
 * - 여는 링크는 `#info-…` 주소라 스크립트가 없어도 그 자리로 가서 펼쳐진다(site.css :target).
 * - showModal()이 뒤쪽을 막고 Esc로 닫힌다. 닫히면 연 버튼으로 초점을 돌려준다(창 위에 창을 열 수 있어 — 제보 · 로그인 창에서 처리방침 — 창마다 따로 기억한다).
 *
 * 버그 제보 보내는 곳은 빌드 설정 VITE_BUG_FORM_ENDPOINT(폼 데이터를 POST로 받는 https 주소 — 지금은 Formspree 폼, 값은 .env.production).
 * 비어 있으면 보내기 버튼이 꺼진 채로 접수를 준비한다는 말만 보이고, 아무 데도 보내지 않는다.
 * 이 창의 말은 「-습니다」체다(로그인 창과 같다 — 사용자 결정 2026-12-25. 페이지 본문은 「-해요」체).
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
  // 최소 글자 수는 두지 않는다: 10자였을 때 「로그인이 안 돼요」(9자)가 막혔다
  if (msg === '') return { field: 'message', text: '어떤 문제를 겪으셨는지 적어 주세요.' };
  if (msg.length > 2000) return { field: 'message', text: '2,000자까지 적을 수 있습니다.' };
  const email = d.email.trim();
  if (email !== '' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return { field: 'email', text: '이메일 주소를 다시 확인해 주세요. 비워 두셔도 됩니다.' };
  }
  return null;
}

/** 보내는 곳 주소: https만 받는다. 아니면 빈 값(보내지 않음). */
export function bugEndpoint(raw: string | undefined): string {
  const v = (raw ?? '').trim();
  return /^https:\/\/[^\s]+$/.test(v) ? v : '';
}

/** 앞에 있는 것부터 본다: 크롬 계열은 모두 Chrome을, 거의 모두가 Safari를 함께 적는다. */
const BROWSERS: readonly (readonly [RegExp, string])[] = [
  [/Edg(?:A|iOS)?\/(\d+)/, 'Edge'],
  [/OPR\/(\d+)/, 'Opera'],
  [/Whale\/(\d+)/, 'Whale'],
  [/SamsungBrowser\/(\d+)/, '삼성 인터넷'],
  [/(?:Firefox|FxiOS)\/(\d+)/, 'Firefox'],
  [/(?:Chrome|CriOS)\/(\d+)/, 'Chrome'],
  [/Version\/(\d+).*Safari/, 'Safari'],
];
const SYSTEMS: readonly (readonly [RegExp, string])[] = [
  [/Windows/, 'Windows'],
  [/iPhone/, 'iPhone'],
  [/iPad/, 'iPad'],
  [/Android/, 'Android'],
  [/CrOS/, 'ChromeOS'],
  [/Mac OS X/, 'macOS'],
  [/Linux/, 'Linux'],
];

/** 제보에 첨부하는 브라우저 종류: 「Chrome 143 · Windows」. 긴 원문(User-Agent)은 읽는 사람에게 암호 같고, 크롬이 일부러 뭉뚱그려 더 알려 주는 것도 적다. */
export function browserLabel(ua: string): string {
  let browser = '';
  for (const [re, name] of BROWSERS) {
    const m = re.exec(ua);
    if (!m) continue;
    browser = `${name} ${m[1]}`;
    break;
  }
  const system = SYSTEMS.find(([re]) => re.test(ua))?.[1] ?? '';
  return [browser, system].filter(Boolean).join(' · ') || '알 수 없음';
}

/** toast: 창이 닫힌 사이에 제보 결과가 오면 페이지에 한 줄 알린다. */
export function mountInfo(toast: (text: string) => void = () => {}): void {
  const dialogs = [...document.querySelectorAll<HTMLDialogElement>('dialog[data-info]')];
  if (dialogs.length === 0) return;
  const openers = new Map<HTMLDialogElement, HTMLElement | null>();
  const sheet = dialogs.find((d) => d.dataset.info === 'bug');
  const bug = sheet && mountBugForm(sheet, bugEndpoint(import.meta.env.VITE_BUG_FORM_ENDPOINT as string | undefined), undefined, { toast });

  const open = (key: string, from: HTMLElement | null): void => {
    const d = dialogs.find((x) => x.dataset.info === key);
    if (!d || d.open) return;
    openers.set(d, from);
    d.showModal();
    d.scrollTop = 0;
    if (d === sheet) bug?.focusFirst();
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
    // 바깥(배경)에서 누르기 시작했을 때만 닫는다: 창 안의 글을 끌어 고르다 바깥에서 놓아도 click은 창(d)으로 온다
    let downOnBackdrop = false;
    d.addEventListener('pointerdown', (e) => {
      downOnBackdrop = e.target === d;
    });
    d.addEventListener('click', (e) => {
      if (e.target === d && downOnBackdrop && (d !== sheet || bug?.dismissable())) d.close();
      downOnBackdrop = false;
    });
    for (const b of d.querySelectorAll('[data-info-close]')) b.addEventListener('click', () => d.close());
    d.addEventListener('close', () => {
      if (location.hash === `#${d.id}`) history.replaceState(null, '', location.pathname + location.search);
      openers.get(d)?.focus({ preventScroll: true });
      openers.delete(d);
    });
  }

  // 주소에 #info-…가 붙어 오면 그 창을 바로 연다.
  const fromHash = dialogs.find((d) => location.hash === `#${d.id}`);
  if (fromHash) {
    open(fromHash.dataset.info ?? '', null);
    // 연 직후 브라우저가 # 자리(창 자체)로 초점을 옮긴다 → 다음 프레임에 한 번 더 글 칸으로
    if (fromHash === sheet) requestAnimationFrame(() => sheet.open && bug?.focusFirst());
  }
}

/**
 * 고칠 것을 그 칸 바로 아래 한 줄에 보인다(로그인 창 문법 — 주의 노랑). 줄은 처음 필요할 때 만든다(이름표 밖 — 안에 두면 칸 이름에 섞여 두 번 읽힌다).
 * 칸에는 aria-invalid(노랑 테두리 — 포커스가 떠나면 보인다)와 그 줄을 가리키는 aria-describedby를 단다. 보낼 때 그 칸에 포커스를 준다.
 */
export function showFieldProblem(form: HTMLFormElement, name: string, text: string): void {
  const input = form.querySelector<HTMLElement>(`[name="${name}"]`);
  if (!input) return;
  const id = `bug-hint-${name}`;
  let hint = document.getElementById(id);
  if (!hint) {
    hint = document.createElement('p');
    hint.className = 'bug__hint';
    hint.id = id;
    input.after(hint);
  }
  hint.textContent = text;
  hint.dataset.tone = 'bad';
  input.setAttribute('aria-invalid', 'true');
  input.setAttribute('aria-describedby', id);
}

/** 고치기 시작했다: 줄을 비운다. */
export function clearFieldProblem(input: HTMLElement): void {
  if (!input.hasAttribute('aria-invalid')) return;
  input.removeAttribute('aria-invalid');
  const hint = document.getElementById(input.getAttribute('aria-describedby') ?? '');
  if (!hint) return;
  hint.textContent = '';
  delete hint.dataset.tone;
}

/** 답을 기다리는 시간. 넘기면 보내지 못한 것으로 친다(「보내는 중」에 갇히지 않게). */
const SEND_WAIT_MS = 15_000;
const TITLE = '버그 제보';
const TITLE_DONE = '제보가 접수되었습니다';
const SEND = '보내기';
const SENDING = '보내는 중';
const FAILED = '보내지 못했습니다. 잠시 뒤 다시 시도해 주세요.';
const THANKS = '알려 주셔서 감사합니다.';

export interface BugForm {
  /** 창을 연 직후의 초점: 마우스가 있는 PC는 글 칸, 휴대폰은 제목(자판이 올라와 창을 가리지 않게). */
  focusFirst(): void;
  /** 바깥을 눌러 닫아도 되나: 적은 것이 없는 폼일 때만. 접수 안내도 아니다 — 창이 줄어 「보내기」를 두 번 누르면 둘째가 바깥이 된다. */
  dismissable(): boolean;
}

/**
 * 버그 제보 창을 붙인다. endpoint가 빈 값이면 닫힌 채(보내기 꺼짐 · 접수 준비 안내)로 두고 아무 데도 보내지 않는다.
 * 접수되면 같은 창에서 폼 자리가 접수 안내로 바뀌고, 닫았다 열면 빈 폼이다. 보내는 중에 닫았으면 결과를 toast로 알린다. post · waitMs는 시험에서 바꿔 끼운다.
 */
export function mountBugForm(
  dialog: HTMLDialogElement,
  endpoint: string,
  post: typeof fetch = (u, i) => fetch(u, i),
  { waitMs = SEND_WAIT_MS, toast = () => {} }: { waitMs?: number; toast?: (text: string) => void } = {},
): BugForm {
  const q = <T extends HTMLElement>(sel: string): T => dialog.querySelector<T>(sel)!;
  const form = q<HTMLFormElement>('[data-bug-form]');
  const title = q('[data-bug-title]');
  const done = q('[data-bug-done]');
  const thanks = q('[data-bug-thanks]');
  const status = q('[data-bug-status]');
  const send = q<HTMLButtonElement>('[data-bug-send]');
  const message = q<HTMLTextAreaElement>('[name="message"]');
  const email = q<HTMLInputElement>('[name="email"]');
  const trap = q<HTMLInputElement>('[name="_gotcha"]');
  let busy = false;

  const browser = browserLabel(navigator.userAgent);
  q('[data-bug-browser]').textContent = browser;
  q<HTMLInputElement>('[data-bug-browser-value]').value = browser;

  if (endpoint) {
    send.disabled = false;
    form.dataset.open = '1';
  }

  /** 보내는 동안: 단추를 끄지 않는다(꺼진 단추에서는 초점이 떨어진다 — 두 번 보내기는 busy가 막는다). 글 칸은 잠가 덧쓴 글이 접수 뒤 말없이 사라지지 않게. */
  const setBusy = (on: boolean): void => {
    busy = on;
    send.classList.toggle('is-busy', on); // 단추 바닥의 진행 막대(로그인 창과 같다)
    send.setAttribute('aria-busy', String(on));
    send.textContent = on ? SENDING : SEND;
    message.readOnly = on;
    email.readOnly = on;
  };

  const showDone = (to: string): void => {
    form.hidden = true;
    done.hidden = false;
    title.textContent = TITLE_DONE;
    title.classList.add('is-done');
    title.setAttribute('aria-describedby', thanks.id);
    thanks.textContent = `${THANKS}${to ? `\n더 확인할 내용이 있으면 이메일(${to})로 연락드리겠습니다.` : ''}`;
    dialog.scrollTop = 0;
    title.focus({ preventScroll: true });
  };

  dialog.addEventListener('close', () => {
    status.textContent = '';
    if (done.hidden) return;
    done.hidden = true;
    form.hidden = false;
    title.textContent = TITLE;
    title.classList.remove('is-done');
    title.removeAttribute('aria-describedby');
  });

  form.addEventListener('input', (e) => {
    if (e.target instanceof HTMLElement) clearFieldProblem(e.target);
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!endpoint || busy) return; // 접수 전이거나 보내는 중: 어디에도 보내지 않는다
    status.textContent = '';
    for (const el of form.querySelectorAll<HTMLElement>('[aria-invalid]')) clearFieldProblem(el);
    const problem = checkBug({ message: message.value, email: email.value, trap: trap.value });
    if (problem === 'bot') {
      // 봇이거나 자동 채움이 숨은 칸까지 채웠다: 보내지 않았으니 접수됐다고 하지 않는다. 칸을 비워 사람이면 다시 눌러 보낼 수 있게.
      trap.value = '';
      status.textContent = FAILED;
      return;
    }
    if (problem) {
      showFieldProblem(form, problem.field, problem.text);
      form.querySelector<HTMLElement>(`[name="${problem.field}"]`)?.focus();
      return;
    }
    const data = new FormData(form);
    data.delete('_gotcha');
    setBusy(true);
    const wait = new AbortController();
    const timer = setTimeout(() => wait.abort(), waitMs);
    let ok = false;
    try {
      ok = (await post(endpoint, { method: 'POST', body: data, headers: { Accept: 'application/json' }, signal: wait.signal })).ok;
    } catch {
      // 연결이 끊겼거나 답이 오지 않는다 — 아래에서 거절과 같이 알린다
    }
    clearTimeout(timer);
    setBusy(false);
    const to = email.value.trim();
    if (ok) form.reset();
    else status.textContent = FAILED; // 창이 닫혀 있어도 적어 둔다 — 다시 열면 쓴 글과 함께 보인다
    if (!dialog.open) toast(ok ? `${TITLE_DONE}. ${THANKS}` : '제보를 보내지 못했습니다. 쓰신 글은 그대로 남아 있습니다.');
    else if (ok) showDone(to);
    else send.scrollIntoView?.({ block: 'nearest' }); // 안내 한 줄이 생기면 낮은 화면에서 단추가 창 밖으로 밀린다
  });

  return {
    focusFirst() {
      if (!form.hidden && matchMedia('(hover: hover) and (pointer: fine)').matches) message.focus();
      else title.focus();
    },
    dismissable: () => !busy && !form.hidden && message.value.trim() === '' && email.value.trim() === '',
  };
}
