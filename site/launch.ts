/**
 * 「게임 시작」 덮개(site/index.html `[data-launch]`, site.css `.launch`): 누르면 히어로 사진이 그 자리에서 화면 가득 펼쳐지고(게임 로딩 화면과 같은 맞춤)
 * 로고가 게임 로고 자리로 옮겨 가며 막대가 선다 — 끝 모습이 게임 첫 로딩 화면(index.html #boot + #boot-art)과 같아, 페이지가 바뀌는 순간 그림이 바뀌지 않는다.
 * 같은 값인지는 site/launch.test.ts가 원본 파일끼리 견준다. 띠가 거의 안 보이거나(스크롤) 다른 사진이 떠 있으면 펼치지 않고 덮개가 그냥 서서히 선다.
 * 움직임을 줄인 화면은 덮개 없이 바로 넘어간다(site/main.ts).
 */
export type Box = { x: number; y: number; w: number; h: number };

/** 덮개를 켜고 이만큼 뒤에 넘어간다 — site.css 덮개 움직임(가장 긴 것 + 지연)이 다 끝난 뒤(launch.test가 지킨다). */
export const LAUNCH_MS = 240;
/** 보이는 띠가 이보다 낮으면 펼치지 않는다(머리띠 「게임 시작」·맨 아래 버튼 — 띠가 거의 화면 밖). */
export const MIN_MORPH_PX = 120;
/** 막대 조각이 한 번 흐르는 시간 = 게임 로딩 화면 막대(index.html boot-slide). */
export const BAR_PERIOD_MS = 1600;

/** 막대 조각의 시작 자리를 벽시계에 맞춘다(animation-delay 음수): 게임 로딩 화면도 같은 식이라 페이지가 바뀌어도 조각이 이어 흐른다. */
export function barPhase(now: number): string {
  return `${-(now % BAR_PERIOD_MS)}ms`;
}

/** object-position 계산값('62% 55%')을 0~1로. 백분율이 아닌 칸은 가운데. */
export function parsePosition(value: string): [number, number] {
  const part = (s: string | undefined): number => (s?.endsWith('%') ? parseFloat(s) / 100 : 0.5);
  const [x, y] = value.trim().split(/\s+/);
  return [part(x), part(y)];
}

/** object-fit: cover 그림이 그려지는 자리(상자 + 원본 크기 + 맞춤 자리). */
export function coverBox(box: Box, nw: number, nh: number, [px, py]: [number, number]): Box {
  const s = Math.max(box.w / nw, box.h / nh);
  const w = nw * s;
  const h = nh * s;
  return { x: box.x + (box.w - w) * px, y: box.y + (box.h - h) * py, w, h };
}

export function intersect(a: Box, b: Box): Box | null {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const r = Math.min(a.x + a.w, b.x + b.w);
  const bottom = Math.min(a.y + a.h, b.y + b.h);
  return r > x && bottom > y ? { x, y, w: r - x, h: bottom - y } : null;
}

/**
 * `from`을 `to`에 포개는 변환(같은 가로세로비). 변환을 받는 상자의 왼쪽 위가 `origin`(transform-origin 0 0)이고, 상자 안의 점은
 * 화면에서 origin + t + k·(p − origin)으로 간다. 사진 층은 화면 원점, 로고는 자기 자리.
 */
export function matchTransform(from: Box, to: Box, origin = { x: 0, y: 0 }): { k: number; tx: number; ty: number } {
  const k = to.w / from.w;
  return { k, tx: to.x - origin.x - (from.x - origin.x) * k, ty: to.y - origin.y - (from.y - origin.y) * k };
}

const px = (v: number): string => `${+v.toFixed(2)}px`;
const css = (t: { k: number; tx: number; ty: number }): string => `translate(${px(t.tx)}, ${px(t.ty)}) scale(${+t.k.toFixed(4)})`;
const inside = (a: Box, b: Box): boolean => a.x >= b.x && a.y >= b.y && a.x + a.w <= b.x + b.w && a.y + a.h <= b.y + b.h;

export interface MorphInput {
  /** 히어로 사진이 화면에 그려진 자리(잘리기 전 그림 전체). */
  hero: Box;
  /** 덮개 사진(화면 가득, 게임 로딩 화면 맞춤)이 그려지는 자리 = 사진 상자. */
  boot: Box;
  /** 띠가 화면에 보이는 자리(머리띠 아래). */
  visible: Box | null;
  view: { w: number; h: number };
  /** 히어로 로고 자리 → 덮개 로고(게임 로고 자리). */
  logo?: { from: Box; to: Box };
}

export interface MorphPlan {
  /** 사진 층의 처음 잘림(보이는 띠 자리). 끝은 inset(0). */
  clip: string;
  /** 사진의 처음 변환(히어로 사진에 포갬). 끝은 변환 없음. */
  transform: string;
  /** 로고의 처음 변환(히어로 로고에 포갬). 없으면 로고는 서서히 나타난다. */
  logo?: string;
}

export function planMorph({ hero, boot, visible, view, logo }: MorphInput): MorphPlan | null {
  if (!visible || visible.h < MIN_MORPH_PX) return null;
  const clip = `inset(${px(visible.y)} ${px(view.w - visible.x - visible.w)} ${px(view.h - visible.y - visible.h)} ${px(visible.x)})`;
  // 사진 상자는 cover 그림 자리 그대로다(openLaunch — 상자째 줄여도 그림이 상자에 잘려 좁아지지 않게). 그 왼쪽 위가 원점.
  const plan: MorphPlan = { clip, transform: css(matchTransform(boot, hero, boot)) };
  if (logo && inside(logo.from, visible)) plan.logo = css(matchTransform(logo.to, logo.from, logo.to));
  return plan;
}

