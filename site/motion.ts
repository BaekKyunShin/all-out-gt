/**
 * 포털형 첫 화면의 움직임(D3+안: D3안에 스크롤 움직임을 보강). 값은 모두 레퍼런스에서 가져왔다
 * (/mnt/project-files/racing-site/research/motion-references.md 1·2절). 이징은 expo.out · expo.inOut · power3.out(스크럽은 none)만,
 * 길이는 0.35 · 0.8 · 0.9 · 1.0초 묶음만 쓴다(첫 화면 등장의 1.6초 · 0.7초와 P5 클립은 D3안 그대로).
 *
 * - 첫 화면 등장(D3안 그대로, research/hero-references.md 3절): 사진 묶음 scale 1.08 → 1(1.6s expo.out), 글 y 24 → 0(0.8s expo.out, 0.06초 간격),
 *   기록 띠 칸 y 16 → 0(0.7s power3.out). 이 탭에서 처음, 페이지를 연 지 0.5초 안에 이 모듈이 왔을 때만.
 * - 첫 화면이 물러남(GTA VI 1.6절, 카메라 풀백, 데스크톱 1024px 이상만): 띠가 화면 위로 빠져나가는 동안(띠 윗변 top → 아랫변 top) 띠 전체가
 *   scale 1 → 0.94로 아랫변 가운데를 축으로 작아진다. scrub true, ease none — Horeca 1.7절. 칼날 와이프 회전(site/banner.ts)은 그대로.
 *   휴대폰에서는 물러나지 않는다(글과 버튼이 같이 줄어들지 않게). 데스크톱에서는 같은 타임라인에 D3안의 띠 패럴랙스(사진 yPercent 0 → 12, 바탕색 막 0 → 0.45)를 함께 싣는다(구간 하나에 ScrollTrigger 하나).
 * - 칸 제목(Lando Norris 1.5절, 줄마다 단색 블록 와이프): SplitText로 줄을 나누고, 줄마다 그 줄 글 폭과 같은 글자색(--text-1) 블록이
 *   왼쪽에서 차오른 뒤(scaleX 0 → 1, 기준 왼쪽, 0.35s expo.inOut) 기준을 오른쪽으로 바꿔 왼쪽부터 걷힌다(scaleX 1 → 0, 0.35s expo.inOut).
 *   빨강은 머리띠 시작 블록에만 쓴다. 웹 글꼴이 늦게 오면(document.fonts) 아직 돌지 않은 제목의 줄과 블록을 다시 잰다.
 *   글은 블록이 다 덮은 순간 나타난다. 줄 간격 0.08초, 제목이 화면 아래 85%에 닿을 때 한 번. 끝나면 SplitText를 되돌리고 블록을 지운다
 *   (Arnaud Rocca 1.7절: 한 번 쓰는 split은 끝나면 revert). SplitText aria: 'auto'(기본)라 화면 읽기는 제목을 통째로 읽는다.
 *   큰 칸 제목(서킷 · 조작법 · 자주 묻는 질문)만. 「내 기록」 제목은 로그인 때 글이 바뀌어 빼고, 소식 · 안 되는 브라우저 안내 제목도 뺀다.
 * - 서킷 띠(Horeca 1.7절의 스크럽 + Joffrey Spitzer 1.7절의 클립): 띠가 화면에 들어와 위로 빠질 때까지(top bottom → bottom top,
 *   scrub true(데스크톱) / 1(휴대폰), ease none) 사진 클립이 머리띠 블록과 같은 기울기(24/68)의 칼날로 왼쪽부터 열리고(타임라인 앞 25%),
 *   안쪽 사진은 같은 구간에 scale 1.1 → 1. 데스크톱에서는 D3안의 사진 패럴랙스(yPercent −8 → 8, Stas Bondar)를 같이 싣는다.
 *   clip-path를 못 쓰면(Horeca: 일부 앱 내 브라우저) 클립만 건너뛴다.
 * - P5 이미지 클립(조작법 사진, D3안 그대로): inset(100% 0 0 0) → inset(0), 1s expo.inOut + 안쪽 그림 scale 1.25 → 1, 1.4s expo.out, 한 번.
 * - 부드러운 스크롤(Lenis 1.3.30, Horeca 1.7절): 데스크톱(1024px 이상, 정밀 포인터)이고 움직임을 줄이지 않았을 때만. gsap.ticker로 돌리고(time × 1000),
 *   lenis.on('scroll', ScrollTrigger.update), lagSmoothing(0). Lenis 기본값(lerp 0.1, smoothWheel). 머리띠 링크(#서킷 등)는 anchors로 같은 부드러운 스크롤,
 *   고정 머리띠만큼의 여백은 Lenis가 html의 scroll-padding-top을 읽어 맞춘다.
 *
 * 움직임을 줄인 화면, 스크립트가 없는 경우에는 처음부터 다 보인다(숨길 때는 opacity만, visibility는 쓰지 않는다).
 */
