// 포털형 첫 화면 — 정적 HTML(site/index.html) 위에 얹는 작은 동작들. 스크립트가 없어도 모든 버튼은 평범한 링크로 동작한다.
import 'pretendard/dist/web/variable/pretendardvariable-dynamic-subset.css';
import './site.css';
import { mountBanner } from './banner';
import { accountBest, accountLaps, initAuth, initialOf, type Session } from './auth';
import { detectDevice, hasWebGL2 } from './device';
import { mountOnline } from './features';
import { firstCar, withLastCar } from './links';
import { mountMarquee } from './marquee';
import { refreshMotion, scrollToSection, startMotion } from './motion';
import { mountInfo } from './info';
import { prefetchGame, warmGame } from './prefetch';
import { readBestLap, readReturning, type Returning } from './returning';

const root = document.documentElement;
const device = detectDevice();
// 머리의 인라인 스크립트가 이미 정했다. 스크립트 판정과 어긋나지 않게 한 번 더 맞춘다.
root.dataset.platform = device.canPlay ? 'desktop' : 'touch';
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');

// ── 다시 온 사람: 내 기록 카드와 게임 링크(지난번 차) ──
// 게임 링크의 원래 주소. 다시 온 사람에게는 지난번 차를 붙여 적어 둔다(마우스를 올렸을 때 보이는 주소 = 실제로 가는 주소).
const playLinks = [...document.querySelectorAll<HTMLAnchorElement>('a[data-play]')];
for (const a of playLinks) a.dataset.base = a.getAttribute('href') ?? '/play/';
let session: Session | null = null;
let motionOn = false;
let back = applyReturning();

function applyReturning(): Returning | null {
  showBestLap();
  const r = device.canPlay ? readReturning(localStorageOrNull()) : null;
  if (r) root.dataset.returning = '1';
  else delete root.dataset.returning;
  const facts = document.querySelector<HTMLElement>('[data-welcome-facts]');
  facts?.replaceChildren(
    ...(r?.facts ?? []).map(([k, v]) => {
      const row = document.createElement('div');
      const dt = document.createElement('dt');
      const dd = document.createElement('dd');
      dt.textContent = k;
      dd.textContent = v;
      row.append(dt, dd);
      return row;
    }),
  );
  for (const a of playLinks) setPlayHref(a, r?.carId);
  return r;
}

/**
 * 첫 화면 기록 띠의 「내 최고 랩」 칸. 가장 빠른 랩(1:02.847)과 서킷 이름.
 * 로그인 전에는 이 브라우저에 남은 기록, 로그인 후에는 계정 기록. 없으면 HTML에 적힌 「아직 기록이 없어요 / 한 판 달리면 채워져요」.
 */
function showBestLap(): void {
  const time = document.querySelector<HTMLElement>('[data-best-time]');
  const track = document.querySelector<HTMLElement>('[data-best-track]');
  if (!time || !track) return;
  time.dataset.empty ??= time.textContent ?? '';
  track.dataset.empty ??= track.textContent ?? '';
  const best = session ? accountBest(session) : readBestLap(localStorageOrNull());
  time.textContent = best ? best.time : time.dataset.empty;
  time.classList.toggle('strip__value--text', !best);
  track.textContent = best ? best.name : track.dataset.empty;
}

