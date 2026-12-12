/**
 * 포털형 첫 화면의 움직임. 모두 레퍼런스에서 가져온 값이다(/mnt/project-files/racing-site/research/motion-references.md).
 *
 * - P1 출발 신호 인트로(배너): 빨간 판이 걷히며(clip-path, 1s expo.inOut) 출발 신호 다섯 개가 steps(5)로 켜지고,
 *   (0.6초, 판이 걷히는 데 1초) 한 줄 소개가 글자 단위로 마스크에서 올라온다(yPercent 110 → 0, 1s, stagger 0.02, expo.out). 시작 버튼은 맨 끝(0.6s power3.out).
 *   그림을 기다려도 1.2초를 넘기지 않는다. 가짜 로딩은 없다.
 * - P3 제목 마스크(소식·내 기록·랭킹·트랙·조작법 등 h2): 단어 단위, yPercent 110 → 0, 1s, stagger 0.05, expo.out, 한 번만.
 * - P5 이미지 클립(트랙·조작법 사진): inset(100% 0 0 0) → inset(0), 1s expo.inOut + 안쪽 그림 scale 1.25 → 1, 1.4s expo.out, 한 번만.
 * - 목록 줄(소식): 처음 보일 때 한 번, 줄마다 0.04초 차이로 마스크에서 올라온다(P3의 lines 값: yPercent 105, 0.9s, expo.out).
 * - P10 시작 버튼: 기울인 버튼 + 글자 굴림(CSS, site.css) + 자석 끌림(마우스 기기, 0.35·100px, quickTo 0.5s, 놓으면 elastic 1.2s).
 * - Lenis 부드러운 스크롤: 마우스·트랙패드 기기만.
 *
 * 움직임을 줄인 화면, 터치 기기의 hover 효과, 스크립트가 없는 경우에는 처음부터 다 보인다(gsap.matchMedia).
 */
import { gsap } from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import { SplitText } from 'gsap/SplitText';
import Lenis from 'lenis';

const Q = {
  motion: '(prefers-reduced-motion: no-preference)',
  fine: '(hover: hover) and (pointer: fine)',
};

export function startMotion(): void {
  gsap.registerPlugin(ScrollTrigger, SplitText);
  const root = document.documentElement;
  rollLabels();
  const mm = gsap.matchMedia();

  mm.add({ motion: Q.motion, fine: Q.fine }, (ctx) => {
    const { motion, fine } = ctx.conditions as { motion: boolean; fine: boolean };
    if (!motion) {
      root.classList.remove('intro');
      return;
    }
    intro(() => root.classList.remove('intro'));
    headings();
    images();
    newsRows();

    if (!fine) return;
    const lenis = new Lenis({ lerp: 0.1, anchors: { offset: -88 } });
    lenis.on('scroll', ScrollTrigger.update);
    const tick = (t: number): void => lenis.raf(t * 1000);
    gsap.ticker.add(tick);
    gsap.ticker.lagSmoothing(0);
    const cta = document.querySelector<HTMLElement>('[data-hero-cta]');
    const unMagnet = cta && root.dataset.platform === 'desktop' ? magnetic(cta) : undefined;
    return () => {
      gsap.ticker.remove(tick);
      lenis.destroy();
      unMagnet?.();
    };
  });
}

