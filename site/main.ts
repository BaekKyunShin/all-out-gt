// 포털형 첫 화면 — 정적 HTML(site/index.html) 위에 얹는 작은 동작들. 스크립트가 없어도 모든 버튼은 평범한 링크로 동작한다.
import 'pretendard/dist/web/variable/pretendardvariable-dynamic-subset.css';
import './site.css';
import { alive, onEnd } from './life'; // 맨 먼저(까닭은 그 파일)
import { enterFullscreen, keyboardLock } from '../src/app/enterFullscreen';
import { drawAnyway, drawsAnyway, graphics, type Graphics } from '../src/app/graphics';
import { SOFTWARE_NOTICE } from '../src/ui/copy';
import { mountBanner, type BannerHandle } from './banner';
import { accountBest, accountLaps, initAuth, initialOf, type Session } from './auth';
import { mountHeroCopy } from './copyLink';
import { detectDevice } from './device';
import { handOver } from './handover';
import { closeLaunch, dressLaunch, fitLaunch, LAUNCH_MS, openLaunch, rememberPhoto, settleLaunch } from './launch';
import { firstCar, withLastCar } from './links';
import { mountMarquee } from './marquee';
import { refreshMotion, scrollToSection, startMotion } from './motion';
import { mountInfo } from './info';
import { mountInvite } from './invite';
import { mountLogin } from './loginDialog';
import { gamePages, prefetchGame, warmGame } from './prefetch';
import { readLastCar } from './returning';
import { countVisits, type Visits } from './visits';

const root = document.documentElement;
const device = detectDevice();
// 머리의 인라인 스크립트가 이미 정했다. 스크립트 판정과 어긋나지 않게 한 번 더 맞춘다.
root.dataset.platform = device.canPlay ? 'desktop' : 'touch';
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');

const storage = localStorageOrNull();

// ── 게임 링크(지난번 차) ──
// 게임 링크의 원래 주소. 다시 온 사람에게는 지난번 차를 붙여 적어 둔다(마우스를 올렸을 때 보이는 주소 = 실제로 가는 주소).
const playLinks = [...document.querySelectorAll<HTMLAnchorElement>('a[data-play]')];
for (const a of playLinks) a.dataset.base = a.getAttribute('href') ?? '/play/';
let lastCar = applyLastCar();

function applyLastCar(): string | undefined {
  const carId = device.canPlay ? readLastCar(storage) : undefined;
  for (const a of playLinks) setPlayHref(a, carId);
  return carId;
}

// ── 로그인 상태와 내 기록(site/auth.ts — 서버 「내 기록」): 머리띠 계정 메뉴, 내 기록 카드, 기록 띠의 최고 랩 칸 ──
let session: Session | null = null;
/** 지금 그린 계정(상태 · 닉네임). 다시 물은 답이 같은 계정이면 열린 계정 메뉴를 닫지 않는다(뒤로 가기로 돌아와 연 메뉴의 초점이 숨은 곳에 떨어지지 않게). */
let shownAccount = '';
let motionOn = false;
/** 로그인 창에서 막 로그인했다: 「내 기록」 답이 오면 초점을 계정 메뉴 단추로(못 받아 로그인 전 꼴이면 「로그인」으로). */
let focusAccount = false;
const acctBtn = document.querySelector<HTMLButtonElement>('[data-acct-btn]');
const acctMenu = document.querySelector<HTMLElement>('[data-acct-menu]');
/** 내 기록 표의 빈 랩(HTML 그대로 — –:––.––– + 읽어 주는 「기록 없음」). 기록 없는 칸은 이것으로 되돌린다. initAuth가 처음 부르기 전에 잡는다. */
const blankLap = document.querySelector<HTMLElement>('.laps .lap')?.cloneNode(true) as HTMLElement | undefined;
const auth = initAuth(
  (s) => {
    session = s;
    const account = `${root.dataset.auth}:${s?.nickname ?? ''}`;
    if (account !== shownAccount) closeMenu(false);
    shownAccount = account;
    const nick = s?.nickname ?? '';
    for (const el of document.querySelectorAll<HTMLElement>('[data-acct-name]')) el.textContent = s ? `${nick} 님` : '';
    for (const el of document.querySelectorAll<HTMLElement>('[data-acct-initial]')) el.textContent = s ? initialOf(nick) : '';
    acctBtn?.setAttribute('aria-label', s ? `${nick} 계정 메뉴` : '계정 메뉴');
    // 카드 제목은 로그인 전·후 모두 「내 기록」(HTML 그대로 — 닉네임은 머리띠 계정 메뉴에 있다). 표의 칸은 HTML에 늘 있고 값만 바꾼다.
    const laps = s ? accountLaps(s) : [];
    for (const cell of document.querySelectorAll<HTMLElement>('[data-lap]')) {
      const lap = cell.querySelector<HTMLElement>('.lap');
      if (lap) showLap(lap, laps.find((l) => l.key === cell.dataset.lap)?.time ?? null);
    }
    // 「내 기록」을 받는 중(html[data-auth='loading'] — 표·기록 띠는 빈 막대): 읽어 주는 프로그램에도 알린다.
    const busy = String(root.dataset.auth === 'loading');
    for (const el of document.querySelectorAll('#records, [data-best]')) el.setAttribute('aria-busy', busy);
    showBestLap();
    if (motionOn) refreshMotion(); // 내 기록 카드 높이가 바뀌었을 수 있다
    if (focusAccount && root.dataset.auth !== 'loading') {
      focusAccount = false;
      (s ? acctBtn : document.querySelector<HTMLElement>('[data-login]'))?.focus({ preventScroll: true });
    }
  },
  { storage, ask: device.canPlay },
);