// ── 로그인 상태(화면만, site/auth.ts): 머리띠 계정 메뉴, 내 기록 카드, 기록 띠의 최고 랩 칸 ──
const acctBtn = document.querySelector<HTMLButtonElement>('[data-acct-btn]');
const acctMenu = document.querySelector<HTMLElement>('[data-acct-menu]');
const auth = initAuth((s) => {
  session = s;
  closeMenu(false);
  const nick = s?.nickname ?? '';
  for (const el of document.querySelectorAll<HTMLElement>('[data-acct-name]')) el.textContent = s ? `${nick} 님` : '';
  for (const el of document.querySelectorAll<HTMLElement>('[data-acct-initial]')) el.textContent = s ? initialOf(nick) : '';
  acctBtn?.setAttribute('aria-label', s ? `${nick} 계정 메뉴` : '계정 메뉴');
  const title = document.querySelector<HTMLElement>('[data-records-title]');
  if (title) title.textContent = s ? `${nick}님의 기록` : '내 기록';
  const sample = document.querySelector<HTMLElement>('[data-records-sample]');
  if (sample) {
    sample.hidden = !(s && root.hasAttribute('data-preview'));
    sample.textContent = s?.label ?? '예시';
  }
  const laps = s ? accountLaps(s) : [];
  document.querySelector('[data-acct-laps]')?.replaceChildren(
    ...laps.map((l) => {
      const row = document.createElement('div');
      const dt = document.createElement('dt');
      const dd = document.createElement('dd');
      dt.textContent = `${l.name} 최고 랩`;
      dd.textContent = l.time;
      row.append(dt, dd);
      return row;
    }),
  );
  const empty = document.querySelector<HTMLElement>('[data-acct-empty]');
  if (empty) empty.hidden = laps.length > 0;
  // 「내 기록」을 받는 중(html[data-auth='loading'] — 카드는 빈 막대): 읽어 주는 프로그램에도 알린다.
  document.getElementById('records')?.setAttribute('aria-busy', String(root.dataset.auth === 'loading'));
  showBestLap();
  if (motionOn) refreshMotion(); // 내 기록 카드 높이가 바뀌었을 수 있다
});

function closeMenu(focusBtn: boolean): void {
  if (!acctMenu || acctMenu.hidden) return;
  acctMenu.hidden = true;
  acctBtn?.setAttribute('aria-expanded', 'false');
  if (focusBtn) acctBtn?.focus();
}
acctBtn?.addEventListener('click', () => {
  if (!acctMenu) return;
  const open = acctMenu.hidden;
  acctMenu.hidden = !open;
  acctBtn.setAttribute('aria-expanded', String(open));
  if (open) [...acctMenu.querySelectorAll<HTMLElement>('a, button')].find((el) => el.offsetParent !== null)?.focus();
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') closeMenu(true);
});
document.addEventListener('click', (e) => {
  const t = e.target as Element | null;
  if (!t?.closest('[data-acct]')) closeMenu(false);
});
// 초점이 메뉴 밖으로 나가면(Tab으로 지나감) 닫는다.
document.querySelector('[data-acct]')?.addEventListener('focusout', (e) => {
  const next = (e as FocusEvent).relatedTarget as Node | null;
  if (next && !(e.currentTarget as Element).contains(next)) closeMenu(false);
});
// 메뉴의 「내 기록」: 메뉴를 닫고 내 기록 카드 제목으로 초점을 옮긴다(숨은 링크에 초점이 남아 몸통으로 떨어지지 않게).
document.querySelector('[data-acct-close]')?.addEventListener('click', (e) => {
  e.preventDefault();
  closeMenu(false);
  const title = document.querySelector<HTMLElement>('#records-title');
  const records = document.getElementById('records');
  if (records) scrollToSection(records, !reduceMotion.matches);
  title?.focus({ preventScroll: true });
});
document.querySelector('[data-logout]')?.addEventListener('click', () => {
  auth.logout();
  showToast('로그아웃했어요');
  document.querySelector<HTMLElement>('[data-login]')?.focus();
});

// 로그인 버튼(실제 사이트에서는 숨김 — site.css): 랜딩이 계정과 이어지기 전까지는 안내만 띄운다. 같은 글이어도 화면 읽기 프로그램이 다시 읽도록 비운 뒤 채운다.
const toast = document.querySelector<HTMLElement>('[data-toast]');
let toastTimer = 0;
function showToast(text: string): void {
  if (!toast) return;
  toast.hidden = false;
  toast.textContent = '';
  requestAnimationFrame(() => {
    toast.textContent = text;
  });
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    toast.hidden = true;
  }, 2600);
}
for (const b of document.querySelectorAll('[data-login]')) b.addEventListener('click', () => showToast('로그인은 게임 설정에서 할 수 있어요'));