const rect = (el: Element): Box => {
  const r = el.getBoundingClientRect();
  return { x: r.x, y: r.y, w: r.width, h: r.height };
};

/** 덮개 사진 상자: 게임 로딩 화면 사진(화면 가득 cover)이 그려지는 자리 그대로. 사진 후보는 모두 16:9(width·height 속성). */
function bootBox(launch: HTMLElement, art: HTMLImageElement): Box {
  const nw = Number(art.getAttribute('width')) || 16;
  const nh = Number(art.getAttribute('height')) || 9;
  return coverBox({ x: 0, y: 0, w: launch.clientWidth, h: launch.clientHeight }, nw, nh, parsePosition(getComputedStyle(art).objectPosition));
}

/** 지금 화면에서 펼침 계획을 짠다: 첫 장(덮개와 같은 사진)이 다 받아져 홀로 떠 있고 덮개 사진도 받아져 있을 때만. */
function planFromPage(launch: HTMLElement, art: HTMLImageElement, boot: Box): MorphPlan | null {
  const hero = document.querySelector<HTMLImageElement>('.slide.is-on .slide__img');
  const band = hero?.closest('.band');
  if (!hero || !band || !hero.complete || !hero.naturalWidth || document.querySelector('.slide.is-leaving')) return null;
  if (hero.getAttribute('srcset') !== art.getAttribute('srcset') || !art.complete || !art.naturalWidth) return null;
  // 히어로 사진: 상자 안 cover 자리를 화면 자리로(띠·사진의 확대 변환까지 — 가로세로 같은 비율).
  const r = rect(hero);
  const f = r.w / hero.offsetWidth;
  const local = coverBox(
    { x: 0, y: 0, w: hero.offsetWidth, h: hero.offsetHeight },
    hero.naturalWidth,
    hero.naturalHeight,
    parsePosition(getComputedStyle(hero).objectPosition),
  );
  const heroBox = { x: r.x + local.x * f, y: r.y + local.y * f, w: local.w * f, h: local.h * f };
  const view = { w: launch.clientWidth, h: launch.clientHeight };
  const top = Math.max(0, document.querySelector('.gnb')?.getBoundingClientRect().bottom ?? 0);
  const visible = intersect(rect(band), { x: 0, y: top, w: view.w, h: view.h - top });
  const from = document.querySelector('.hero__logo img');
  const to = launch.querySelector('.launch__mark img');
  const logo = from && to ? { from: rect(from), to: rect(to) } : undefined;
  return planMorph({ hero: heroBox, boot, visible, view, logo });
}

/**
 * 덮개를 켠다. 펼칠 수 있으면 처음 모습(히어로 사진·로고에 포갬)을 그린 뒤 끝 모습으로 옮겨 가게 한다(site.css 전환).
 * 문서에는 launching(스크롤 막기 — 스크롤바 칸은 그대로라 화면이 밀리지 않는다)과, 로고를 옮기면 launch-hero(히어로 글을 곧바로 숨김 —
 * 사진이 서서히 서는 사이 글·로고가 비쳐 두 겹으로 보이지 않게)를 붙인다.
 */
export function openLaunch(launch: HTMLElement): void {
  const root = document.documentElement;
  const layer = launch.querySelector<HTMLElement>('.launch__art');
  const art = layer?.querySelector<HTMLImageElement>('img');
  const logo = launch.querySelector<HTMLElement>('.launch__mark img');
  root.classList.add('launching');
  launch.style.setProperty('--boot-phase', barPhase(Date.now()));
  const boot = layer && art ? bootBox(launch, art) : null;
  if (art && boot) Object.assign(art.style, { left: px(boot.x), top: px(boot.y), width: px(boot.w), height: px(boot.h) });
  const plan = art && boot ? planFromPage(launch, art, boot) : null;
  launch.classList.toggle('is-morph', !!plan);
  launch.classList.toggle('is-logo', !!plan?.logo);
  root.classList.toggle('launch-hero', !!plan?.logo);
  if (plan && layer && art) {
    layer.style.clipPath = plan.clip;
    art.style.transform = plan.transform;
    if (plan.logo && logo) logo.style.transform = plan.logo;
    void getComputedStyle(layer).clipPath; // 처음 모습을 확정해야 끝 모습으로 「옮겨 가는」 전환이 선다
    void (logo && getComputedStyle(logo).transform);
  }
  launch.classList.add('is-on');
  if (layer && art) {
    layer.style.clipPath = '';
    art.style.transform = '';
  }
  if (logo) logo.style.transform = '';
}

/** 덮개를 걷는다(넘어가다 멈췄을 때·뒤로 가기로 돌아왔을 때) — 다음에 다시 켤 수 있게 처음 상태로. */
export function closeLaunch(launch: HTMLElement): void {
  launch.classList.remove('is-on', 'is-morph', 'is-logo');
  document.documentElement.classList.remove('launching', 'launch-hero');
}

/**
 * 덮개 사진을 미리 풀어 둔다(한가할 때 한 번): 숨은 그림은 처음 보일 때 풀려, 누른 첫 프레임이 늦거나 사진 층이 빌 수 있다.
 * 같은 사진이라 받기는 첫 장의 것을 그대로 쓴다.
 */
export function warmLaunch(launch: HTMLElement): void {
  launch.querySelector<HTMLImageElement>('.launch__art img')?.decode().catch(() => {});
}