// ── 로그인 창(site/loginDialog.ts — 게임을 띄우지 않고 여기서 로그인한다). 휴대폰에는 로그인이 없다(게임을 할 수 없는 기기) ──
// 로그인하면 게임과 같은 로그인 기억이 남는다 → 다시 물어 머리띠 계정 메뉴 · 내 기록 카드 · 기록 띠를 채운다.
// 다른 탭·게임에서 이미 로그인했으면(로그인 기억이 새로 생김) 창을 열지 않고 다시 묻기만 한다. 창이 떠 있는 동안은 첫 화면 사진 넘김을 멈춘다.
let banner: BannerHandle | undefined;
const loginDialog = document.querySelector<HTMLDialogElement>('[data-login-dialog]');
if (loginDialog && device.canPlay) {
  mountLogin({
    dialog: loginDialog,
    storage,
    onSignedIn: (_account, shown) => {
      focusAccount = shown;
      auth.refresh();
    },
    beforeOpen: () => {
      if (!auth.signedInElsewhere()) return true;
      focusAccount = true;
      auth.refresh();
      return false;
    },
    onToggle: (open) => banner?.hold(open),
  });
}

/** 표의 한 칸: 랩(1:02.847), 없으면 HTML의 빈 랩(blankLap)으로 되돌린다. */
function showLap(el: HTMLElement, time: string | null): void {
  el.classList.toggle('is-none', !time);
  if (time) el.textContent = time;
  else if (blankLap) el.replaceChildren(...blankLap.cloneNode(true).childNodes);
}

/**
 * 첫 화면 기록 띠의 「내 최고 랩」 칸: 계정 기록 가운데 가장 빠른 랩(1:02.847)과 어디서 낸 것인지(「크레센트 베이 · 기록 도전」 — 내 기록 표의 줄·열 이름).
 * 로그인 전에는 칸이 숨고, 받는 중에는 값 자리에 빈 막대(site.css). 로그인했는데 기록이 없으면 HTML에 적힌 「아직 기록이 없어요 / 한 판 달리면 채워져요」.
 */
function showBestLap(): void {
  const time = document.querySelector<HTMLElement>('[data-best-time]');
  const track = document.querySelector<HTMLElement>('[data-best-track]');
  if (!time || !track) return;
  time.dataset.empty ??= time.textContent ?? '';
  track.dataset.empty ??= track.textContent ?? '';
  const best = session ? accountBest(session) : null;
  time.textContent = best ? best.time : time.dataset.empty;
  time.classList.toggle('strip__value--text', !best);
  track.textContent = best ? `${best.name} · ${best.kindName}` : track.dataset.empty;
}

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
// 로그아웃: 게임과 같은 서버 로그아웃(site/auth.ts signOut). 실패하면 로그인 상태 그대로 두고 알린다.
document.querySelector('[data-logout]')?.addEventListener('click', () => {
  void auth.logout().then((ok) => {
    showToast(ok ? '로그아웃했습니다' : '로그아웃하지 못했습니다. 잠시 뒤 다시 눌러 주세요.');
    if (ok) document.querySelector<HTMLElement>('[data-login]')?.focus();
  });
});

// 로그아웃 결과를 잠깐 띄우는 안내. 같은 글이어도 화면 읽기 프로그램이 다시 읽도록 비운 뒤 채운다.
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

