/**
 * 「게임 화면」 기운 스크린샷 띠(D2+안에서 D4안으로 옮김, 5인 검토 뒤 조작법과 자주 묻는 질문 사이). 스크롤 빠르기는 D4의 하나뿐인 Lenis가 돌리는
 * ScrollTrigger에서 읽는다(motion.ts: lenis.on('scroll', ScrollTrigger.update)). 흐름 자체는 CSS가 한다(site.css의 .marquee, Magic UI Marquee 값). 이 모듈은 네 가지만 한다.
 *
 * 1) 한 바퀴 시간: motion-primitives Infinite Slider처럼 duration = 거리 ÷ 속도. 거리는 줄 하나의 너비 + 칸 사이(--gap),
 *    속도는 SPEED(Mario Kart World 띠에서 잰 80–90 px/s에서 시작해 사용자가 두 번 올렸다). 휴대폰(767px 이하)은 화면이 좁아 같은 속도가 네 배쯤 빨라 보이므로 SPEED_PHONE.
 *    너비는 한 번 재고, 크기가 바뀔 때(ResizeObserver)만 다시 잰다.
 * 2) 스크롤하는 동안만 조금 빨라진다(research/motion-references.md P6의 scroll kick). 방향은 바꾸지 않는다(MKW 띠는 늘 한 방향).
 *    데스크톱(마우스 · 1024px 이상)에서만, 띠가 화면에 걸린 동안 ScrollTrigger onUpdate의 getVelocity()로 빠르기를 1 + |v| / 4500(최대 1.25배)로 올리고,
 *    스크롤이 멈추면 gsap.quickTo로 보통 빠르기(1)로 0.8s power3.out에 맞춰 돌아온다. CSS 애니메이션의 빠르기(Web Animations)는 updatePlaybackRate로
 *    바꾼다(재생 위치를 맞춰 가며 바꿔 사진이 튀지 않는다. 없는 브라우저는 playbackRate). 0.01보다 작은 변화는 건너뛴다(매 프레임 쓰지 않게).
 *    5인 검토(2026-12-13): 2배(170 px/s)는 사진이 휙 지나가 눈이 따라가지 못했고, 터치 스크롤은 관성이 커서 늘 빨라진 채였다. 그래서 약하게 하고 터치에서는 뺐다.
 *    보통 빠르기를 130 px/s로 올리면서(2026-12-26) 상한을 1.4배 → 1.25배로 낮췄다: 가장 빠를 때도 그 170 px/s를 넘지 않게.
 *    띠가 화면 밖에 있는 동안은 흐름을 멈춘다(onToggle, 인라인 --play: paused). 안 보이는 애니메이션에 힘을 쓰지 않는다.
 * 3) 멈춤 버튼: 5초 넘게 스스로 움직이는 내용은 멈출 수 있어야 한다(WCAG 2.2.2). 키보드로 띠에 들어오면 멈추는 것은 CSS가 한다
 *    (마우스를 올려도 멈추지 않는다: 스크롤 중 커서 밑을 지나며 멈춰 버린다).
 * 4) 들어오는 움직임(D5안, 데스크톱만): 띠가 화면 아래에서 들어와 가운데에 올 때까지 기울기 -2° → -6°, 크기 1.04배 → 1배로 스크롤에 맞춰(scrub) 자리 잡는다.
 *    다른 칸의 들어오는 움직임(서킷 띠 클립)과 같은 scrub true · ease none. 흐르는 줄(.marquee__track의 CSS 애니메이션)이 아니라 띠 전체(.marquee)의
 *    --tilt · --zoom만 바꾸므로 흐름과 부딪치지 않는다. 휴대폰 · 좁은 창 · 움직임을 줄인 화면에서는 처음부터 -6° · 1배.
 *
 * 흐름은 이 모듈이 data-ready를 붙인 뒤에만 켜진다(스크립트가 없으면 멈춘 띠). 움직임을 줄인 화면에서는 CSS가 흐름을 끄고, 이 모듈의 스크롤 연동도 붙지 않는다.
 */
import { gsap } from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import { onEnd } from './life';

const SPEED = 130; // px/s(사용자 고름 85 → 100 → 130 — 마지막은 사진이 일곱 장이 된 2026-12-26)
const SPEED_PHONE = 69; // px/s, 767px 이하(데스크톱과 같은 비율로 45 → 53 → 69)
const KICK = 4500; // getVelocity(px/s)를 빠르기로 바꾸는 나눗수: 보통 휠 스크롤(2–4천 px/s)이면 상한(MAX)에 닿는다
const MAX = 1.25; // 스크롤 중 최대 1.25배(≈ 163 px/s)

