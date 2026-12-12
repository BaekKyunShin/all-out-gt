/**
 * 포털형 첫 화면의 움직임. 값은 모두 레퍼런스에서 가져왔다(/mnt/project-files/racing-site/research/motion-references.md).
 * 1차 검토(2026-12-12)에서 가벼워 보이는 움직임(기울인 버튼·딱딱한 그림자·글자 굴림·자석 끌림·부드러운 스크롤·아래 제목 마스크)은 뺐다.
 *
 * - 첫 화면 등장(시네마 띠, research/hero-references.md 3절): 사진 묶음이 천천히 다가오고(scale 1.08 → 1, 1.6s, expo.out) 멈춘다.
 *   사진마다의 자리 잡기(transform)와 머무는 동안의 확대(scale 속성)는 site.css가 각 사진에 따로 걸고, 등장은 그 바깥 묶음([data-slides])에 건다.
 *   그 위 글(로고 · 한 줄 · 버튼)이 차례로 올라오고(y 24 → 0, 0.8s, expo.out, 0.06초 간격, 0.1초에 시작),
 *   기록 띠 칸이 한 번 떠오른다(y 16 → 0, 0.7s, power3.out, 0.06초 간격, 0.45초에 시작). 시작 버튼은 0.3초 안에 보이기 시작한다.
 *   이 탭에서 처음 열 때만, 페이지를 연 지 0.5초 안에 이 모듈이 왔을 때만 돈다(늦으면 건너뛰고, 스크립트가 실패해도 머리 스크립트가 1.2초 뒤에 보인다).
 * - 띠 패럴랙스(데스크톱 1024px 이상만): 스크롤하면 사진이 yPercent 0 → 12로 천천히 내려가고 바탕색 막이 0 → 0.45로 짙어진다(scrub).
 * - P5 이미지 클립(조작법 사진): inset(100% 0 0 0) → inset(0), 1s expo.inOut + 안쪽 그림 scale 1.25 → 1, 1.4s expo.out, 한 번만.
 *   끝나면 transform을 지워 CSS의 hover 확대(`scale` 속성)와 겹치지 않게 한다.
 *
 * - 서킷 띠(D3안): 띠가 화면 아래 85%에 닿으면 사진이 P5와 같은 클립(inset(100% 0 0 0) → 0, 1s expo.inOut)으로 한 번 열리고
 *   안쪽 사진은 scale 1.2 → 1(1.4s expo.out), 사진 아래 이름·길이는 0.35초 뒤 y 24 → 0(0.8s expo.out, 0.06초 간격, 첫 화면 글과 같은 값).
 *   데스크톱(1024px 이상)에서는 스크롤 동안 사진이 yPercent −8 → 8로 띠보다 느리게 지나간다(scrub, Stas Bondar 사례의 패럴랙스).
 *
 * 움직임을 줄인 화면, 스크립트가 없는 경우에는 처음부터 다 보인다.
 */
import { gsap } from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';

const MOTION = '(prefers-reduced-motion: no-preference)';

export function startMotion(): void {
  gsap.registerPlugin(ScrollTrigger);
  const root = document.documentElement;
  const mm = gsap.matchMedia();

  // 등장 움직임: 움직임을 줄이지 않은 모든 기기.
  mm.add(MOTION, () => {
    intro();
    images();
    circuits();
  });
  // 띠 패럴랙스: 데스크톱 너비만(휴대폰에서는 사진이 글 위에 따로 있다).
  mm.add(`${MOTION} and (min-width: 1024px)`, () => {
    bandParallax();
    circuitParallax();
  });
  mm.add('(prefers-reduced-motion: reduce)', () => {
    root.classList.remove('intro');
    delete root.dataset.intro;
  });
}

/** 내 기록처럼 높이가 바뀌는 내용을 다시 그린 뒤 스크롤 위치 계산을 맞춘다. */
export function refreshMotion(): void {
  ScrollTrigger.refresh();
}

