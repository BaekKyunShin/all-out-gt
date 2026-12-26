/**
 * 첫 화면 시네마 띠: 글 없는 게임 화면 셋(노을 속 람보르기니 · 맑은 알프스의 메르세데스 AMG · 네오 시티의 부가티).
 * 로고·한 줄·버튼은 띠 위에 고정이고, 여기서는 사진만 바꾼다.
 * 첫 장만 바로 받고, 둘째·셋째 장은 페이지가 다 뜬 뒤 한가할 때(늦어도 처음 넘기기 전) data-src를 src로 옮겨 받는다.
 *
 * D3안 바꿈: 비스듬한 칼날로 자르듯 넘기는 와이프(GSAP clip-path polygon).
 *   레퍼런스: gran-turismo.com 소식 띠·문장 블록이 한 덩어리로 밀려 지나가는 와이프와, Need for Speed Unbound·Forza 사이트의
 *   비스듬한 브랜드 모양으로 화면을 자르는 전환. 두 사이트의 스크립트는 이 환경에서 받을 수 없어(research/motion-references.md 0절)
 *   값은 같은 문서의 사례 값에서 시작했다: 클립 와이프 1s expo.inOut(Joffrey Spitzer 프레임 inset → 0, 1s expo.inOut),
 *   단계 와이프 0.9s expo.inOut(같은 문서 P7). 1차 검토 뒤 칼날이 고르게 지나가게 1.1s power3.inOut으로 바꿨다. 나가는 사진은 같은 시간 동안 조금 밀리고(xPercent −6) 커진다(scale 1.05).
 *   와이프는 사진 틀(띠 오른쪽 70%, site.css .band__slides) 안에서만 지나간다. 앞으로 넘길 때는 오른쪽에서, 이전 막대를 고르면 왼쪽에서 들어온다.
 *   칼날 기울기(2차 검토): 머리띠 「게임 시작」 사선 블록(site.css .gnb__start, 높이 68px에 위가 24px 오른쪽으로 비낀 `/` 모양)과
 *   같은 각도로 맞춰 브랜드 모양으로 쓴다. 틀의 가로세로가 화면마다 달라 넘길 때마다 잰다(데스크톱 1280×800에서 틀 폭의 약 20%).
 *   들어온 사진은 머무는 동안 1.06에서 제자리로 천천히 다가온다(site.css의 scale 속성, 위 transform과 겹치지 않게 사진에만 건다).
 * - 오른쪽 아래 얇은 막대로 직접 고른다(화살표·Home·End). 고른 막대가 차오르면(5초, CSS 애니메이션 slide-fill) 다음 사진으로.
 * - 멈춤 버튼, 키보드 초점이 배너 안에 있을 때, 브라우저 탭이 가려졌을 때, 배너가 화면 밖에 있을 때는 멈춘다.
 * - 저절로 넘어가는 동안에는 화면 읽기 프로그램에 알리지 않고(aria-live off), 멈춰 있을 때만 바뀐 사진을 알린다.
 * - 움직임을 줄인 화면, clip-path polygon을 못 쓰는 브라우저: 와이프 없이 바로 바뀐다(site.css), 저절로 넘어가지도 않는다(움직임을 줄인 화면).
 * 스크립트가 없으면 첫 사진만 보인다.
 */
import { gsap } from 'gsap';
import { alive, onEnd } from './life';

/** 1차 검토: expo.inOut 1s는 한가운데에서 칼날이 한 프레임에 180px쯤 건너뛰어 와이프가 아니라 컷으로 보였다 → power3.inOut 1.1s. */
const WIPE = { duration: 1.1, ease: 'power3.inOut' } as const;
/** 머리띠 시작 블록의 사선: 높이 68px에 가로 24px(site.css .gnb__start의 clip-path와 --gnb-h). 값을 바꾸면 여기도 같이. */
export const HEADER_SLANT = 24 / 68;

/**
 * 칼날(왼쪽 위·오른쪽 위·오른쪽 아래·왼쪽 아래). 위 꼭짓점이 아래보다 s% 앞서 비스듬하다(머리띠 블록과 같은 `/`).
 * s는 틀 폭에 대한 %: 틀 높이 × 24/68 ÷ 틀 폭. 네 점 모두 %라 GSAP가 숫자끼리 잇는다(한 번 넘기는 동안 s는 같다).
 */