/** 링크 주소 = 원래 주소(data-base) + 다시 온 사람이면 지난번 차. 같은 사이트 안이라 상대 주소로 적는다. */
function setPlayHref(a: HTMLAnchorElement, carId: string | undefined): void {
  const u = new URL(withLastCar(new URL(a.dataset.base ?? '/play/', location.href).href, carId));
  const rel = u.pathname + u.search + u.hash;
  if (a.getAttribute('href') !== rel) a.setAttribute('href', rel);
}

// ── 소식 탭: 고른 분류만 보인다(화살표·Home·End로 옮긴다) ──
const tabs = [...document.querySelectorAll<HTMLButtonElement>('[data-news-tabs] [role="tab"]')];
const rows = [...document.querySelectorAll<HTMLElement>('[data-news] [data-tag]')];
const newsEmpty = document.querySelector<HTMLElement>('[data-news-empty]');
const newsPanel = document.querySelector<HTMLElement>('#news-panel');
function pickTab(tab: HTMLButtonElement, focus: boolean): void {
  for (const t of tabs) {
    const on = t === tab;
    t.setAttribute('aria-selected', String(on));
    t.tabIndex = on ? 0 : -1;
  }
  if (newsPanel && tab.id) newsPanel.setAttribute('aria-labelledby', tab.id);
  const tag = tab.dataset.tab;
  let shown = 0;
  for (const r of rows) {
    const on = tag === '전체' || r.dataset.tag === tag;
    r.hidden = !on;
    if (on) shown++;
  }
  if (newsEmpty) newsEmpty.hidden = shown > 0;
  if (motionOn) refreshMotion(); // 소식 카드 높이가 바뀌어 아래 칸들의 스크롤 위치 계산이 어긋나지 않게
  if (focus) tab.focus();
}
for (const t of tabs) {
  t.addEventListener('click', () => pickTab(t, false));
  t.addEventListener('keydown', (e) => {
    const i = tabs.indexOf(t);
    const n = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: tabs.length - 1 }[e.key];
    if (n === undefined) return;
    e.preventDefault();
    pickTab(tabs[(n + tabs.length) % tabs.length]!, true);
  });
}

// ── 시작 버튼(데스크톱만 보인다): 화면을 어둡게 덮고 게임으로. 3D를 못 그리는 브라우저에서는 안내 시트 ──
// 휴대폰에는 시작 버튼이 없다(「PC 키보드로 하는 게임이에요. PC에서 'ALL OUT GT'를 검색하세요.」 한 줄 안내만).
const sheet = document.querySelector<HTMLDialogElement>('[data-sheet]');
const launch = document.querySelector<HTMLElement>('[data-launch]');
let navigating = false;