import { gsap } from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import { SplitText } from 'gsap/SplitText';
import Lenis from 'lenis';
import 'lenis/dist/lenis.css';
import { clips } from './banner';
import { onEnd } from './life';

const MOTION = '(prefers-reduced-motion: no-preference)';
const DESKTOP = '(min-width: 1024px)';

let lenis: Lenis | null = null;

export function startMotion(): void {
  gsap.registerPlugin(ScrollTrigger, SplitText);
  const root = document.documentElement;
  const mm = gsap.matchMedia();

  // 첫 화면 등장 · 조작법 사진 클립 · 칸 제목: 움직임을 줄이지 않은 모든 기기.
  mm.add(MOTION, () => {
    intro();
    images();
    return headings();
  });
  // 스크럽(서킷 띠): 데스크톱은 scrub true, 휴대폰은 1(Horeca). 첫 화면 물러남 · 패럴랙스는 데스크톱만.
  mm.add({ motion: MOTION, desktop: DESKTOP }, (ctx) => {
    const { motion, desktop } = ctx.conditions as { motion: boolean; desktop: boolean };
    if (!motion) return;
    if (desktop) cover();
    circuits(desktop);
  });
  // Lenis: 데스크톱 마우스만(터치에서는 브라우저 스크롤 그대로).
  mm.add(`${MOTION} and ${DESKTOP} and (pointer: fine)`, () => smoothScroll());
  mm.add('(prefers-reduced-motion: reduce)', () => {
    root.classList.remove('intro');
    delete root.dataset.intro;
  });

  // 미리보기 글꼴 바꾸기(preview:font)는 제목 높이와 줄 폭을 바꾼다: 위치 계산을 다시 한다(제목 블록은 headings가 따로 다시 잰다).
  window.addEventListener('preview:font', () => ScrollTrigger.refresh());

  // 게임이 이 문서를 이어받는다: 부드러운 스크롤 · 스크롤 연동 · 제목 블록은 저마다의 정리 함수로 걷고(mm.revert), 그 밑에서 도는 것도 멈춘다 —
  // ScrollTrigger는 켜져 있는 동안 프레임마다 빈 rAF와 0.25초 타이머를 돌리고, GSAP의 시계도 프레임마다 돈다.
  onEnd(() => {
    mm.revert();
    ScrollTrigger.killAll();
    ScrollTrigger.disable(false);
    gsap.globalTimeline.clear();
    gsap.ticker.sleep();
  });
}

/** 내 기록처럼 높이가 바뀌는 내용을 다시 그린 뒤 스크롤 위치 계산을 맞춘다. */
export function refreshMotion(): void {
  ScrollTrigger.refresh();
  lenis?.resize();
}