export function clips(frame: HTMLElement | null): Record<'hiddenRight' | 'hiddenLeft' | 'full' | 'fullFromLeft', string> {
  const w = frame?.offsetWidth ?? 0;
  const h = frame?.offsetHeight ?? 0;
  const s = w > 0 ? Math.round(((h * HEADER_SLANT) / w) * 1000) / 10 : 20;
  const r = 100 + s;
  return {
    hiddenRight: `polygon(${r}% 0%, ${r}% 0%, ${r}% 100%, 100% 100%)`,
    hiddenLeft: `polygon(${-s}% 0%, 0% 0%, ${-s}% 100%, ${-s}% 100%)`,
    full: `polygon(0% 0%, ${r}% 0%, ${r}% 100%, ${-s}% 100%)`,
    fullFromLeft: `polygon(${-s}% 0%, ${r}% 0%, 100% 100%, ${-s}% 100%)`,
  };
}

/** 사진 넘김 손잡이: hold(true)면 다른 까닭이 없어도 멈춘다(로그인 창이 떠 있는 동안 — site/main.ts). */
export interface BannerHandle {
  hold(on: boolean): void;
}

/** onShow: 떠 있는 장이 바뀔 때마다(처음 포함) — 「게임 시작」 덮개가 같은 사진을 따라간다(site/main.ts). */
export function mountBanner(onShow: () => void = () => {}): BannerHandle {
  const none: BannerHandle = { hold: () => {} };
  const banner = document.querySelector<HTMLElement>('[data-banner]');
  const nav = banner?.querySelector<HTMLElement>('[data-banner-nav]');
  if (!banner || !nav) return none;
  const slides = [...banner.querySelectorAll<HTMLElement>('[data-slide]')];
  const tabs = [...nav.querySelectorAll<HTMLButtonElement>('[data-slide-tab]')];
  const pause = nav.querySelector<HTMLButtonElement>('[data-slide-pause]');
  const live = banner.querySelector<HTMLElement>('[data-slides]');
  if (slides.length < 2 || slides.length !== tabs.length) return none;
  const load = (slide: HTMLElement | undefined): void => {
    const img = slide?.querySelector<HTMLImageElement>('img[data-src]');
    if (!img) return;
    if (img.dataset.srcset) img.srcset = img.dataset.srcset;
    img.src = img.dataset.src!;
    delete img.dataset.src;
    delete img.dataset.srcset;
  };
  const loadRest = (): void => slides.forEach(load);
  const later = (): void => {
    if ('requestIdleCallback' in window) requestIdleCallback(loadRest, { timeout: 4000 });
    else setTimeout(loadRest, 1500);
  };
  if (document.readyState === 'complete') later();
  else addEventListener('load', later, { once: true });
  const reduce = matchMedia('(prefers-reduced-motion: reduce)');
  const canClip = typeof CSS !== 'undefined' && CSS.supports('clip-path', 'polygon(0% 0%, 100% 0%, 100% 100%)');
  const wipeOn = (): boolean => canClip && !reduce.matches;
  const setMode = (): void => {
    banner.classList.toggle('band--wipe', wipeOn());
    if (!wipeOn()) settle();
  };
  /** 진행 중인 와이프를 끝 상태로 정리한다(빠르게 연달아 고르거나, 움직임 설정이 바뀌었을 때). */
  const settle = (): void => {
    slides.forEach((s) => {
      gsap.killTweensOf(s);
      gsap.set(s, { clearProps: 'clipPath,transform' });
      s.classList.remove('is-leaving');
    });
  };
  let current = 0;
  let started = false;
  let userPaused = false;
  let focus = false;
  let hiddenTab = document.hidden;
  let offscreen = false;
  /** 바깥에서 멈춤(로그인 창 등 — hold). */
  let outside = false;

  const holdState = (): void => {
    const held = userPaused || focus || hiddenTab || offscreen || outside || reduce.matches;
    nav.dataset.held = held ? '1' : '';
    live?.setAttribute('aria-live', held ? 'polite' : 'off');
    if (pause) {
      pause.setAttribute('aria-label', userPaused ? '자동 넘김 다시 시작' : '자동 넘김 멈추기');
      pause.dataset.paused = userPaused ? '1' : '';
      pause.hidden = reduce.matches;
    }
  };

  const show = (i: number, moveFocus: boolean): void => {
    const prev = current;
    const back = i < current; // 이전 막대를 고르거나 ←: 왼쪽에서 들어온다. 저절로 넘어갈 때(마지막 → 처음 포함)는 i가 커서 늘 오른쪽에서.
    current = (i + slides.length) % slides.length;
    load(slides[current]);
    if (started) load(slides[(current + 1) % slides.length]); // 다음 장을 미리

    const wipe = started && prev !== current && wipeOn();
    if (wipe) settle();
    slides.forEach((s, k) => {
      const on = k === current;
      s.classList.toggle('is-on', on);
      s.classList.toggle('is-leaving', wipe && k === prev);
      s.inert = !on;
    });
    if (wipe) {
      const inc = slides[current]!;
      const out = slides[prev]!;
      const CLIP = clips(live);
      gsap.fromTo(
        inc,
        { clipPath: back ? CLIP.hiddenLeft : CLIP.hiddenRight },
        { clipPath: back ? CLIP.fullFromLeft : CLIP.full, ...WIPE, clearProps: 'clipPath' },
      );
      gsap.fromTo(
        out,
        { xPercent: 0, scale: 1 },
        {
          xPercent: back ? 6 : -6,
          scale: 1.05,
          ...WIPE,
          clearProps: 'transform',
          onComplete: () => out.classList.remove('is-leaving'),
        },
      );
    }
    tabs.forEach((t, k) => {
      const on = k === current;
      t.setAttribute('aria-selected', String(on));
      t.tabIndex = on ? 0 : -1;
      // 막대 애니메이션을 처음부터 다시: 클래스를 뗐다 붙인다.
      t.classList.remove('is-on');
      if (on) {
        void t.offsetWidth;
        t.classList.add('is-on');
      }
    });
    if (moveFocus) tabs[current]!.focus();
    onShow();
  };

  tabs.forEach((t, k) => {
    t.addEventListener('click', () => show(k, false));
    t.addEventListener('keydown', (e) => {
      const n = { ArrowRight: k + 1, ArrowLeft: k - 1, Home: 0, End: tabs.length - 1 }[e.key];
      if (n === undefined) return;
      e.preventDefault();
      show(n, true);
    });
    // 막대가 다 차면 다음으로. 멈춘 동안에는 막대도 멈춰 있어 이 이벤트가 오지 않는다.
    t.addEventListener('animationend', (e) => {
      if (e.target !== t.querySelector('i') || k !== current || reduce.matches) return;
      show(current + 1, false);
    });
  });

  pause?.addEventListener('click', () => {
    userPaused = !userPaused;
    holdState();
  });
    // 마우스를 올려도 멈추지 않는다(사용자 요청). 키보드 초점만 멈춘다: 마우스로 막대를 누른 뒤 남은 초점(:focus-visible이 아님)은 치지 않는다.
  banner.addEventListener('focusin', (e) => {
    const el = e.target as Element | null;
    focus = !!el && el.matches(':focus-visible');
    holdState();
  });
  banner.addEventListener('focusout', (e) => {
    const to = e.relatedTarget as Node | null;
    focus = !!to && banner.contains(to) && to instanceof Element && to.matches(':focus-visible');
    holdState();
  });
  const onReduce = (): void => {
    setMode();
    holdState();
  };
  reduce.addEventListener('change', onReduce, { signal: alive });
  document.addEventListener('visibilitychange', () => {
    hiddenTab = document.hidden;
    holdState();
  });
  if ('IntersectionObserver' in window) {
    const seen = new IntersectionObserver(([entry]) => {
      offscreen = !entry!.isIntersecting;
      holdState();
    });
    seen.observe(banner);
    onEnd(() => seen.disconnect());
  }

  setMode();
  show(0, false);
  started = true;
  holdState();
  return {
    hold(on) {
      outside = on;
      holdState();
    },
  };
}