let measure: (() => void) | null = null;

/** 글꼴이 바뀌는 등 칸 너비가 바뀔 수 있을 때 한 바퀴 시간을 다시 잰다. */
export function remeasureMarquee(): void {
  measure?.();
}

export function mountMarquee(): void {
  const root = document.querySelector<HTMLElement>('[data-gallery]');
  const band = root?.querySelector<HTMLElement>('[data-marquee]');
  if (!root || !band) return;
  const tracks = [...band.querySelectorAll<HTMLElement>('.marquee__track')];

  const phone = window.matchMedia('(max-width: 767px)');
  measure = (): void => {
    const gap = parseFloat(getComputedStyle(band).getPropertyValue('--gap')) || 16;
    const speed = phone.matches ? SPEED_PHONE : SPEED;
    for (const t of tracks) t.style.setProperty('--dur', `${((t.offsetWidth + gap) / speed).toFixed(2)}s`);
  };
  measure();
  const sized = new ResizeObserver(() => measure?.());
  sized.observe(band);

  // 멈춤 버튼. 누른 멈춤은 스크롤 속도 흐름보다 앞선다(CSS의 animation-play-state가 멈추게 한다).
  const pause = root.querySelector<HTMLButtonElement>('[data-marquee-pause]');
  pause?.addEventListener('click', () => {
    const on = root.dataset.paused !== '1';
    root.dataset.paused = on ? '1' : '';
    pause.dataset.paused = on ? '1' : '';
    pause.setAttribute('aria-label', on ? '사진 흐름 다시 시작' : '사진 흐름 멈추기');
  });

  // 잰 시간이 들어간 뒤에 흐름을 켠다(CSS: .gallery[data-ready='1'] .marquee__track).
  root.dataset.ready = '1';

  gsap.registerPlugin(ScrollTrigger);
  const mm = gsap.matchMedia();
  onEnd(() => {
    sized.disconnect();
    mm.revert();
  });
  mm.add('(prefers-reduced-motion: no-preference)', () => {
    const rate = { v: 1 };
    let shown = 1;
    const apply = (): void => {
      // 0.01보다 작은 변화는 건너뛴다. 끝값 1은 늘 쓴다(스크롤이 멈추면 정확히 보통 빠르기로).
      if (Math.abs(rate.v - shown) < 0.01 && rate.v !== 1) return;
      shown = rate.v;
      for (const t of tracks)
        for (const a of t.getAnimations()) {
          if (typeof a.updatePlaybackRate === 'function') a.updatePlaybackRate(rate.v);
          else a.playbackRate = rate.v;
        }
    };
    const ease = gsap.quickTo(rate, 'v', { duration: 0.8, ease: 'power3.out', onUpdate: apply });
    // 스크롤이 멈춘 뒤(마지막 onUpdate에서 0.1초) 보통 빠르기로 돌린다.
    const settle = gsap.delayedCall(0.1, () => ease(1)).pause();
    // 빠르기 올림은 마우스로 보는 데스크톱만. 터치 · 좁은 창에서는 늘 보통 빠르기.
    const desk = window.matchMedia('(hover: hover) and (pointer: fine) and (min-width: 1024px)');
    // 들어오는 움직임(데스크톱만). 창 크기가 바뀌어 데스크톱이 아니게 되면 끈다(gsap.matchMedia가 정리).
    const enter = gsap.matchMedia();
    enter.add('(hover: hover) and (pointer: fine) and (min-width: 1024px)', () => {
      gsap.fromTo(
        band,
        { '--tilt': '-2deg', '--zoom': 1.04 },
        {
          '--tilt': '-6deg',
          '--zoom': 1,
          ease: 'none',
          scrollTrigger: { trigger: band, start: 'top bottom', end: 'center center', scrub: true, invalidateOnRefresh: true },
        },
      );
      return () => {
        band.style.removeProperty('--tilt');
        band.style.removeProperty('--zoom');
      };
    });
    const show = (on: boolean): void => {
      if (on) band.style.removeProperty('--play');
      else band.style.setProperty('--play', 'paused');
    };
    const st = ScrollTrigger.create({
      trigger: band,
      start: 'top bottom',
      end: 'bottom top',
      onToggle: (self) => show(self.isActive),
      onUpdate: (self) => {
        if (!desk.matches) return;
        ease(gsap.utils.clamp(1, MAX, 1 + Math.abs(self.getVelocity()) / KICK));
        settle.restart(true);
      },
    });
    show(st.isActive);
    return () => {
      enter.revert();
      st.kill();
      settle.kill();
      band.style.removeProperty('--play');
      rate.v = 1;
      apply();
    };
  });
}
