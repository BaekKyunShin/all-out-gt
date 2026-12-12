// 포털형 첫 화면 — 정적 HTML(site/index.html) 위에 얹는 작은 동작들. 스크립트가 없어도 모든 버튼은 평범한 링크로 동작한다.
import 'pretendard/dist/web/variable/pretendardvariable-dynamic-subset.css';
import './site.css';
import { mountBanner } from './banner';
import { detectDevice, hasWebGL2 } from './device';
import { mountOnline } from './features';
import { firstCar, withLastCar } from './links';
import { refreshMotion, startMotion } from './motion';
import { prefetchGame, warmGame } from './prefetch';
import { readReturning, type Returning } from './returning';

const root = document.documentElement;
const device = detectDevice();
// 머리의 인라인 스크립트가 이미 정했다. 스크립트 판정과 어긋나지 않게 한 번 더 맞춘다.
root.dataset.platform = device.canPlay ? 'desktop' : 'touch';
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');

// ── 다시 온 사람: 내 기록 카드와 「기록 깨러 가기」(보이고 숨기는 것은 CSS가 html[data-returning]으로 한다) ──
// 게임 링크의 원래 주소. 다시 온 사람에게는 지난번 차를 붙여 적어 둔다(마우스를 올렸을 때 보이는 주소 = 실제로 가는 주소).
const playLinks = [...document.querySelectorAll<HTMLAnchorElement>('a[data-play]')];
for (const a of playLinks) a.dataset.base = a.getAttribute('href') ?? '/play/';
let back = applyReturning();

function applyReturning(): Returning | null {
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
  const ch = r?.challenge;
  for (const a of playLinks) {
    if (a.hasAttribute('data-beat') && ch) {
      a.dataset.base = `/play/?mode=challenge&track=${encodeURIComponent(ch.track)}${ch.weather ? `&weather=${ch.weather}` : ''}`;
      a.textContent = ch.ghost ? '기록 깨러 가기' : '기록 도전하기';
    }
    setPlayHref(a, r?.carId);
  }
  return r;
}

/** 링크 주소 = 원래 주소(data-base) + 다시 온 사람이면 지난번 차. 같은 사이트 안이라 상대 주소로 적는다. */
function setPlayHref(a: HTMLAnchorElement, carId: string | undefined): void {
  const u = new URL(withLastCar(new URL(a.dataset.base ?? '/play/', location.href).href, carId));
  const rel = u.pathname + u.search + u.hash;
  if (a.getAttribute('href') !== rel) a.setAttribute('href', rel);
}

// ── 빠른 출발: 트랙과 시간·날씨를 고르면 「이 설정으로 출발」 주소가 바뀐다(게임이 읽는 track·tod·weather) ──
const SKY: Record<string, string> = {
  day: 'tod=day&weather=clear',
  sunset: 'tod=sunset&weather=clear',
  'night-rain': 'tod=night&weather=rain',
  snow: 'tod=day&weather=snow',
};
const quick = document.querySelector<HTMLElement>('[data-quick]');
const quickLink = document.querySelector<HTMLAnchorElement>('[data-quick-link]');
function syncQuick(): void {
  if (!quick || !quickLink) return;
  const track = quick.querySelector<HTMLInputElement>('input[name="track"]:checked')?.value ?? 'coast';
  const sky = SKY[quick.querySelector<HTMLInputElement>('input[name="sky"]:checked')?.value ?? ''] ?? SKY.sunset!;
  quickLink.dataset.base = `/play/?track=${encodeURIComponent(track)}&${sky}`;
  setPlayHref(quickLink, back?.carId);
}
quick?.addEventListener('change', syncQuick);
syncQuick(); // 뒤로 가기로 돌아오면 브라우저가 고른 값을 되살려 둔다.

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

// ── 시작 버튼 ──
// 데스크톱: 화면을 어둡게 덮고 게임으로. 휴대폰: 공유 창으로 PC에 링크 보내기(없으면 안내 시트).
const sheet = document.querySelector<HTMLDialogElement>('[data-sheet]');
const launch = document.querySelector<HTMLElement>('[data-launch]');
const SHARE_TEXT = 'PC에서 열면 바로 달리는 무료 3D 레이싱 게임';
let navigating = false;

