/**
 * 포털형 첫 화면의 움직임. 값은 모두 레퍼런스에서 가져왔다(/mnt/project-files/racing-site/research/motion-references.md).
 *
 * - P1 출발 신호 인트로(배너): 출발 신호 다섯 개가 0.1초 간격으로 켜지고, 빨간 판이 위로 걷히며(clip-path, 0.9s expo.inOut)
 *   왼쪽 아래 고정 글(로고 · 한 줄 · 버튼 · 안내)이 차례로 올라온다(y 14 → 0, 0.6s, power3.out, 0.06초 간격). 전체 약 1.4초.
 *   이 탭에서 처음 열 때만, 머리 스크립트가 1.2초 뒤 풀기 전에 이 모듈이 왔을 때만 돈다.
 * - P3 제목 마스크(트랙과 차 · 조작법 · 자주 묻는 질문): 단어 단위, yPercent 110 → 0, 1s, stagger 0.05, expo.out, 한 번만.
 * - P5 이미지 클립(카드·조작법 사진): inset(100% 0 0 0) → inset(0), 1s expo.inOut + 안쪽 그림 scale 1.25 → 1, 1.4s expo.out, 한 번만.
 *   끝나면 transform을 지워 CSS의 hover 확대(`scale` 속성)와 겹치지 않게 한다.
 * - P10 시작 버튼: 기울인 버튼 + 글자 굴림(CSS, site.css) + 자석 끌림(마우스 기기, 0.35·100px, quickTo 0.5s, 놓으면 elastic 1.2s).
 *   자석은 기울인 버튼(transform: skewX)이 아니라 바깥 상자([data-magnetic])에 건다. 둘이 같은 transform을 다투지 않게.
 * - Lenis 부드러운 스크롤: 마우스·트랙패드 기기만. 같은 페이지 앵커는 직접 받아 Lenis로 옮긴다(브라우저가 먼저 순간 이동하지 않게).
 *   멈추는 자리는 CSS scroll-padding-top과 같다.
 *
 * 움직임을 줄인 화면, 터치 기기, 스크립트가 없는 경우에는 처음부터 다 보인다.
 */
import { gsap } from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import { SplitText } from 'gsap/SplitText';
import Lenis from 'lenis';

const MOTION = '(prefers-reduced-motion: no-preference)';
const FINE = '(hover: hover) and (pointer: fine)';

export function startMotion(): void {
  gsap.registerPlugin(ScrollTrigger, SplitText);
  const root = document.documentElement;
  rollLabels();
  const mm = gsap.matchMedia();

  // 등장 움직임: 움직임을 줄이지 않은 모든 기기.
  mm.add(MOTION, () => {
    intro();
    headings();
    images();
  });
  mm.add('(prefers-reduced-motion: reduce)', () => {
    root.classList.remove('intro');
    delete root.dataset.intro;
  });

  // 부드러운 스크롤과 자석 버튼: 움직임을 줄이지 않은 마우스 기기만.
  mm.add(`${MOTION} and ${FINE}`, () => {
    const lenis = new Lenis({ lerp: 0.1, anchors: false });
    lenis.on('scroll', ScrollTrigger.update);
    const tick = (t: number): void => lenis.raf(t * 1000);
    gsap.ticker.add(tick);
    gsap.ticker.lagSmoothing(0);
    const unAnchors = anchors(lenis);
    const mag = document.querySelector<HTMLElement>('[data-magnetic]');
    const unMagnet = mag && root.dataset.platform === 'desktop' ? magnetic(mag) : undefined;
    return () => {
      gsap.ticker.remove(tick);
      gsap.ticker.lagSmoothing(500, 33);
      unAnchors();
      lenis.destroy();
      unMagnet?.();
    };
  });
}

/** 같은 페이지 앵커(#…): 기본 순간 이동을 막고 Lenis로 옮긴 뒤, 주소와 키보드 초점도 그 자리로. */
function anchors(lenis: Lenis): () => void {
  const pad = (): number => parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) || 0;
  const onClick = (e: MouseEvent): void => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const a = (e.target as Element | null)?.closest<HTMLAnchorElement>('a[href^="#"]');
    const hash = a?.getAttribute('href') ?? '';
    if (hash.length < 2) return;
    const target = document.getElementById(decodeURIComponent(hash.slice(1)));
    if (!target) return;
    e.preventDefault();
    lenis.scrollTo(target, { offset: -pad() });
    history.pushState(null, '', hash);
    if (!target.hasAttribute('tabindex') && !target.matches('a, button, input, select, textarea, summary, details')) {
      target.setAttribute('tabindex', '-1');
    }
    target.focus({ preventScroll: true });
  };
  document.addEventListener('click', onClick);
  return () => document.removeEventListener('click', onClick);
}

/** 내 기록처럼 높이가 바뀌는 내용을 다시 그린 뒤 스크롤 위치 계산을 맞춘다. */
export function refreshMotion(): void {
  ScrollTrigger.refresh();
}