/** 구간으로 스크롤한다. Lenis가 켜져 있으면 Lenis로(브라우저의 부드러운 스크롤과 다투지 않게). */
export function scrollToSection(el: HTMLElement, smooth: boolean): void {
  if (lenis) lenis.scrollTo(el, { immediate: !smooth });
  else el.scrollIntoView({ behavior: smooth ? 'smooth' : 'auto', block: 'start' });
}

/** 첫 화면 등장. 머리 스크립트가 숨긴 글과 칸(html.intro)을 gsap 시작 상태로 넘긴 뒤 푼다. */
function intro(): void {
  const root = document.documentElement;
  const coverEl = document.querySelector<HTMLElement>('[data-intro]');
  // 머리 스크립트의 1.2초가 먼저 지났거나 페이지를 연 지 0.5초가 넘었으면 건너뛴다(늦게 온 등장은 시작 버튼만 늦출 뿐이다).
  if (!coverEl || root.dataset.intro !== '1' || !root.classList.contains('intro') || performance.now() > 500) {
    root.classList.remove('intro');
    delete root.dataset.intro;
    return;
  }
  delete root.dataset.intro;
  try {
    sessionStorage.setItem('aogt:intro', '1');
  } catch {
    /* 저장이 막힌 브라우저: 매번 보여도 괜찮다 */
  }
  const img = coverEl.querySelector<HTMLElement>('[data-slides]');
  const hero = coverEl.querySelector<HTMLElement>('.hero');
  // h1(.hero__title)은 로고와 한 줄을 함께 담는다. 등장은 예전처럼 로고 · 한 줄 · 버튼 … 하나씩 차례로 올린다.
  const parts = hero
    ? [...hero.children]
        .flatMap((el) => (el.classList.contains('hero__title') ? [...el.children] : [el]))
        .filter((el) => getComputedStyle(el).display !== 'none')
    : [];
  const cells = coverEl.querySelectorAll<HTMLElement>('.strip__cell');

  gsap.set(img, { scale: 1.08 });
  // 숨길 때는 opacity만 쓴다(visibility를 숨기면 그동안 Tab·화면 읽기에서 빠진다).
  gsap.set(parts, { opacity: 0, y: 24 });
  gsap.set(cells, { opacity: 0, y: 16 });
  root.classList.remove('intro');

  gsap
    .timeline()
    .to(img, { scale: 1, duration: 1.6, ease: 'expo.out', clearProps: 'scale,transform' }, 0)
    .to(parts, { opacity: 1, y: 0, duration: 0.8, ease: 'expo.out', stagger: 0.06, clearProps: 'opacity,transform' }, 0.1)
    .to(cells, { opacity: 1, y: 0, duration: 0.7, ease: 'power3.out', stagger: 0.06, clearProps: 'opacity,transform' }, 0.45);
}

/**
 * 첫 화면이 물러남(GTA VI 풀백, 데스크톱만, scrub true). 띠(.band)를 아랫변 가운데 기준으로 1 → 0.94. 안의 사진 묶음([data-slides])은 등장 확대와 와이프가 쓰므로
 * 건드리지 않고, 바깥 띠에만 건다. 데스크톱은 같은 타임라인에 띠 패럴랙스(사진 yPercent 0 → 12, 바탕색 막 0 → 0.45)를 함께 싣는다.
 */
