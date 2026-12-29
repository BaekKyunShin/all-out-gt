/**
 * 「게임 시작」 덮개(site/index.html `[data-launch]`, site.css `.launch`): 누르면 히어로 사진이 그 자리에서 화면 가득 펼쳐지고(게임 로딩 화면과 같은 맞춤)
 * 로고가 게임 로고 자리로 옮겨 가며 막대가 선다 — 끝 모습이 게임 첫 로딩 화면(index.html #boot + #boot-art)과 같아, 게임이 이어받는 순간(site/handover.ts) 그림이 바뀌지 않는다.
 * 같은 값인지는 site/launch.test.ts가 원본 파일끼리 견준다. 띠가 거의 안 보이거나(스크롤) 사진이 넘어가는 중이면 펼치지 않고 덮개가 그냥 서서히 선다.
 * 사진은 떠 있는 장을 따라간다(dressLaunch) — 누른 순간의 사진 이름을 게임에 넘겨(rememberPhoto) 로딩 화면도 그 사진으로 선다.
 * 누른 순간 전체 화면도 켜지므로 덮개가 선 동안 화면 크기가 바뀐다: 펼치는 중에는 fitLaunch가, 다 펼친 뒤에는 CSS가 맞춘다(settleLaunch).
 * 움직임을 줄인 화면은 펼치지 않고 바로 다 선다.
 */
export type Box = { x: number; y: number; w: number; h: number };

/** 덮개를 켜고 이만큼 뒤에 다 덮은 것으로 친다(그 밑에 게임을 세운다) — site.css 덮개 움직임(가장 긴 것 + 지연)이 다 끝난 뒤(launch.test가 지킨다). */
export const LAUNCH_MS = 240;
/** 보이는 띠가 이보다 낮으면 펼치지 않는다(머리띠 「게임 시작」·맨 아래 버튼 — 띠가 거의 화면 밖). */
export const MIN_MORPH_PX = 120;
/** 막대 조각이 한 번 흐르는 시간 = 게임 로딩 화면 막대(index.html boot-slide). */
export const BAR_PERIOD_MS = 1600;

/** 막대 조각의 시작 자리를 벽시계에 맞춘다(animation-delay 음수): 게임 로딩 화면도 같은 식이라 페이지가 바뀌어도 조각이 이어 흐른다. */
export function barPhase(now: number): string {
  return `${-(now % BAR_PERIOD_MS)}ms`;
}

/** 누른 지 이만큼 지나도 열리지 않으면 막대 옆에 한 줄이 드러난다(site.css .launch__slow · index.html .boot-slow — 빠른 PC는 그 전에 열린다). */
export const SLOW_MS = 5000;

