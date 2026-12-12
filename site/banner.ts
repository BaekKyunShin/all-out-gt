/**
 * 첫 화면 시네마 띠: 글 없는 게임 화면 셋(차고의 흰색 부가티 · 크레센트 베이의 노을 · 해 지는 도심). B안의 회전을 그대로 가져왔다.
 * 로고·한 줄·버튼은 띠 위에 고정이고, 여기서는 사진만 바꾼다.
 * 첫 장만 바로 받고, 둘째·셋째 장은 페이지가 다 뜬 뒤 한가할 때(늦어도 처음 넘기기 전) data-src를 src로 옮겨 받는다.
 *
 * - 오른쪽 아래 얇은 막대로 직접 고른다(화살표·Home·End). 고른 막대가 차오르면(7초, CSS 애니메이션) 다음 사진으로.
 *   사진은 1.2초 동안 겹쳐 흐려지며 바뀌고, 머무는 동안 1.06에서 제자리로 천천히 다가온다(site.css).
 * - 멈춤 버튼, 마우스를 올리거나 키보드 초점이 배너 안에 있을 때, 브라우저 탭이 가려졌을 때, 배너가 화면 밖에 있을 때는 멈춘다.
 * - 저절로 넘어가는 동안에는 화면 읽기 프로그램에 알리지 않고(aria-live off), 멈춰 있을 때만 바뀐 사진을 알린다.
 * - 움직임을 줄인 화면에서는 막대 애니메이션 자체가 없어(site.css) 저절로 넘어가지 않는다.
 * 스크립트가 없으면 첫 사진만 보인다.
 */
export function mountBanner(): void {
  const banner = document.querySelector<HTMLElement>('[data-banner]');
  const nav = banner?.querySelector<HTMLElement>('[data-banner-nav]');
  if (!banner || !nav) return;
  const slides = [...banner.querySelectorAll<HTMLElement>('[data-slide]')];
  const tabs = [...nav.querySelectorAll<HTMLButtonElement>('[data-slide-tab]')];
  const pause = nav.querySelector<HTMLButtonElement>('[data-slide-pause]');
  const live = banner.querySelector<HTMLElement>('[data-slides]');
  if (slides.length < 2 || slides.length !== tabs.length) return;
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
  let current = 0;
  let started = false;
  let userPaused = false;
  let hover = false;
  let focus = false;
  let hiddenTab = document.hidden;
  let offscreen = false;

  const holdState = (): void => {
    const held = userPaused || hover || focus || hiddenTab || offscreen || reduce.matches;
    nav.dataset.held = held ? '1' : '';
    live?.setAttribute('aria-live', held ? 'polite' : 'off');
    if (pause) {
      pause.setAttribute('aria-label', userPaused ? '화면 넘기기 다시 시작' : '화면 넘기기 멈추기');
      pause.dataset.paused = userPaused ? '1' : '';
      pause.hidden = reduce.matches;
    }
  };

  const show = (i: number, moveFocus: boolean): void => {
    current = (i + slides.length) % slides.length;
    load(slides[current]);
    if (started) load(slides[(current + 1) % slides.length]); // 다음 장을 미리

    slides.forEach((s, k) => {
      const on = k === current;
      s.classList.toggle('is-on', on);
      s.inert = !on;
    });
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
  // 막대는 띠 안에 있으니 띠 하나에만 건다(두 번 받지 않게).
  banner.addEventListener('pointerenter', (e) => {
    if (e.pointerType === 'mouse') {
      hover = true;
      holdState();
    }
  });
  banner.addEventListener('pointerleave', () => {
    hover = false;
    holdState();
  });
  banner.addEventListener('focusin', () => {
    focus = true;
    holdState();
  });
  banner.addEventListener('focusout', (e) => {
    const to = e.relatedTarget as Node | null;
    focus = !!to && banner.contains(to);
    holdState();
  });
  reduce.addEventListener('change', holdState);
  document.addEventListener('visibilitychange', () => {
    hiddenTab = document.hidden;
    holdState();
  });
  if ('IntersectionObserver' in window) {
    new IntersectionObserver(([entry]) => {
      offscreen = !entry!.isIntersecting;
      holdState();
    }).observe(banner);
  }

  show(0, false);
  started = true;
  holdState();
}