document.addEventListener('click', (e) => {
  const a = (e.target as Element | null)?.closest<HTMLAnchorElement>('a[data-play]');
  if (!a || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  if (!device.canPlay) {
    e.preventDefault();
    void sendToPc(a.href);
    return;
  }
  if (!hasWebGL2()) {
    e.preventDefault();
    openSheet(a.href, 'no-webgl');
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
    syncQuick();
    refreshMotion(); // 내 기록 카드 높이가 바뀌었을 수 있다
  }
});

async function sendToPc(href: string): Promise<void> {
  if (typeof navigator.share === 'function') {
    try {
      await navigator.share({ title: 'ALL OUT GT', text: SHARE_TEXT, url: href });
      return;
    } catch (err) {
      if ((err as DOMException)?.name === 'AbortError') return; // 사용자가 공유 창을 닫음
      openSheet(href, 'touch', true); // 공유 창이 안 열리는 곳(앱 안 브라우저 등): 복사를 주 버튼으로
      return;
    }
  }
  openSheet(href, 'touch');
}

function openSheet(href: string, why: 'touch' | 'no-webgl', shareFailed = false): void {
  if (!sheet) return;
  const url = new URL(href, location.href).href;
  sheet.dataset.url = url;
  const anyway = sheet.querySelector<HTMLAnchorElement>('[data-anyway]');
  if (anyway) anyway.href = url;
  const share = sheet.querySelector<HTMLButtonElement>('[data-share]')!;
  const copy = sheet.querySelector<HTMLButtonElement>('[data-copy]')!;
  const canShare = why === 'touch' && !shareFailed && typeof navigator.share === 'function';
  if (why === 'no-webgl') {
    setText('[data-sheet-title]', '이 브라우저는 3D 화면을 지원하지 않아요');
    setText('[data-sheet-body]', '크롬·엣지·사파리 최신 버전에서 열어 주세요. 그래픽 가속이 꺼져 있다면 브라우저 설정에서 켜 주세요.');
    copy.textContent = '링크 복사';
  }
  // 공유 창이 없으면 복사가 주 버튼이 된다.
  share.hidden = !canShare;
  copy.classList.toggle('btn--go', !canShare);
  copy.classList.toggle('btn--line', canShare);
  setText('[data-sheet-status]', shareFailed ? '공유 창이 열리지 않았어요. 링크를 복사해서 보내 주세요.' : '');
  sheet.showModal();
  (canShare ? share : copy).focus();
}

sheet?.addEventListener('click', async (e) => {
  const t = e.target as Element;
  const url = sheet.dataset.url ?? location.origin + '/';
  if (t === sheet) sheet.close(); // 바깥(배경) 누르면 닫기
  if (t.closest('[data-share]')) {
    try {
      await navigator.share({ title: 'ALL OUT GT', text: SHARE_TEXT, url });
    } catch (err) {
      if ((err as DOMException)?.name !== 'AbortError') {
        setText('[data-sheet-status]', '공유 창이 열리지 않았어요. 링크를 복사해서 보내 주세요.');
        sheet.querySelector<HTMLButtonElement>('[data-copy]')?.focus();
      }
    }
  }
  if (t.closest('[data-copy]')) {
    setText('[data-sheet-status]', (await copyText(url)) ? '링크를 복사했어요. PC 주소창에 붙여 넣으면 바로 열려요.' : url);
  }
});

function setText(sel: string, text: string): void {
  const el = sheet?.querySelector<HTMLElement>(sel);
  if (el) el.textContent = text;
}

// 휴대폰 첫 화면의 「링크 복사」: 시트 없이 바로 복사한다. 복사가 막히면 주소를 그대로 보여 준다.
const pageStatus = document.querySelector<HTMLElement>('[data-page-status]');
document.querySelector('[data-page-copy]')?.addEventListener('click', async () => {
  const url = new URL('/play/', location.href).href;
  if (pageStatus) pageStatus.textContent = (await copyText(url)) ? '링크를 복사했어요' : url;
});

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

// ── 실행 환경 확인과 게임 미리 받기(데스크톱만): 한가할 때 3D를 한 번 확인하고 게임 JS·CSS를 받는다.
//    시작 버튼에 손이 머물면 첫 차 모델까지 ──
if (device.canPlay) {
  const check = document.querySelector<HTMLElement>('[data-check]');
  const idle = (): void => {
    const ok = hasWebGL2();
    if (check) {
      check.textContent = ok ? '이 브라우저에서 바로 할 수 있어요' : '이 브라우저는 3D 화면을 지원하지 않아요';
      check.dataset.ok = ok ? '1' : '0';
    }
    if (ok && !device.saveData) prefetchGame(device);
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

// ── 머리띠 밑줄, 휴대폰 아래 버튼(시작 상자를 지나면 붙고, 맨 아래 바닥글에서는 숨긴다). 스크롤 이벤트 대신 보이는지만 본다 ──
const topbar = document.querySelector<HTMLElement>('[data-topbar]');
const sentinel = document.querySelector('[data-top-sentinel]');
if (topbar && sentinel) {
  new IntersectionObserver(([entry]) => topbar.classList.toggle('is-scrolled', !entry!.isIntersecting)).observe(sentinel);
}
const dock = document.querySelector<HTMLElement>('[data-dock]');
const heroCta = document.querySelector<HTMLElement>('[data-hero-cta]');
const finale = document.querySelector('[data-finale]');
let heroGone = false;
let atFinale = false;
const syncDock = (): void => {
  if (!dock) return;
  const on = heroGone && !atFinale;
  if (!on && dock.contains(document.activeElement)) heroCta?.focus({ preventScroll: true });
  dock.inert = !on;
  dock.classList.toggle('is-on', on);
};
if (heroCta) {
  // 위에 붙은 줄(64px) 밑에 가린 것도 안 보이는 것으로 친다.
  new IntersectionObserver(
    ([entry]) => {
      heroGone = !entry!.isIntersecting;
      syncDock();
    },
    { rootMargin: '-72px 0px 0px 0px' },
  ).observe(heroCta);
}
if (finale) {
  new IntersectionObserver(([entry]) => {
    atFinale = entry!.isIntersecting;
    syncDock();
  }).observe(finale);
}
mountBanner();
startMotion();
mountOnline();

function localStorageOrNull(): Storage | null {
  try {
    return localStorage;
  } catch {
    return null;
  }
}
