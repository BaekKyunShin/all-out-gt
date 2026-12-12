// 랜딩 사이트 — 정적 HTML(site/index.html) 위에 얹는 작은 동작들. 스크립트가 없어도 모든 버튼은 평범한 링크로 동작한다.
import 'wanted-sans/fonts/webfonts/variable/split/WantedSansVariable.css';
import '@fontsource-variable/zalando-sans-semiexpanded/wght.css';
import '@fontsource/barlow-semi-condensed/600.css';
import '@fontsource/barlow-semi-condensed/700.css';
import './site.css';
import { detectDevice, hasWebGL2 } from './device';
import { prefetchGame, warmGame } from './prefetch';
import { readReturning } from './returning';
import { mountOnline } from './features';
import { firstCar, withLastCar } from './links';

const root = document.documentElement;
const device = detectDevice();
// 머리의 인라인 스크립트가 이미 정했다. 스크립트 판정과 어긋나지 않게 한 번 더 맞춘다.
root.dataset.platform = device.canPlay ? 'desktop' : 'touch';
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');

// ── 다시 온 사람: 지난 기록과 "이어서 달리기"(문구는 CSS가 html[data-returning]으로 바꾼다) ──
const back = device.canPlay ? readReturning(localStorageOrNull()) : null;
if (back) {
  root.dataset.returning = '1';
  const facts = document.querySelector<HTMLElement>('[data-welcome-facts]');
  facts?.replaceChildren(
    ...back.facts.map(([k, v]) => {
      const row = document.createElement('div');
      const dt = document.createElement('dt');
      const dd = document.createElement('dd');
      dt.textContent = k;
      dd.textContent = v;
      row.append(dt, dd);
      return row;
    }),
  );
} else {
  delete root.dataset.returning;
}

// ── 시작 버튼 ──
// 데스크톱: 화면을 어둡게 덮고 게임으로. 휴대폰: 공유 창으로 PC에 링크 보내기(없으면 안내 시트).
const sheet = document.querySelector<HTMLDialogElement>('[data-sheet]');
const launch = document.querySelector<HTMLElement>('[data-launch]');
const SHARE_TEXT = 'PC에서 열면 바로 달릴 수 있는 무료 3D 레이싱 게임';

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
  const href = withLastCar(a.href, back?.carId);
  if (launch && !reduceMotion.matches) {
    e.preventDefault();
    launch.classList.add('is-on');
    window.setTimeout(() => location.assign(href), 180);
  } else if (href !== a.href) {
    e.preventDefault();
    location.assign(href);
  }
});

// 뒤로 가기로 돌아오면(bfcache) 덮개를 걷는다.
addEventListener('pageshow', () => launch?.classList.remove('is-on'));

async function sendToPc(href: string): Promise<void> {
  if (typeof navigator.share === 'function') {
    try {
      await navigator.share({ title: 'ALL OUT GT', text: SHARE_TEXT, url: href });
      return;
    } catch (err) {
      if ((err as DOMException)?.name === 'AbortError') return; // 사용자가 공유 창을 닫음
    }
  }
  openSheet(href, 'touch');
}

function openSheet(href: string, why: 'touch' | 'no-webgl'): void {
  if (!sheet) return;
  const url = new URL(href, location.href).href;
  sheet.dataset.url = url;
  const anyway = sheet.querySelector<HTMLAnchorElement>('[data-anyway]');
  if (anyway) anyway.href = url;
  const share = sheet.querySelector<HTMLButtonElement>('[data-share]')!;
  const copy = sheet.querySelector<HTMLButtonElement>('[data-copy]')!;
  const canShare = why === 'touch' && typeof navigator.share === 'function';
  if (why === 'no-webgl') {
    setText('[data-sheet-eyebrow]', '3D 그래픽 필요');
    setText('[data-sheet-title]', '이 브라우저에서는 3D 화면을 그릴 수 없습니다');
    setText('[data-sheet-body]', '크롬·엣지·사파리 최신 버전에서 열어 보세요. 그래픽 가속이 꺼져 있다면 브라우저 설정에서 켜 주세요.');
    copy.textContent = '다른 브라우저에서 열 링크 복사';
  }
  // 공유 창이 없으면 복사가 주 버튼이 된다.
  share.hidden = !canShare;
  copy.classList.toggle('btn--go', !canShare);
  copy.classList.toggle('btn--ghost', canShare);
  setText('[data-sheet-status]', '');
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
    } catch {
      /* 사용자가 공유 창을 닫음 */
    }
  }
  if (t.closest('[data-copy]')) {
    try {
      await navigator.clipboard.writeText(url);
      setText('[data-sheet-status]', '링크를 복사했습니다. PC 브라우저 주소창에 붙여 넣어 열어 보세요.');
    } catch {
      setText('[data-sheet-status]', url);
    }
  }
});