/** P1. 배너 등장. 머리 스크립트가 숨긴 고정 글(html.intro .hero)을 gsap 시작 상태로 넘긴 뒤 푼다. */
function intro(): void {
  const root = document.documentElement;
  const banner = document.querySelector<HTMLElement>('[data-intro]');
  // 머리 스크립트의 1.2초가 먼저 지나 이미 보이는 중이면 건너뛴다(늦게 온 등장은 화면을 흔들 뿐이다).
  if (!banner || root.dataset.intro !== '1' || !root.classList.contains('intro')) {
    delete root.dataset.intro;
    return;
  }
  delete root.dataset.intro;
  try {
    sessionStorage.setItem('aogt:intro', '1');
  } catch {
    /* 저장이 막힌 브라우저: 매번 보여도 괜찮다 */
  }
  const panel = banner.querySelector<HTMLElement>('.banner__panel');
  const lights = banner.querySelectorAll<HTMLElement>('.lights i');
  const hero = banner.querySelector<HTMLElement>('.hero');
  const parts = hero ? [...hero.children].filter((el) => getComputedStyle(el).display !== 'none') : [];

  gsap.set(panel, { display: 'grid', clipPath: 'inset(0% 0% 0% 0%)' });
  gsap.set(lights, { opacity: 0.18 });
  gsap.set(parts, { autoAlpha: 0, y: 14 });
  root.classList.remove('intro');

  gsap
    .timeline({ onComplete: () => void gsap.set(panel, { clearProps: 'all' }) })
    .to(lights, { opacity: 1, duration: 0.1, ease: 'steps(1)', stagger: 0.1 })
    .to(panel, { clipPath: 'inset(0% 0% 100% 0%)', duration: 0.9, ease: 'expo.inOut' }, 0.35)
    .to(parts, { autoAlpha: 1, y: 0, duration: 0.6, ease: 'power3.out', stagger: 0.06, clearProps: 'opacity,visibility,transform' }, 0.75)
    .set(panel, { display: 'none' });
}

/** P3. 제목: 단어 단위 마스크, 한 번만. */
function headings(): void {
  for (const el of gsap.utils.toArray<HTMLElement>("[data-reveal='heading']")) {
    SplitText.create(el, {
      type: 'words',
      mask: 'words',
      autoSplit: true,
      onSplit: (self) =>
        gsap.from(self.words, {
          yPercent: 110,
          duration: 1,
          stagger: 0.05,
          ease: 'expo.out',
          scrollTrigger: { trigger: el, start: 'top 85%', once: true },
        }),
    });
  }
}

/** P5. 사진: 아래에서 위로 열리는 클립 + 안쪽 그림이 천천히 제자리로. clip-path를 못 쓰면 건너뛴다. */
function images(): void {
  if (!CSS.supports('clip-path', 'inset(0)')) return;
  for (const wrap of gsap.utils.toArray<HTMLElement>("[data-reveal='image']")) {
    const img = wrap.querySelector('img');
    gsap
      .timeline({ scrollTrigger: { trigger: wrap, start: 'top 85%', once: true } })
      .fromTo(
        wrap,
        { clipPath: 'inset(100% 0% 0% 0%)' },
        { clipPath: 'inset(0% 0% 0% 0%)', duration: 1, ease: 'expo.inOut', clearProps: 'clipPath' },
      )
      .fromTo(img, { scale: 1.25 }, { scale: 1, duration: 1.4, ease: 'expo.out', clearProps: 'transform' }, 0);
  }
}

/** P10. 자석 끌림: 버튼 중심에서 100px 안이면 0.35만큼 따라오고, 벗어나면 탄성 있게 돌아간다. */
function magnetic(btn: HTMLElement, intensity = 0.35, range = 100): () => void {
  const xTo = gsap.quickTo(btn, 'x', { duration: 0.5, ease: 'power2.out' });
  const yTo = gsap.quickTo(btn, 'y', { duration: 0.5, ease: 'power2.out' });
  const move = (e: PointerEvent): void => {
    const r = btn.getBoundingClientRect();
    const dx = e.clientX - (r.left + r.width / 2);
    const dy = e.clientY - (r.top + r.height / 2);
    const d = Math.hypot(dx, dy);
    if (d > range) return;
    const k = intensity * (1 - d / range);
    xTo(dx * k);
    yTo(dy * k);
  };
  const leave = (): void => {
    gsap.to(btn, { x: 0, y: 0, duration: 1.2, ease: 'elastic.out(1, 0.6)' });
  };
  addEventListener('pointermove', move, { passive: true });
  btn.addEventListener('pointerleave', leave);
  return () => {
    removeEventListener('pointermove', move);
    btn.removeEventListener('pointerleave', leave);
    gsap.set(btn, { clearProps: 'x,y' });
  };
}

/**
 * P10 글자 굴림 준비: `.cta__label`·`.gnb__label` 안의 보이는 문구를 글자마다 감싼다(위 글자가 올라가고 같은 글자가 아래에서 올라온다).
 * 화면 읽기 프로그램에는 원래 문구가 그대로 읽히도록 글자 조각은 숨기고 원문을 가린 글로 둔다.
 */
function rollLabels(): void {
  for (const label of document.querySelectorAll<HTMLElement>('.cta__label > span, .gnb__label > span')) {
    const text = label.textContent ?? '';
    if (!text.trim() || label.dataset.rolled) continue;
    label.dataset.rolled = '1';
    const sr = document.createElement('span');
    sr.className = 'sr-only';
    sr.textContent = text;
    const vis = document.createElement('span');
    vis.className = 'roll';
    vis.setAttribute('aria-hidden', 'true');
    [...text].forEach((c, i) => {
      const box = document.createElement('span');
      const ch = document.createElement('i');
      ch.textContent = c === ' ' ? ' ' : c;
      ch.dataset.c = ch.textContent;
      ch.style.setProperty('--i', String(i));
      box.append(ch);
      vis.append(box);
    });
    label.replaceChildren(sr, vis);
  }
}
