// 랜딩 사이트 — 정적 HTML(site/index.html) 위에 얹는 작은 동작들. 스크립트가 없어도 모든 버튼은 평범한 링크로 동작한다.
import 'wanted-sans/fonts/webfonts/variable/split/WantedSansVariable.css';
import '@fontsource-variable/zalando-sans-semiexpanded/wght.css';
import '@fontsource/barlow-semi-condensed/600.css';
import '@fontsource/barlow-semi-condensed/700.css';
import './site.css';
import { detectDevice } from './device';
import { prefetchGame, warmGame } from './prefetch';
import { readReturning } from './returning';
import { mountOnline } from './features';

const root = document.documentElement;
const device = detectDevice();
root.dataset.platform = device.canPlay ? 'desktop' : 'touch';
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');

// ── 다시 온 사람: 지난 기록과 "이어서 달리기" ──
const back = readReturning(localStorageOrNull());
if (back && device.canPlay) {
  const box = document.querySelector<HTMLElement>('[data-welcome]');
  const facts = document.querySelector<HTMLElement>('[data-welcome-facts]');
  if (box && facts) {
    facts.replaceChildren(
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
    box.hidden = false;
    const label = document.querySelector<HTMLElement>('[data-hero-cta] [data-play-label]');
    if (label) label.textContent = '이어서 달리기';
  }
}

// ── 휴대폰·태블릿: 시작 버튼 문구와 아래 고정 버튼 ──
if (!device.canPlay) {
  for (const el of document.querySelectorAll<HTMLElement>('[data-hero-cta] [data-play-label], .topbar__cta [data-play-label]')) {
    el.textContent = el.closest('.topbar__cta') ? 'PC에서 플레이' : 'PC에서 플레이하기';
  }
  const note = document.querySelector<HTMLElement>('[data-hero-note]');
  if (note) note.textContent = '무료 · 가입 없음 · PC 키보드로 플레이하는 게임이에요';
}

// ── 시작 버튼: 데스크톱은 게임으로, 그 밖에는 안내 시트 ──
const sheet = document.querySelector<HTMLDialogElement>('[data-sheet]');
const launch = document.querySelector<HTMLElement>('[data-launch]');

document.addEventListener('click', (e) => {
  const a = (e.target as Element | null)?.closest<HTMLAnchorElement>('a[data-play]');
  if (!a || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  if (!device.canPlay || !device.webgl2) {
    e.preventDefault();
    openSheet(a.href, device.canPlay ? 'no-webgl' : 'touch');
    return;
  }
  // 화면을 어둡게 덮고 넘어간다(누른 것이 먹혔다는 표시). 움직임 줄이기 설정이면 바로 간다.
  if (launch && !reduceMotion.matches) {
    e.preventDefault();
    launch.classList.add('is-on');
    window.setTimeout(() => location.assign(a.href), 180);
  }
});

// 뒤로 가기로 돌아오면(bfcache) 덮개를 걷는다.
addEventListener('pageshow', () => launch?.classList.remove('is-on'));

function openSheet(href: string, why: 'touch' | 'no-webgl'): void {
  if (!sheet) return;
  const url = new URL(href, location.href);
  sheet.dataset.url = url.href;
  const anyway = sheet.querySelector<HTMLAnchorElement>('[data-anyway]');
  if (anyway) anyway.href = url.href;
  if (why === 'no-webgl') {
    setText('[data-sheet-eyebrow]', '3D 그래픽 필요');
    setText('[data-sheet-title]', '이 브라우저에서는 3D 화면을 그릴 수 없어요');
    setText('[data-sheet-body]', '크롬·엣지·사파리 최신 버전에서 열어 보세요. 그래픽 가속이 꺼져 있다면 브라우저 설정에서 켜 주세요.');
  }
  const share = sheet.querySelector<HTMLButtonElement>('[data-share]');
  if (share) share.hidden = typeof navigator.share !== 'function';
  setText('[data-sheet-status]', '');
  sheet.showModal();
}

sheet?.addEventListener('click', async (e) => {
  const t = e.target as Element;
  const url = sheet.dataset.url ?? location.origin + '/';
  if (t === sheet) sheet.close(); // 바깥(배경) 누르면 닫기
  if (t.closest('[data-share]')) {
    try {
      await navigator.share({ title: 'ALL OUT GT', text: 'PC에서 열면 바로 달릴 수 있는 3D 레이싱 게임', url });
    } catch {
      /* 사용자가 공유 창을 닫음 */
    }
  }
  if (t.closest('[data-copy]')) {
    try {
      await navigator.clipboard.writeText(url);
      setText('[data-sheet-status]', '링크를 복사했어요. PC에서 붙여 넣어 열어 보세요.');
    } catch {
      setText('[data-sheet-status]', url);
    }
  }
});

function setText(sel: string, text: string): void {
  const el = sheet?.querySelector<HTMLElement>(sel);
  if (el) el.textContent = text;
}

// ── 게임 미리 받기(데스크톱만): 잠시 쉰 뒤 게임 JS·CSS, 시작 버튼에 손이 가면 첫 차 모델까지 ──
if (device.canPlay && device.webgl2) {
  prefetchGame(device);
  const warm = (): void => warmGame(back?.carId);
  for (const a of document.querySelectorAll('a[data-play]')) {
    a.addEventListener('pointerenter', warm, { once: true });
    a.addEventListener('focus', warm, { once: true });
  }
}

// ── 맨 위 줄: 첫 화면을 지나면 배경을 깔고, 휴대폰은 아래 고정 버튼을 띄운다 ──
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

// ── 날씨·시간대 장면 고르기 ──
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
    for (const f of cond.querySelectorAll<HTMLElement>('[data-cond-frame]')) f.classList.toggle('is-on', f.dataset.condFrame === btn.dataset.condPick);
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

// ── 차고: 클래스로 거르기 ──
const filter = document.querySelector<HTMLElement>('[data-class-filter]');
if (filter) {
  filter.addEventListener('click', (e) => {
    const btn = (e.target as Element).closest<HTMLButtonElement>('[data-class]');
    if (!btn) return;
    for (const b of filter.querySelectorAll('[data-class]')) b.setAttribute('aria-pressed', String(b === btn));
    const want = btn.dataset.class;
    for (const li of document.querySelectorAll<HTMLElement>('[data-cars] > li')) li.hidden = want !== 'all' && li.dataset.class !== want;
  });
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