/** P1. 배너 등장. 미리 숨긴 상태(html.intro, 머리 인라인 스크립트)를 gsap 시작 상태로 넘긴 뒤 푼다. */
function intro(reveal: () => void): void {
  const banner = document.querySelector<HTMLElement>('[data-intro]');
  // 같은 탭에서 다시 열면(게임에서 돌아올 때 등) 건너뛴다(P1 참고: 다시 온 방문에는 판을 생략).
  if (!banner || document.documentElement.dataset.intro !== '1') return reveal();
  try {
    sessionStorage.setItem('aogt:intro', '1');
  } catch {
    /* 저장이 막힌 브라우저: 매번 보여도 괜찮다 */
  }
  const panel = banner.querySelector<HTMLElement>('.banner__panel');
  const lights = banner.querySelectorAll<HTMLElement>('.lights i');
  const logo = banner.querySelector<HTMLElement>('.banner__logo');
  const line = banner.querySelector<HTMLElement>('[data-intro-title]');
  const sub = banner.querySelector<HTMLElement>('[data-intro-sub]');
  const chip = banner.querySelector<HTMLElement>('.banner__chip');
  const cta = document.querySelector<HTMLElement>('.start [data-hero-cta]');

  const chars = line ? SplitText.create(line, { type: 'words,chars', mask: 'chars' }).chars : [];
  const subLines = sub ? SplitText.create(sub, { type: 'lines', mask: 'lines' }).lines : [];
  gsap.set(panel, { display: 'grid', clipPath: 'inset(0% 0% 0% 0%)' });
  gsap.set(lights, { opacity: 0.18 });
  gsap.set(chars, { yPercent: 110 });
  gsap.set(subLines, { yPercent: 105 });
  gsap.set([logo, chip], { autoAlpha: 0 });
  if (cta) gsap.set(cta, { autoAlpha: 0, y: 12 });
  reveal();

  const tl = gsap.timeline({ paused: true });
  // 출발 신호 다섯 개가 0.6초 동안 하나씩 켜진다(steps(5)를 등 하나에 한 칸씩). 판은 마지막 등이 켜질 즈음 걷히기 시작한다.
  tl.to(lights, { opacity: 1, duration: 0.12, ease: 'steps(1)', stagger: 0.12 })
    .to(panel, { clipPath: 'inset(0% 0% 100% 0%)', duration: 1, ease: 'expo.inOut' }, 0.45)
    .to([logo, chip], { autoAlpha: 1, duration: 0.6, ease: 'power3.out' }, '-=0.6')
    .to(chars, { yPercent: 0, duration: 1, stagger: 0.02, ease: 'expo.out' }, '-=0.65')
    .to(subLines, { yPercent: 0, duration: 0.9, stagger: 0.04, ease: 'expo.out' }, '-=0.8')
    .set(panel, { display: 'none' });
  if (cta) tl.to(cta, { autoAlpha: 1, y: 0, duration: 0.6, ease: 'power3.out', clearProps: 'transform,opacity,visibility' }, '-=0.6');

  const img = banner.querySelector<HTMLImageElement>('.banner__media img');
  const ready = img && !img.complete ? new Promise<void>((r) => img.addEventListener('load', () => r(), { once: true })) : Promise.resolve();
  void Promise.race([ready, new Promise<void>((r) => setTimeout(r, 1200))]).then(() => tl.play());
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
          scrollTrigger: { trigger: el, start: 'top 80%', once: true },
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
      .fromTo(wrap, { clipPath: 'inset(100% 0% 0% 0%)' }, { clipPath: 'inset(0% 0% 0% 0%)', duration: 1, ease: 'expo.inOut' })
      .fromTo(img, { scale: 1.25 }, { scale: 1, duration: 1.4, ease: 'expo.out' }, 0);
  }
}

/** 소식 줄: 목록이 처음 보일 때 한 번, 줄마다 조금씩 늦게 마스크에서 올라온다. */
function newsRows(): void {
  const list = document.querySelector<HTMLElement>('[data-news]');
  if (!list) return;
  const inner = gsap.utils.toArray<HTMLElement>('[data-news] .news__row > a');
  gsap.from(inner, {
    yPercent: 105,
    duration: 0.9,
    stagger: 0.04,
    ease: 'expo.out',
    scrollTrigger: { trigger: list, start: 'top 85%', once: true },
  });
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
      ch.textContent = c === ' ' ? ' ' : c;
      ch.dataset.c = ch.textContent;
      ch.style.setProperty('--i', String(i));
      box.append(ch);
      vis.append(box);
    });
    label.replaceChildren(sr, vis);
  }
}