/** 링크 주소 = 원래 주소(data-base) + 다시 온 사람이면 지난번 차. 같은 사이트 안이라 상대 주소로 적는다. */
function setPlayHref(a: HTMLAnchorElement, carId: string | undefined): void {
  const u = new URL(withLastCar(new URL(a.dataset.base ?? '/play/', location.href).href, carId));
  const rel = u.pathname + u.search + u.hash;
  if (a.getAttribute('href') !== rel) a.setAttribute('href', rel);
}

// ── 소식 탭: 고른 분류의 최근 줄만 보인다(「전체」는 분류 탭에만 드는 data-older 줄을 뺀다 — site/news.ts. 화살표·Home·End로 옮긴다) ──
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
    const on = tag === '전체' ? r.dataset.older === undefined : r.dataset.tag === tag;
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

// ── 시작 버튼(데스크톱만 보인다): 누른 순간 전체 화면이 켜지고, 히어로 사진이 화면 가득 펼쳐져 게임 로딩 화면이 되면(site/launch.ts) 이 문서가 그대로
//    게임이 된다(site/handover.ts — 페이지를 옮기면 전체 화면이 풀린다). 3D를 못 그리거나 그래픽 가속이 꺼진 브라우저에서는 안내 시트 ──
// 휴대폰에는 시작 버튼이 없다(PC에서 열 주소 한 줄과 「링크 복사」만 — site/copyLink.ts).
const sheet = document.querySelector<HTMLDialogElement>('[data-sheet]');
const launch = document.querySelector<HTMLElement>('[data-launch]');
let navigating = false;
/** 페이지를 옮기기 시작한 적이 있다: 다시 눌러도 옮긴다. 여기에 게임을 세우면, 먼저 떠난 이동이 뒤늦게 도착할 때 게임이 처음부터 다시 열린다. */
let moved = false;
/** 안전 걷기 타이머(페이지를 옮길 때만). 뒤로 가기(bfcache)로 돌아오면 얼었던 타이머가 이어 돌아 새로 누른 덮개를 걷지 않게 지운다. */
let stuckTimer = 0;
let visits: Visits | undefined;
/** 덮개 사진을 떠 있는 장에 맞춘다(시작 버튼이 있는 기기만). 덮개를 켜지 않는 움직임 줄인 화면도 — 게임에 넘기는 이름이 덮개 사진이다. */
const dress = (): void => {
  if (launch && device.canPlay) dressLaunch(launch);
};