function setText(sel: string, text: string): void {
  const el = sheet?.querySelector<HTMLElement>(sel);
  if (el) el.textContent = text;
}

// ── 게임 미리 받기(데스크톱만): 한가할 때 게임 JS·CSS, 시작 버튼에 손이 머물면 첫 차 모델까지 ──
if (device.canPlay && !device.saveData) {
  const start = (): void => {
    if (hasWebGL2()) prefetchGame(device);
  };
  if ('requestIdleCallback' in window) requestIdleCallback(start, { timeout: 3000 });
  else setTimeout(start, 1200);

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

// ── 맨 위 줄: 첫 화면을 지나면 로고·시작 버튼을 보이고, 휴대폰은 아래 고정 버튼을 띄운다 ──
const topbar = document.querySelector<HTMLElement>('[data-topbar]');
const dock = document.querySelector<HTMLElement>('[data-dock]');
const heroCta = document.querySelector('[data-hero-cta]');
if (heroCta) {
  new IntersectionObserver(([entry]) => {
    const past = !entry!.isIntersecting && entry!.boundingClientRect.top < 0;
    topbar?.classList.toggle('is-past', past);
    if (dock) {
      dock.classList.toggle('is-on', past);
      dock.setAttribute('aria-hidden', String(!past));
      dock.querySelector('a')?.setAttribute('tabindex', past ? '0' : '-1');
    }
  }).observe(heroCta);
}
const onScroll = (): void => {
  topbar?.classList.toggle('is-scrolled', scrollY > 8);
};
addEventListener('scroll', onScroll, { passive: true });
onScroll();

// ── 날씨·시간대 장면 고르기(라디오 그룹: 화살표로 옮기고, 고른 장면만 보이고 읽힌다) ──
const cond = document.querySelector<HTMLElement>('[data-cond]');
if (cond) {
  const link = document.querySelector<HTMLAnchorElement>('[data-cond-link]');
  const picks = [...cond.querySelectorAll<HTMLButtonElement>('[data-cond-pick]')];
  const select = (btn: HTMLButtonElement, focus = false): void => {
    for (const p of picks) {
      const on = p === btn;
      p.setAttribute('aria-checked', String(on));
      p.tabIndex = on ? 0 : -1;
    }
    for (const f of cond.querySelectorAll<HTMLElement>('[data-cond-frame]')) {
      const on = f.dataset.condFrame === btn.dataset.condPick;
      f.classList.toggle('is-on', on);
      if (on) f.removeAttribute('aria-hidden');
      else f.setAttribute('aria-hidden', 'true');
    }
    if (link && btn.dataset.href) link.href = btn.dataset.href;
    if (focus) btn.focus();
  };
  for (const p of picks) {
    p.tabIndex = p.getAttribute('aria-checked') === 'true' ? 0 : -1;
    p.addEventListener('click', () => select(p));
    p.addEventListener('keydown', (e) => {
      const i = picks.indexOf(p);
      const d = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
      if (!d) return;
      e.preventDefault();
      select(picks[(i + d + picks.length) % picks.length]!, true);
    });
  }
}

// ── 스크롤하면 살짝 떠오르는 블록(움직임 줄이기 설정이면 없음) ──
if (!reduceMotion.matches && 'IntersectionObserver' in window) {
  const io = new IntersectionObserver(
    (entries) => {
      for (const en of entries) {
        if (!en.isIntersecting) continue;
        en.target.classList.add('is-in');
        io.unobserve(en.target);
      }
    },
    { rootMargin: '0px 0px -10% 0px' },
  );
  for (const el of document.querySelectorAll('[data-reveal]')) {
    // 이미 화면 안에 있는 블록은 그대로 둔다(첫 화면이 깜빡이지 않게).
    if (el.getBoundingClientRect().top < innerHeight) continue;
    el.classList.add('will-reveal');
    io.observe(el);
  }
}

// ── 온라인 기능 자리(지금은 꺼져 있음) ──
mountOnline();

function localStorageOrNull(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}