/** 게임이 이어받을 때 그 한 줄을 더 늦출 시간(animation-delay): 누른 때(pressed)부터 센다. 이미 지났으면 음수라 처음부터 다 보인다. */
export function slowDelay(pressed: number, now: number): string {
  return `${SLOW_MS - (now - pressed)}ms`;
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

/** 떠 있던 사진의 이름을 게임에 넘기는 칸(sessionStorage — 이 탭에서만). 게임 index.html의 인라인 스크립트가 읽는다(launch.test가 같은 이름인지 본다). */
export const BOOT_PHOTO_KEY = 'apex-overdrive:boot-photo';

/** 주소나 후보(srcset '/site/<이름>-960.webp 960w, …')에서 사진 이름. */
export function photoName(from: string | null | undefined): string | null {
  return /\/site\/([\w-]+)-\d+\.webp/.exec(from ?? '')?.[1] ?? null;
}

const standing = (): HTMLImageElement | null => document.querySelector<HTMLImageElement>('.slide.is-on .slide__img');

/**
 * 덮개 사진을 지금 떠 있는 장으로 갈아입히고 미리 풀어 둔다(사진이 바뀔 때마다 — site/main.ts). 랜딩이 받아 둔 같은 후보라 새로 받지 않는다.
 * 떠 있는 장이 아직 오는 중이면(느린 회선) 다 온 앞 사진을 그대로 두고, 오면 갈아입는다 — 그 사이에 눌러도 덮개와 게임 로딩 화면이 비지 않는다.
 * 덮개가 켜진 뒤에는 그대로 둔다: 펼치는 중에 다음 장으로 넘어가도 그림이 튀지 않는다.
 */
export function dressLaunch(launch: HTMLElement): void {
  const art = launch.querySelector<HTMLImageElement>('.launch__art img');
  const hero = standing();
  if (!art || !hero || launch.classList.contains('is-on')) return;
  if (!hero.complete || !hero.naturalWidth) {
    hero.addEventListener('load', () => dressLaunch(launch), { once: true });
    return;
  }
  const [src, srcset] = [hero.getAttribute('src'), hero.getAttribute('srcset')];
  if (!src || !srcset) return;
  if (art.getAttribute('srcset') !== srcset) {
    art.srcset = srcset;
    art.src = src;
  }
  art.decode().catch(() => {});
}

/** 누른 순간 덮개에 선 사진(= 떠 있던 장)을 게임에 알린다. 저장소가 막혔으면 게임은 첫 장으로 선다. */
export function rememberPhoto(launch: HTMLElement): void {
  const name = photoName(launch.querySelector('.launch__art img')?.getAttribute('srcset'));
  if (!name) return;
  try {
    sessionStorage.setItem(BOOT_PHOTO_KEY, name);
  } catch {
    /* 첫 장으로 */
  }
}

/** 지금 화면에서 펼침 계획을 짠다: 떠 있는 장이 다 받아져 홀로 서 있고 덮개 사진(같은 장)도 받아져 있을 때만. */
function planFromPage(launch: HTMLElement, art: HTMLImageElement, boot: Box): MorphPlan | null {
  const hero = standing();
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
 * 사진이 서서히 서는 사이 글·로고가 비쳐 두 겹으로 보이지 않게)를 붙인다. still = 움직임을 줄인 화면(움직임 없이 바로 끝 모습).
 */
export function openLaunch(launch: HTMLElement, { still = false } = {}): void {
  const root = document.documentElement;
  const layer = launch.querySelector<HTMLElement>('.launch__art');
  const art = layer?.querySelector<HTMLImageElement>('img');
  const logo = launch.querySelector<HTMLElement>('.launch__mark img');
  root.classList.add('launching');
  launch.dataset.at = String(Date.now());
  launch.style.setProperty('--boot-phase', barPhase(Date.now()));
  if (still) {
    if (art) pinPhoto(art);
    launch.classList.add('is-on', 'is-still');
    return;
  }
  const boot = layer && art ? bootBox(launch, art) : null;
  if (art && boot) placeArt(art, boot);
  const plan = art && boot ? planFromPage(launch, art, boot) : null;
  if (art) pinPhoto(art);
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

/** 지금 떠 있는 파일로 붙박는다: 전체 화면으로 커지면 브라우저가 더 큰 후보를 새로 받고, 그동안 사진이 빈다. 덮개를 걷으면 dressLaunch가 다시 입힌다. */
function pinPhoto(art: HTMLImageElement): void {
  if (!art.currentSrc) return;
  const { pathname, search } = new URL(art.currentSrc);
  art.setAttribute('src', pathname + search); // 지문(?v=)까지: 빼면 같은 사진을 다른 주소로 다시 받는다
  art.removeAttribute('srcset');
}

const placeArt = (art: HTMLElement, box: Box): void => void Object.assign(art.style, { left: px(box.x), top: px(box.y), width: px(box.w), height: px(box.h) });

/**
 * 펼치는 중에 창 크기가 바뀌었다(전체 화면으로 커진다): 사진 상자를 새 화면에 맞춘다 — 옛 크기로 두면 오른쪽과 아래가 빈다.
 * 어차피 다시 배치되는 때라 스크롤바 자리도 여기서 걷는다(is-wide — site.css).
 */
export function fitLaunch(launch: HTMLElement): void {
  if (!launch.classList.contains('is-on')) return;
  launch.classList.add('is-wide');
  const art = launch.querySelector<HTMLImageElement>('.launch__art img');
  if (art?.style.width) placeArt(art, bootBox(launch, art));
}

/** 다 펼쳤다: 사진 상자를 비워 CSS(화면 가득 cover — 같은 자리)에 맡긴다. 그 뒤로는 크기가 바뀌어도 저절로 맞는다. */
export function settleLaunch(launch: HTMLElement): void {
  launch.classList.add('is-wide');
  const art = launch.querySelector<HTMLImageElement>('.launch__art img');
  if (art) Object.assign(art.style, { left: '', top: '', width: '', height: '' });
}

/** 덮개를 걷는다(넘어가다 멈췄을 때·뒤로 가기로 돌아왔을 때) — 다음에 다시 켤 수 있게 처음 상태로. */
export function closeLaunch(launch: HTMLElement): void {
  launch.classList.remove('is-on', 'is-morph', 'is-logo', 'is-still', 'is-wide');
  document.documentElement.classList.remove('launching', 'launch-hero');
}