document.addEventListener('click', (e) => {
  const a = (e.target as Element | null)?.closest<HTMLAnchorElement>('a[data-play]');
  if (!a || !device.canPlay || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  const draws = graphics();
  if (draws === 'none' || (draws === 'software' && !drawsAnyway())) {
    e.preventDefault();
    openSheet(a.href, draws);
    return;
  }
  if (!launch) return;
  e.preventDefault();
  if (navigating) return; // 두 번 눌러도 한 번만 넘어간다
  navigating = true;
  startGame(launch, a.href);
});

function startGame(launch: HTMLElement, href: string): void {
  const fullscreen = enterFullscreen(document, keyboardLock()); // 맨 먼저: 브라우저는 누른 이 순간에만 허락한다
  rememberPhoto(launch); // 게임 로딩 화면이 지금 떠 있는 사진으로 선다
  visits?.start();
  const still = reduceMotion.matches;
  openLaunch(launch, { still });
  const fit = (): void => fitLaunch(launch);
  addEventListener('resize', fit);
  const covered = new Promise<void>((done) => setTimeout(done, still ? 0 : LAUNCH_MS)).then(() => {
    removeEventListener('resize', fit);
    settleLaunch(launch);
  });
  const started = moved ? Promise.reject(new Error('이미 옮기던 중이다')) : handOver({ launch, href, page: gamePages.get(), covered, fullscreen });
  started.catch(async (why: unknown) => {
    // 게임을 이 문서에 세우지 못했다(끊김 등): 예전처럼 페이지를 옮긴다. 전체 화면은 게임 타이틀에서 시작할 때 켠다(fullscreen=1).
    console.warn('게임 페이지로 옮겨 연다', why);
    await covered;
    moved = true;
    location.assign(href);
    if (alive.aborted) return;
    // 넘어가다 멈추면(중지·Esc) 덮개에 갇히지 않게 걷는다.
    stuckTimer = window.setTimeout(() => {
      navigating = false;
      closeLaunch(launch);
      dress();
    }, 6000);
  });
}

// 뒤로 가기로 돌아오면(bfcache) 덮개를 걷고, 게임에서 바뀌었을 수 있는 지난번 차·로그인·기록을 다시 맞춘다(카드 높이는 initAuth 알림이 다시 잰다).
// 처음 열 때의 pageshow(load 직후)는 그냥 둔다: 그 직전에 누른 「게임 시작」을 되돌리면 누른 것이 사라진다.
addEventListener('pageshow', (e) => {
  if (!e.persisted) return;
  // 게임으로 바뀌던 중에 떠났다가 돌아왔다: 얼었던 이어받기가 저절로 이어지지 않게 새로 연다.
  if (navigating) return location.reload();
  clearTimeout(stuckTimer);
  if (launch) closeLaunch(launch);
  dress();
  lastCar = applyLastCar();
  auth.refresh();
});

// 「게임 시작」 뒤에는 랜딩과 게임이 한 문서의 두 주소라(site/handover.ts), 앞으로 가기로 게임에 가도 브라우저는 주소만 바꾼다 → 그 주소를 새로 연다.
// 게임 쪽의 같은 규칙은 index.html에 있다.
const here = location.pathname;
if (here === '/play/') location.reload(); // 뒤로 온 이 화면의 스크립트가 돌기 전에 이미 앞으로 갔다(그 누름은 아무도 듣지 못했다)
addEventListener('popstate', () => {
  if (location.pathname !== here) location.reload();
});

/** 게임을 열지 않은 까닭을 알린다. HTML의 글은 3D를 못 그리는 브라우저의 것이고, 그래픽 가속이 꺼진 PC면 게임 로딩 화면과 같은 말로 바꾼다. */
function openSheet(href: string, why: Exclude<Graphics, 'card'>): void {
  if (!sheet) return;
  const anyway = sheet.querySelector<HTMLAnchorElement>('[data-anyway]');
  if (anyway) anyway.href = new URL(href, location.href).href;
  if (why === 'software') {
    const { title, lines, act } = SOFTWARE_NOTICE;
    sheet.querySelector('#sheet-title')!.textContent = title;
    sheet.querySelector('#sheet-body')!.textContent = `${lines.join('. ')}.`;
    if (anyway) anyway.textContent = act;
    anyway?.addEventListener('click', () => drawAnyway(), { once: true }); // 이어 열리는 게임이 또 묻지 않게
  }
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
    if (graphics() === 'card' && !device.saveData) prefetchGame(device);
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
        warmGame(firstCar(a.href, lastCar), device);
      }, 200);
    };
    const cancel = (): void => window.clearTimeout(timer);
    document.addEventListener('pointerover', intent);
    document.addEventListener('pointerout', cancel);
    document.addEventListener('focusin', intent);
    onEnd(cancel);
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
  watchVisible(sentinel, (seen) => topbar.classList.toggle('is-scrolled', !seen));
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
/**
 * 첫 판정을 그린 다음 프레임에 머리띠에 data-ready — 그 뒤로만 로그인·닉네임이 미끄러진다(site.css). #guide로 열거나 스크롤 자리를 되살려 열면
 * 첫 판정이 「시작 블록 보임」이라, 움직임이 켜져 있으면 맨 위 자리에서 0.2초 미끄러져 온다. 같은 프레임에 켜면 그 변화에도 움직임이 붙어 두 프레임 뒤에.
 */
const markReady = (): void => {
  if (topbar && topbar.dataset.ready === undefined) requestAnimationFrame(() => requestAnimationFrame(() => (topbar.dataset.ready = '')));
};
syncGnbStart();
if (heroCta) {
  // 위에 붙은 줄(64px) 밑에 가린 것도 안 보이는 것으로 친다.
  watchVisible(
    heroCta,
    (seen) => {
      heroGone = !seen;
      syncGnbStart();
      markReady();
    },
    '-72px 0px 0px 0px',
  );
} else markReady();

// 친구 방 초대 안내(휴대폰에서 연 초대 링크)면 랜딩 몸통이 없다
if (!mountInvite()) {
  banner = mountBanner(dress);
  mountMarquee(); // 게임 화면 띠(D4안). 한 바퀴 시간은 띠 크기가 바뀔 때만 다시 잰다(칸 너비가 화면 폭 기준이라 글꼴과 무관).
  startMotion();
  motionOn = true;
  mountInfo(showToast); // 소식 · 에셋 출처 · 버그 제보 창(저장소로 내보내지 않는다)
  if (!device.canPlay) mountHeroCopy(showToast);
  visits = countVisits();
}

function watchVisible(el: Element, changed: (seen: boolean) => void, rootMargin?: string): void {
  const watch = new IntersectionObserver(([entry]) => changed(entry!.isIntersecting), { rootMargin });
  watch.observe(el);
  onEnd(() => watch.disconnect());
}

function localStorageOrNull(): Storage | null {
  try {
    return localStorage;
  } catch {
    return null;
  }
}