document.addEventListener('click', (e) => {
  const a = (e.target as Element | null)?.closest<HTMLAnchorElement>('a[data-play]');
  if (!a || !device.canPlay || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  if (!hasWebGL2()) {
    e.preventDefault();
    openSheet(a.href);
    return;
  }
  if (launch && !reduceMotion.matches) {
    e.preventDefault();
    if (navigating) return; // 두 번 눌러도 한 번만 넘어간다
    navigating = true;
    launch.classList.add('is-on');
    const href = a.href;
    window.setTimeout(() => location.assign(href), 180);
    // 넘어가다 멈추면(중지·Esc) 덮개에 갇히지 않게 걷는다.
    window.setTimeout(() => {
      navigating = false;
      launch.classList.remove('is-on');
    }, 6000);
  }
});

// 뒤로 가기로 돌아오면(bfcache) 덮개를 걷고, 게임에서 쌓인 기록으로 다시 맞춘다.
addEventListener('pageshow', (e) => {
  navigating = false;
  launch?.classList.remove('is-on');
  if (e.persisted) {
    back = applyReturning();
    refreshMotion(); // 내 기록 카드 높이가 바뀌었을 수 있다
  }
});

function openSheet(href: string): void {
  if (!sheet) return;
  const anyway = sheet.querySelector<HTMLAnchorElement>('[data-anyway]');
  if (anyway) anyway.href = new URL(href, location.href).href;
  sheet.showModal();
  anyway?.focus();
}
sheet?.addEventListener('click', (e) => {
  if (e.target === sheet) sheet.close(); // 바깥(배경) 누르면 닫기
});

// ── 게임 미리 받기(데스크톱만): 한가할 때 3D를 한 번 확인하고 되면 게임 JS·CSS를 받는다.
//    시작 버튼에 손이 머물면 첫 차 모델까지 ──
if (device.canPlay) {
  const idle = (): void => {
    if (hasWebGL2() && !device.saveData) prefetchGame(device);
  };
  if ('requestIdleCallback' in window) requestIdleCallback(idle, { timeout: 3000 });
  else setTimeout(idle, 1200);

  if (!device.saveData) {
    let timer = 0;
    const intent = (e: Event): void => {
      const a = (e.target as Element | null)?.closest<HTMLAnchorElement>('a[data-play]');
      if (!a) return;
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        warmGame(firstCar(a.href, back?.carId), device);
      }, 200);
    };
    const cancel = (): void => window.clearTimeout(timer);
    document.addEventListener('pointerover', intent);
    document.addEventListener('pointerout', cancel);
    document.addEventListener('focusin', intent);
  }
}

// 「사양 확인」: 닫혀 있는 질문으로 가면 답이 안 보이니 열어 두고 간다.
document.querySelector('[data-open-faq]')?.addEventListener('click', () => {
  const pc = document.getElementById('faq-pc');
  if (pc instanceof HTMLDetailsElement) pc.open = true;
});

// ── 머리띠 밑줄과 머리띠 「게임 시작」. 스크롤 이벤트 대신 보이는지만 본다 ──
const topbar = document.querySelector<HTMLElement>('[data-topbar]');
const sentinel = document.querySelector('[data-top-sentinel]');
if (topbar && sentinel) {
  new IntersectionObserver(([entry]) => topbar.classList.toggle('is-scrolled', !entry!.isIntersecting)).observe(sentinel);
}
// 머리띠 「게임 시작」: 첫 화면 버튼이 보이는 동안은 숨겨 시작 버튼을 하나로 둔다. 자리는 그대로라 화면이 밀리지 않는다.
const heroCta = document.querySelector<HTMLElement>('[data-hero-cta]');
const gnbStart = document.querySelector<HTMLElement>('[data-gnb-start]');
let heroGone = !heroCta; // 첫 화면 버튼이 없으면 머리띠 버튼을 늘 보인다
const syncGnbStart = (): void => {
  if (!gnbStart) return;
  if (!heroGone && gnbStart.contains(document.activeElement)) heroCta?.focus({ preventScroll: true });
  gnbStart.inert = !heroGone;
  gnbStart.classList.toggle('is-on', heroGone);
};
syncGnbStart();
if (heroCta) {
  // 위에 붙은 줄(64px) 밑에 가린 것도 안 보이는 것으로 친다.
  new IntersectionObserver(
    ([entry]) => {
      heroGone = !entry!.isIntersecting;
      syncGnbStart();
    },
    { rootMargin: '-72px 0px 0px 0px' },
  ).observe(heroCta);
}

mountBanner();
mountMarquee(); // 게임 화면 띠(D4안). 한 바퀴 시간은 띠 크기가 바뀔 때만 다시 잰다(칸 너비가 화면 폭 기준이라 글꼴과 무관).
startMotion();
motionOn = true;
mountOnline();
mountInfo(); // 업데이트 기록 · 에셋 출처 · 버그 제보 창(저장소로 내보내지 않는다)

function localStorageOrNull(): Storage | null {
  try {
    return localStorage;
  } catch {
    return null;
  }
}