function cover(): void {
  const band = document.querySelector<HTMLElement>('.band');
  if (!band) return;
  const media = band.querySelector<HTMLElement>('[data-band-media]');
  const dim = band.querySelector<HTMLElement>('[data-band-dim]');
  const tl = gsap.timeline({
    defaults: { ease: 'none', duration: 1 },
    scrollTrigger: { trigger: band, start: 'top top', end: 'bottom top', scrub: true },
  });
  tl.fromTo(band, { scale: 1 }, { scale: 0.94, transformOrigin: '50% 100%' }, 0);
  if (media) tl.fromTo(media, { yPercent: 0 }, { yPercent: 12 }, 0);
  if (dim) tl.fromTo(dim, { opacity: 0 }, { opacity: 0.45 }, 0);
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

/**
 * 서킷 띠 하나에 타임라인 하나(scrub true / 휴대폰 1, ease none): 띠가 화면 아래로 들어와(top bottom) 위로 빠질 때(bottom top)까지.
 * 앞 25% 동안 칼날 클립이 왼쪽부터 열리고(banner.ts와 같은 기울기 · 같은 꼭짓점 순서) 사진이 1.1 → 1.
 * 클립 값은 함수로 넘겨 크기가 바뀌면(refresh) 기울기를 다시 잰다.
 */
function circuits(desktop: boolean): void {
  const clipOk = CSS.supports('clip-path', 'polygon(0% 0%, 100% 0%, 100% 100%)');
  for (const band of gsap.utils.toArray<HTMLElement>('.circuit')) {
    const media = band.querySelector<HTMLElement>('[data-circuit]');
    const img = media?.querySelector('img');
    if (!media || !img) continue;
    const tl = gsap.timeline({
      defaults: { ease: 'none' },
      scrollTrigger: { trigger: band, start: 'top bottom', end: 'bottom top', scrub: desktop ? true : 1, invalidateOnRefresh: true },
    });
    if (clipOk) {
      tl.fromTo(
        media,
        { clipPath: () => clips(media).hiddenLeft },
        { clipPath: () => clips(media).fullFromLeft, duration: 0.25 },
        0,
      );
    }
    tl.fromTo(img, { scale: 1.1 }, { scale: 1, duration: 0.25 }, 0);
    if (desktop) tl.fromTo(img, { yPercent: -8 }, { yPercent: 8, duration: 1 }, 0);
    // 타임라인 길이를 1로 맞춘다(패럴랙스가 없어도 클립이 앞 25%에 오게).
    if (tl.duration() < 1) tl.set({}, {}, 1);
  }
}

/**
 * 칸 제목의 줄마다 블록 와이프(Lando Norris). 아직 돌지 않은 제목은 글꼴이 바뀌면(preview:font) 줄 폭을 다시 재서 새로 만든다.
 * 블록은 줄 안이 아니라 제목 바로 안에 둔다(줄을 opacity로 숨기는 동안 블록까지 숨지 않게). 정리 함수는 matchMedia가 부른다.
 */
function headings(): () => void {
  // pending: 아직 돌지 않은 제목. live: 다 끝나 되돌리기 전인 모든 제목(돌고 있는 것 포함) — 정리 때 모두 되돌린다.
  const pending = new Map<HTMLElement, () => void>();
  const live = new Map<HTMLElement, () => void>();
  const build = (h2: HTMLElement): void => {
    const split = SplitText.create(h2, { type: 'lines', linesClass: 'wipe-line' });
    const lines = split.lines as HTMLElement[];
    if (!lines.length) {
      split.revert();
      return;
    }
    gsap.set(h2, { position: 'relative' });
    const box = h2.getBoundingClientRect();
    const range = document.createRange();
    const blocks = lines.map((line) => {
      range.selectNodeContents(line);
      const text = range.getBoundingClientRect();
      const lineBox = line.getBoundingClientRect();
      const block = document.createElement('span');
      block.className = 'wipe-block';
      block.setAttribute('aria-hidden', 'true');
      block.style.cssText = `left:${text.left - box.left}px;top:${lineBox.top - box.top}px;width:${text.width}px;height:${lineBox.height}px`;
      h2.append(block);
      return block;
    });
    const tl = gsap.timeline({
      // 돌기 시작한 제목은 다시 만들지 않는다(글꼴이 바뀌어도 끝까지 돌고 되돌린다).
      scrollTrigger: { trigger: h2, start: 'top 85%', once: true, onEnter: () => pending.delete(h2) },
      onComplete: () => done(),
    });
    function done(): void {
      live.delete(h2);
      tl.scrollTrigger?.kill();
      tl.kill();
      for (const b of blocks) b.remove();
      split.revert();
      gsap.set(h2, { clearProps: 'position' });
    }
    gsap.set(lines, { opacity: 0 });
    gsap.set(blocks, { scaleX: 0, transformOrigin: '0% 50%' });
    lines.forEach((line, i) => {
      const at = i * 0.08;
      tl.to(blocks[i], { scaleX: 1, duration: 0.35, ease: 'expo.inOut' }, at)
        .set(line, { opacity: 1 }, at + 0.35)
        .set(blocks[i], { transformOrigin: '100% 50%' }, at + 0.35)
        .to(blocks[i], { scaleX: 0, duration: 0.35, ease: 'expo.inOut' }, at + 0.35);
    });
    pending.set(h2, done);
    live.set(h2, done);
  };

  const all = gsap.utils.toArray<HTMLElement>('.block__head h2').filter((h) => !h.hasAttribute('data-records-title'));
  for (const h2 of all) build(h2);

  // 글꼴이 바뀌거나 폭이 바뀌면 줄 나눔이 바뀐다: 아직 돌지 않은 제목만 되돌린 뒤 다시 만든다(이미 돈 제목은 그냥 글이다).
  const rebuild = (): void => {
    for (const [h2, undo] of [...pending]) {
      undo();
      pending.delete(h2);
      build(h2);
    }
    ScrollTrigger.refresh();
  };
  let lastW = window.innerWidth;
  let wait = 0;
  const onResize = (): void => {
    if (window.innerWidth === lastW) return;
    lastW = window.innerWidth;
    window.clearTimeout(wait);
    wait = window.setTimeout(rebuild, 200);
  };
  // 웹 글꼴(Pretendard 조각, 제목 글꼴)이 처음 잰 뒤에 오면 줄 폭이 바뀐다: 아직 돌지 않은 제목을 다시 잰다.
  let alive = true;
  // Pretendard 조각은 스크롤하며 여러 번 도착한다: 0.2초 묶어서 한 번만 다시 잰다(onResize와 같은 방식).
  const onFonts = (): void => {
    if (!alive || !pending.size) return;
    window.clearTimeout(wait);
    wait = window.setTimeout(rebuild, 200);
  };
  const fonts = document.fonts as FontFaceSet | undefined;
  fonts?.ready.then(onFonts);
  fonts?.addEventListener('loadingdone', onFonts);
  window.addEventListener('preview:font', rebuild);
  window.addEventListener('resize', onResize);
  return () => {
    alive = false;
    fonts?.removeEventListener('loadingdone', onFonts);
    window.removeEventListener('preview:font', rebuild);
    window.removeEventListener('resize', onResize);
    window.clearTimeout(wait);
    for (const undo of [...live.values()]) undo();
    live.clear();
    pending.clear();
    // 돌던 중 되돌린 제목의 블록이 남지 않게(빨간 막대 · 흰 막대가 화면에 남는 일 방지).
    document.querySelectorAll('.wipe-block').forEach((b) => b.remove());
  };
}

/** Lenis(Horeca 방식): gsap.ticker가 돌리고, 스크롤마다 ScrollTrigger를 갱신한다. 꺼질 때 원래대로 돌린다. */
function smoothScroll(): () => void {
  // 창(<dialog>) 위의 휠은 브라우저에 맡긴다: Lenis가 가져가면 창 안의 긴 글이 내려가지 않는다
  const instance = new Lenis({ lerp: 0.1, smoothWheel: true, anchors: true, prevent: (n) => n.tagName === 'DIALOG' });
  instance.on('scroll', ScrollTrigger.update);
  const tick = (time: number): void => instance.raf(time * 1000);
  gsap.ticker.add(tick);
  gsap.ticker.lagSmoothing(0);
  lenis = instance;
  return () => {
    gsap.ticker.remove(tick);
    gsap.ticker.lagSmoothing(500, 33);
    instance.destroy();
    lenis = null;
  };
}