/** 첫 화면 등장. 머리 스크립트가 숨긴 글과 칸(html.intro)을 gsap 시작 상태로 넘긴 뒤 푼다. */
function intro(): void {
  const root = document.documentElement;
  const cover = document.querySelector<HTMLElement>('[data-intro]');
  // 머리 스크립트의 1.2초가 먼저 지났거나 페이지를 연 지 0.5초가 넘었으면 건너뛴다(늦게 온 등장은 시작 버튼만 늦출 뿐이다).
  if (!cover || root.dataset.intro !== '1' || !root.classList.contains('intro') || performance.now() > 500) {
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
  const img = cover.querySelector<HTMLElement>('[data-slides]');
  const hero = cover.querySelector<HTMLElement>('.hero');
  const parts = hero ? [...hero.children].filter((el) => getComputedStyle(el).display !== 'none') : [];
  const cells = cover.querySelectorAll<HTMLElement>('.strip__cell');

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

/** 띠 패럴랙스: 사진은 띠보다 천천히 올라가고(아래로 12%), 위에 바탕색 막이 조금씩 짙어진다. 띠 윗변이 화면 위에 닿을 때부터 띠가 다 지나갈 때까지. */
function bandParallax(): void {
  const band = document.querySelector<HTMLElement>('.band');
  const media = band?.querySelector<HTMLElement>('[data-band-media]');
  const dim = band?.querySelector<HTMLElement>('[data-band-dim]');
  if (!band || !media) return;
  const st = { trigger: band, start: 'top top', end: 'bottom top', scrub: true };
  gsap.fromTo(media, { yPercent: 0 }, { yPercent: 12, ease: 'none', scrollTrigger: st });
  if (dim) gsap.fromTo(dim, { opacity: 0 }, { opacity: 0.45, ease: 'none', scrollTrigger: { ...st } });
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

/** 서킷 띠: 사진이 한 번 열리는 클립 + 안쪽 사진이 제자리로 + 사진 아래 이름·길이가 뒤따라 올라온다. clip-path를 못 쓰면 건너뛴다(그대로 보인다).
 *  이름·길이는 opacity로만 숨긴다(visibility를 숨기면 그동안 제목 이동·Tab에서 빠진다). */
function circuits(): void {
  if (!CSS.supports('clip-path', 'inset(0)')) return;
  for (const band of gsap.utils.toArray<HTMLElement>('.circuit')) {
    const media = band.querySelector('[data-circuit]');
    const img = media?.querySelector('img');
    const text = band.querySelector('.circuit__text');
    const parts = text ? [...text.children] : [];
    if (!media || !img) continue;
    gsap
      .timeline({ scrollTrigger: { trigger: band, start: 'top 85%', once: true } })
      .fromTo(
        media,
        { clipPath: 'inset(100% 0% 0% 0%)' },
        { clipPath: 'inset(0% 0% 0% 0%)', duration: 1, ease: 'expo.inOut', clearProps: 'clipPath' },
      )
      .fromTo(img, { scale: 1.2 }, { scale: 1, duration: 1.4, ease: 'expo.out' }, 0)
      .fromTo(
        parts,
        { opacity: 0, y: 24 },
        { opacity: 1, y: 0, duration: 0.8, ease: 'expo.out', stagger: 0.06, clearProps: 'opacity,transform' },
        0.35,
      );
  }
}

/** 서킷 띠 패럴랙스: 사진(띠보다 120% 높게 깔림)이 띠가 화면을 지나는 동안 yPercent −8 → 8. scale은 위 열림이 쓰므로 건드리지 않는다. */
function circuitParallax(): void {
  for (const img of gsap.utils.toArray<HTMLElement>('[data-circuit] img')) {
    gsap.fromTo(
      img,
      { yPercent: -8 },
      { yPercent: 8, ease: 'none', scrollTrigger: { trigger: img.closest('.circuit'), start: 'top bottom', end: 'bottom top', scrub: true } },
    );
  }
}
