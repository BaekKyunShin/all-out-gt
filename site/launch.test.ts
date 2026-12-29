// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  BAR_PERIOD_MS,
  barPhase,
  BOOT_PHOTO_KEY,
  coverBox,
  closeLaunch,
  dressLaunch,
  fitLaunch,
  intersect,
  LAUNCH_MS,
  matchTransform,
  MIN_MORPH_PX,
  openLaunch,
  parsePosition,
  photoName,
  planMorph,
  rememberPhoto,
  settleLaunch,
  SLOW_MS,
  slowDelay,
  type Box,
} from './launch';
import { bootPhoto } from '../src/ui/bootPhotoTestKit';

/**
 * 「게임 시작」 덮개(site/launch.ts): 히어로 사진이 그대로 화면 가득 펼쳐져 게임 첫 로딩 화면(#boot)과 같은 그림이 된다.
 * 셈은 순수 함수로, 덮개의 끝 모습이 게임 로딩 화면과 같은지는 원본 파일끼리 견준다. 실제 움직임은 e2e/site.spec.ts.
 */
const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8');
const parse = (html: string): Document => new DOMParser().parseFromString(html, 'text/html');
const norm = (s: string): string => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\s+/g, ' ').trim();
const gameHtml = read('../index.html');
const game = parse(gameHtml);
const site = parse(read('./index.html'));
const siteCss = read('./site.css');
const gameCss = [...game.head.querySelectorAll('style')].map((s) => s.textContent).join('\n');

/** CSS 글에서 선택자 규칙의 몸통(처음 것부터 차례로). 선택자는 정확히 그 글자. */
function bodies(css: string, selector: string): string[] {
  const esc = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return [...css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(new RegExp(`(?<=(?:^|[{},])\\s*)${esc}\\s*\\{([^}]*)\\}`, 'g'))].map((m) => norm(m[1]!));
}
function decl(body: string, prop: string): string | undefined {
  return new RegExp(`(?:^|;)\\s*${prop}:\\s*([^;]+)`).exec(body)?.[1]?.trim();
}

const PHOTO = { w: 1920, h: 1080 };
const near = (a: Box, b: Box): void => {
  for (const k of ['x', 'y', 'w', 'h'] as const) expect(a[k]).toBeCloseTo(b[k], 6);
};

describe('셈 — object-fit: cover 그림 자리와 겹치는 변환', () => {
  it('object-position 계산값(백분율)을 0~1로 읽는다. 백분율이 아니면 가운데', () => {
    expect(parsePosition('62% 55%')).toEqual([0.62, 0.55]);
    expect(parsePosition('50% 60%')).toEqual([0.5, 0.6]);
    expect(parsePosition('12px 40%')).toEqual([0.5, 0.4]);
    expect(parsePosition('')).toEqual([0.5, 0.5]);
  });

  it('cover 그림이 그려지는 자리: 랜딩 띠(1440×576, 위 68px)는 폭에 맞추고 위아래가 60% 자리에서 잘린다', () => {
    near(coverBox({ x: 0, y: 68, w: 1440, h: 576 }, PHOTO.w, PHOTO.h, [0.5, 0.6]), { x: 0, y: 68 - 234 * 0.6, w: 1440, h: 810 });
  });

  it('화면 가득(1440×900, 게임 로딩 화면 62% 55%)은 높이에 맞추고 좌우가 62% 자리에서 잘린다', () => {
    near(coverBox({ x: 0, y: 0, w: 1440, h: 900 }, PHOTO.w, PHOTO.h, [0.62, 0.55]), { x: -160 * 0.62, y: 0, w: 1600, h: 900 });
  });

  it('겹치는 변환(원점 왼쪽 위): 화면 가득한 그림을 띠의 그림 자리에 그대로 포갠다', () => {
    const hero = coverBox({ x: 0, y: 68, w: 1440, h: 576 }, PHOTO.w, PHOTO.h, [0.5, 0.6]);
    const boot = coverBox({ x: 0, y: 0, w: 1440, h: 900 }, PHOTO.w, PHOTO.h, [0.62, 0.55]);
    const t = matchTransform(boot, hero);
    expect(t.k).toBeCloseTo(0.9, 9);
    near({ x: boot.x * t.k + t.tx, y: boot.y * t.k + t.ty, w: boot.w * t.k, h: boot.h * t.k }, hero);
  });

  it('상자가 화면 원점에 있지 않으면 그 상자 왼쪽 위를 원점으로 셈한다(로고)', () => {
    const own = { x: 72, y: 625, w: 455, h: 148 };
    const t = matchTransform(own, { x: 80, y: 255, w: 370, h: 120.4 }, own);
    expect([t.tx, t.ty]).toEqual([8, -370]);
  });

  it('겹친 자리: 겹치지 않으면 없다', () => {
    expect(intersect({ x: 0, y: 0, w: 100, h: 100 }, { x: 50, y: 60, w: 100, h: 100 })).toEqual({ x: 50, y: 60, w: 50, h: 40 });
    expect(intersect({ x: 0, y: 0, w: 100, h: 100 }, { x: 0, y: 100, w: 100, h: 100 })).toBeNull();
  });
});

describe('펼침 계획 — 띠가 충분히 보일 때만 히어로 사진에서 펼친다', () => {
  const view = { w: 1440, h: 900 };
  const hero = coverBox({ x: 0, y: 68, w: 1440, h: 576 }, PHOTO.w, PHOTO.h, [0.5, 0.6]);
  const boot = coverBox({ x: 0, y: 0, ...view }, PHOTO.w, PHOTO.h, [0.62, 0.55]);

  it('처음 모습: 사진 층은 보이는 띠 자리로 잘리고(inset), 그림은 히어로 사진에 포개진다', () => {
    const plan = planMorph({ hero, boot, visible: { x: 0, y: 68, w: 1440, h: 576 }, view })!;
    expect(plan.clip).toBe('inset(68px 0px 256px 0px)');
    // 사진 상자 = cover 그림 자리(-99.2, 0, 1600×900) — 상자 왼쪽 위를 원점으로 0.9배 줄여 히어로 그림 자리(0, -72.4)로.
    expect(plan.transform).toBe('translate(99.2px, -72.4px) scale(0.9)');
    expect(plan.logo).toBeUndefined();
  });

  it('로고도 보이는 띠 안에 다 있으면 히어로 로고 자리에서 게임 로고 자리로 옮겨 간다', () => {
    const plan = planMorph({
      hero,
      boot,
      visible: { x: 0, y: 68, w: 1440, h: 576 },
      view,
      logo: { from: { x: 80, y: 255, w: 370, h: 120.4 }, to: { x: 72, y: 625, w: 455, h: 148 } },
    })!;
    // 로고 상자의 원점은 제자리(72, 625) — 상자 왼쪽 위를 기준으로 줄여 히어로 로고 자리로 옮긴다.
    expect(plan.logo).toBe(`translate(8px, -370px) scale(${+(370 / 455).toFixed(4)})`);
  });

  it('로고가 보이는 띠 밖으로 나가 있으면(머리띠 아래로 스크롤) 로고는 옮기지 않는다(서서히 나타남)', () => {
    const plan = planMorph({
      hero,
      boot,
      visible: { x: 0, y: 300, w: 1440, h: 344 },
      view,
      logo: { from: { x: 80, y: 255, w: 370, h: 120.4 }, to: { x: 72, y: 625, w: 455, h: 148 } },
    })!;
    expect(plan.logo).toBeUndefined();
  });

  it(`보이는 띠가 ${MIN_MORPH_PX}px보다 낮거나 없으면 펼치지 않는다(덮개가 그냥 서서히 선다)`, () => {
    expect(planMorph({ hero, boot, visible: { x: 0, y: 600, w: 1440, h: MIN_MORPH_PX - 1 }, view })).toBeNull();
    expect(planMorph({ hero, boot, visible: null, view })).toBeNull();
  });
});

describe('덮개의 끝 모습 = 게임 첫 로딩 화면(#boot) — 넘어가는 순간 그림이 바뀌지 않는다', () => {
  it('사진: 같은 그림·같은 후보(src·srcset·sizes) — 랜딩이 받아 둔 첫 장을 그대로 쓴다', () => {
    const img = site.querySelector('[data-launch] .launch__art img')!;
    const boot = game.querySelector('#boot-art img')!;
    expect(img).not.toBeNull();
    for (const k of ['sizes', 'width', 'height']) expect(img.getAttribute(k), k).toBe(boot.getAttribute(k));
    expect({ src: img.getAttribute('src'), srcset: img.getAttribute('srcset') }).toEqual(bootPhoto(game, null).img);
    expect(img.getAttribute('alt')).toBe('');
  });

  it('사진 맞춤(object-position, 좁은 창 포함)이 게임 사진과 같다', () => {
    const pos = (css: string, sel: string): (string | undefined)[] => bodies(css, sel).map((b) => decl(b, 'object-position')).filter(Boolean);
    expect(pos(siteCss, '.launch__art img')).toEqual(pos(gameCss, '#boot-art img'));
    expect(pos(gameCss, '#boot-art img')).toEqual(['62% 55%', '70% 55%']);
    expect(siteCss).toMatch(/@media \(max-aspect-ratio: 13\/10\) \{\s*\.launch__art img/);
  });

  it('차가 오른쪽 끝에 있는 두 사진은 16:9보다 좁은 창에서 오른쪽으로 맞춘다(차가 잘리지 않게) — 덮개·게임 사진·자리 그림이 같은 값', () => {
    for (const name of ['alpine-amg', 'feature-cars']) {
      const at = decl(bodies(gameCss, `:root[data-boot-photo='${name}'] #boot-art img`)[0]!, 'object-position');
      expect(at).toBe('85% 55%');
      expect(decl(bodies(siteCss, `.launch__art img[src*='${name}']`)[0]!, 'object-position')).toBe(at);
      for (const sel of ['body', '#boot-art']) expect(decl(bodies(gameCss, `:root[data-boot-photo='${name}'] ${sel}`)[0]!, 'background-position')).toBe(at);
    }
  });

  it('그늘(.launch__shade)이 게임 로딩 화면 그늘(#boot 배경)과 같다', () => {
    const shade = decl(bodies(siteCss, '.launch__shade')[0]!, 'background');
    expect(shade).toBeDefined();
    expect(shade).toBe(decl(bodies(gameCss, '#boot')[0]!, 'background'));
  });

  it('로고·막대 자리와 꼴이 게임 로딩 화면과 같다(--u 식, 로고 묶음, 막대, 흐르는 조각, 움직임)', () => {
    for (const unit of ['--px', '--u']) expect(decl(bodies(siteCss, '.launch')[0]!, unit), unit).toBe(decl(bodies(gameCss, '#boot')[0]!, unit));
    expect(bodies(siteCss, '.launch__mark')[0]).toBe(bodies(gameCss, '.boot-mark')[0]);
    expect(bodies(siteCss, '.launch__bar')[0]).toBe(bodies(gameCss, '.boot-bar')[0]);
    // 흐르는 조각: 꼴은 같고, 움직임은 덮개를 켤 때만 건다(숨은 채 돌면 켠 순간 적은 위상이 듣지 않는다 — 아래).
    const game = bodies(gameCss, '.boot-bar::after')[0]!;
    const site = bodies(siteCss, '.launch__bar::after')[0]!;
    for (const k of ['content', 'position', 'top', 'bottom', 'left', 'width', 'background', 'transform', 'will-change']) expect(decl(site, k), k).toBe(decl(game, k));
    const on = bodies(siteCss, '.launch.is-on .launch__bar::after')[0]!;
    for (const k of ['animation', 'animation-delay']) expect(decl(on, k), k).toBe(decl(game, k));
    expect(decl(site, 'animation')).toBeUndefined();
    expect(bodies(siteCss, 'to')).toContain(bodies(gameCss, 'to')[0]);
    expect(siteCss).toContain('@keyframes boot-slide');
  });

  it('덮개는 스크롤바 칸까지 화면 폭 전체(100vw) — 게임 화면(스크롤바 없음)과 같은 폭으로 맞춘다', () => {
    const body = bodies(siteCss, '.launch')[0]!;
    expect(decl(body, 'width')).toBe('100vw');
    expect(decl(body, 'inset')).toBe('0 auto 0 0');
  });

  it(`막대 조각은 벽시계에 맞춰 흐른다(주기 ${BAR_PERIOD_MS}ms) — 페이지가 바뀌어도 조각이 튀지 않는다`, () => {
    expect(decl(bodies(gameCss, '.boot-bar::after')[0]!, 'animation')).toBe(`boot-slide ${BAR_PERIOD_MS / 1000}s linear infinite`);
    expect(decl(bodies(gameCss, '.boot-bar::after')[0]!, 'animation-delay')).toBe('var(--boot-phase, 0s)');
    expect(barPhase(5000)).toBe('-200ms');
    // 게임 쪽 인라인 스크립트가 같은 시각에 같은 값을 적는다.
    const code = [...game.querySelectorAll('script:not([src])')].map((s) => s.textContent!).find((c) => c.includes('--boot-phase'))!;
    expect(code).toBeDefined();
    const props = new Map<string, string>();
    const boot = { style: { setProperty: (k: string, v: string) => props.set(k, v) } };
    runInNewContext(code, { document: { getElementById: (id: string) => (id === 'boot' ? boot : null) }, Date: { now: () => 5000 } });
    expect(props.get('--boot-phase')).toBe(barPhase(5000));
  });

  it(`길어질 때만 보이는 한 줄도 같은 글·같은 자리·같은 때(누른 지 ${SLOW_MS / 1000}초) — 덮개에서 드러났어도 이어진다`, () => {
    const mine = site.querySelector('[data-launch] .launch__slow')!, theirs = game.querySelector('#boot .boot-slow')!;
    expect(mine.textContent).toBe(theirs.textContent);
    // 막대 바로 뒤(로고 묶음 안)
    for (const [el, bar] of [[mine, 'launch__bar'], [theirs, 'boot-bar']] as const) expect(el.previousElementSibling!.className).toBe(bar);
    const slow = bodies(gameCss, '.boot-slow')[0]!, cover = bodies(siteCss, '.launch__slow')[0]!;
    // 덮개는 켤 때만 움직임을 건다(막대와 같은 까닭). 나머지는 글자까지 같다.
    expect(cover).toBe(slow.replace(/ ?animation: [^;]+;/, ''));
    expect(decl(slow, 'animation')).toBe(`boot-slow 400ms ease-out var(--boot-slow, ${SLOW_MS / 1000}s) both`);
    expect(decl(bodies(siteCss, '.launch.is-on .launch__slow')[0]!, 'animation')).toBe(`boot-slow 400ms ease-out ${SLOW_MS / 1000}s both`);
    const from = /@keyframes boot-slow \{\s*from \{\s*opacity: 0;\s*\}\s*\}/;
    expect(gameCss).toMatch(from);
    expect(siteCss).toMatch(from);
  });

  it('게임이 이어받으면 남은 시간만큼만 늦춘다(누른 때부터 센다). 이미 지났으면 처음부터 다 보인다', () => {
    expect(slowDelay(10_000, 11_500)).toBe(`${SLOW_MS - 1500}ms`);
    expect(slowDelay(10_000, 18_000)).toBe(`${SLOW_MS - 8000}ms`);
  });

  it(`넘어가기(${LAUNCH_MS}ms 뒤)는 덮개 움직임이 다 끝난 뒤 — 중간에 끊겨 펼치다 만 그림이 게임 화면으로 튀지 않는다`, () => {
    const ms = (s: string): number => (s.endsWith('ms') ? parseFloat(s) : parseFloat(s) * 1000);
    let longest = 0;
    for (const m of siteCss.matchAll(/\.launch\.is-on[^{]*\{([^}]*)\}/g)) {
      const t = decl(norm(m[1]!), 'transition');
      if (!t) continue;
      for (const part of t.split(/,(?![^(]*\))/)) {
        const times = [...part.matchAll(/(\d*\.?\d+m?s)\b/g)].map((x) => ms(x[1]!));
        longest = Math.max(longest, (times[0] ?? 0) + (times[1] ?? 0));
      }
    }
    expect(longest).toBeGreaterThan(0);
    expect(LAUNCH_MS).toBeGreaterThanOrEqual(longest);
  });
});

describe('떠 있던 사진이 그대로 로딩 화면이 된다(사용자 결정 2026-12-25)', () => {
  const slides = [...site.querySelectorAll('.slide__img')];
  const srcset = (i: number): string => (slides[i]!.getAttribute('srcset') ?? slides[i]!.getAttribute('data-srcset'))!;
  const names = slides.map((_, i) => photoName(srcset(i))!);

  /** 랜딩의 사진 하나(떠 있는 것)와 덮개만 있는 문서. loaded: 떠 있는 사진이 다 왔나. */
  function page(slide: number, loaded = true): { launch: HTMLElement; art: HTMLImageElement; arrive(): void } {
    document.body.innerHTML = `
      <div class="slide is-on"><img class="slide__img" src="/site/${names[slide]}-1920.webp" srcset="${srcset(slide)}" /></div>
      <div data-launch><div class="launch__art"><img src="/site/${names[0]}-1920.webp" srcset="${srcset(0)}" /></div></div>`;
    const launch = document.querySelector<HTMLElement>('[data-launch]')!;
    const hero = document.querySelector<HTMLImageElement>('.slide__img')!;
    const art = launch.querySelector('img')!;
    const state = (width: number): void => {
      Object.defineProperty(hero, 'complete', { configurable: true, value: width > 0 });
      Object.defineProperty(hero, 'naturalWidth', { configurable: true, value: width });
    };
    state(loaded ? 1920 : 0);
    art.decode = vi.fn(() => Promise.resolve());
    return {
      launch,
      art,
      arrive() {
        state(1920);
        hero.dispatchEvent(new Event('load'));
      },
    };
  }
  afterEach(() => {
    document.body.innerHTML = '';
    sessionStorage.clear();
    vi.restoreAllMocks();
  });

  it('사진 이름은 후보(srcset)에서 읽는다', () => {
    expect(names).toEqual(['sunset-lambo', 'alpine-amg', 'feature-cars']);
    expect(photoName('')).toBeNull();
    expect(photoName(null)).toBeNull();
  });

  it('덮개 사진은 떠 있는 사진을 따라가고 미리 풀어 둔다', () => {
    const { launch, art } = page(1);
    dressLaunch(launch);
    expect(art.getAttribute('srcset')).toBe(srcset(1));
    expect(art.getAttribute('src')).toBe('/site/alpine-amg-1920.webp');
    expect(art.decode).toHaveBeenCalledTimes(1);
  });

  it('떠 있는 사진이 아직 오는 중이면 다 온 앞 사진을 그대로 두었다가 오면 갈아입는다 — 느린 회선에서 눌러도 덮개와 로딩 화면이 비지 않는다', () => {
    const { launch, art, arrive } = page(1, false);
    dressLaunch(launch);
    expect(art.getAttribute('srcset')).toBe(srcset(0));
    rememberPhoto(launch);
    expect(sessionStorage.getItem(BOOT_PHOTO_KEY)).toBe('sunset-lambo');
    arrive();
    expect(art.getAttribute('srcset')).toBe(srcset(1));
    rememberPhoto(launch);
    expect(sessionStorage.getItem(BOOT_PHOTO_KEY)).toBe('alpine-amg');
  });

  it('덮개가 켜진 뒤에는 바꾸지 않는다 — 펼치는 중에 다음 사진으로 넘어가도 그림이 튀지 않는다', () => {
    const { launch, art } = page(2);
    launch.classList.add('is-on');
    dressLaunch(launch);
    expect(art.getAttribute('srcset')).toBe(srcset(0));
  });

  it('덮개에 선 사진의 이름을 이 탭에만 적어 게임에 넘긴다. 저장소를 못 써도 멈추지 않는다', () => {
    const { launch } = page(2);
    dressLaunch(launch);
    rememberPhoto(launch);
    expect(sessionStorage.getItem(BOOT_PHOTO_KEY)).toBe('feature-cars');
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('막힘');
    });
    expect(() => rememberPhoto(launch)).not.toThrow();
  });

  it('게임은 적힌 사진만 처음부터 받아 로딩 화면을 연다(미리 받기 · 사진 · 후보 모두 랜딩이 받아 둔 그대로)', () => {
    for (const i of [0, 1, 2]) {
      const got = bootPhoto(game, names[i]!);
      expect(got.name).toBe(names[i]);
      expect(got.preload).toMatchObject({ rel: 'preload', as: 'image', imagesrcset: srcset(i) });
      expect(got.img).toEqual({ src: `/site/${names[i]}-1920.webp`, srcset: srcset(i) });
    }
    // 고르기 전에 받기 시작하는 사진이 없다(첫 장을 헛되이 받지 않는다).
    expect(gameHtml).not.toMatch(/<(?:img|link)[^>]*\/site\//);
  });

  it('적힌 것이 없거나(새 탭에서 주소로 옴) 모르는 값이거나 저장소가 막혔으면 첫 장', () => {
    for (const v of [null, '../evil', '']) expect(bootPhoto(game, v).name).toBe('sunset-lambo');
    expect(bootPhoto(game, 'alpine-amg', true).name).toBe('sunset-lambo');
  });

  it('사진마다 후보 폭·원본 크기가 같다 — 이름만 바꿔도 같은 자리에 그려진다', () => {
    for (let i = 0; i < slides.length; i++) {
      expect(srcset(i).replaceAll(names[i]!, names[0]!)).toBe(srcset(0));
      for (const k of ['sizes', 'width', 'height']) expect(slides[i]!.getAttribute(k), k).toBe(slides[0]!.getAttribute(k));
    }
  });
});

describe('전체 화면으로 커지는 사이에도 사진이 화면을 가득 채운다', () => {
  /** 화면 크기 w×h의 덮개(펼칠 히어로 사진이 없어 서서히 서는 꼴). */
  function overlay(w: number, h: number): { launch: HTMLElement; art: HTMLElement; resize(w: number, h: number): void } {
    document.body.innerHTML = '<div data-launch><div class="launch__art"><img width="1920" height="1080" style="object-position: 62% 55%" /></div></div>';
    const launch = document.querySelector<HTMLElement>('[data-launch]')!;
    const size = (width: number, height: number): void => {
      Object.defineProperty(launch, 'clientWidth', { configurable: true, value: width });
      Object.defineProperty(launch, 'clientHeight', { configurable: true, value: height });
    };
    size(w, h);
    return { launch, art: launch.querySelector('img')!, resize: size };
  }
  const box = (el: HTMLElement): string[] => [el.style.left, el.style.top, el.style.width, el.style.height];
  afterEach(() => {
    document.body.innerHTML = '';
    document.documentElement.removeAttribute('class');
  });

  it('펼치는 중에 창 크기가 바뀌면 사진 상자를 새 크기에 맞춘다', () => {
    const { launch, art, resize } = overlay(1440, 773);
    openLaunch(launch);
    expect(box(art)).toEqual(['0px', '-20.35px', '1440px', '810px']);
    resize(1728, 1080);
    fitLaunch(launch);
    expect(box(art)).toEqual(['-119.04px', '0px', '1920px', '1080px']);
  });

  it('켜는 순간 떠 있는 사진 파일로 붙박는다 — 화면이 커지면 브라우저가 더 큰 후보를 새로 받으며 그동안 사진이 빈다', () => {
    const { launch, art } = overlay(1440, 773);
    art.setAttribute('srcset', '/site/sunset-lambo-1600.webp 1600w, /site/sunset-lambo-2560.webp 2560w');
    art.setAttribute('src', '/site/sunset-lambo-1920.webp');
    Object.defineProperty(art, 'currentSrc', { configurable: true, value: 'http://localhost:3000/site/sunset-lambo-1600.webp' });
    openLaunch(launch);
    expect([art.getAttribute('src'), art.hasAttribute('srcset')]).toEqual(['/site/sunset-lambo-1600.webp', false]);
    // 배포에서는 지문까지 붙어 있다: 빼면 같은 사진을 다른 주소로 다시 받는다.
    Object.defineProperty(art, 'currentSrc', { configurable: true, value: 'http://localhost:3000/site/sunset-lambo-1600.webp?v=aB3_-9' });
    launch.classList.remove('is-on');
    openLaunch(launch, { still: true });
    expect(art.getAttribute('src')).toBe('/site/sunset-lambo-1600.webp?v=aB3_-9');
  });

  it('아직 아무 사진도 받지 못했으면 후보를 그대로 둔다', () => {
    const { launch, art } = overlay(1440, 773);
    art.setAttribute('srcset', '/site/sunset-lambo-1600.webp 1600w');
    openLaunch(launch);
    expect(art.getAttribute('srcset')).toBe('/site/sunset-lambo-1600.webp 1600w');
  });

  it('켜지 않은 덮개는 건드리지 않는다', () => {
    const { launch, art } = overlay(1440, 773);
    fitLaunch(launch);
    expect(box(art)).toEqual(['', '', '', '']);
  });

  it('다 펼친 뒤에는 상자를 비워 CSS(화면 가득 cover)에 맡긴다 — 그 뒤의 크기 바뀜은 저절로 맞는다', () => {
    const { launch, art } = overlay(1440, 773);
    openLaunch(launch);
    settleLaunch(launch);
    expect(box(art)).toEqual(['', '', '', '']);
    const css = bodies(siteCss, '.launch__art img')[0]!;
    expect([decl(css, 'left'), decl(css, 'top'), decl(css, 'width'), decl(css, 'height'), decl(css, 'object-fit')]).toEqual(['0', '0', '100%', '100%', 'cover']);
  });

  it('전체 화면으로 커지거나 다 덮으면 스크롤바 자리도 걷는다 — 오른쪽 끝에 어두운 띠가 남지 않게(그 전에 걷으면 보이는 랜딩이 밀린다)', () => {
    const { launch } = overlay(1440, 773);
    for (const then of [fitLaunch, settleLaunch]) {
      openLaunch(launch);
      expect(launch.classList.contains('is-wide')).toBe(false);
      then(launch);
      expect(launch.classList.contains('is-wide')).toBe(true);
      closeLaunch(launch);
    }
    expect(decl(bodies(siteCss, 'html:has(.launch.is-wide)')[0]!, 'scrollbar-gutter')).toBe('auto');
    expect(launch.classList.contains('is-wide')).toBe(false);
  });

  it('움직임을 줄인 화면은 펼치지 않고 바로 다 선다', () => {
    const { launch } = overlay(1440, 773);
    openLaunch(launch, { still: true });
    expect(launch.className).toBe('is-on is-still');
    expect(siteCss.replace(/\s+/g, ' ')).toContain('.launch.is-still, .launch.is-still * { transition: none !important; }');
    closeLaunch(launch);
    expect(launch.className).toBe('');
  });

  it('움직임을 줄인 화면의 막대도 게임 로딩 화면과 같다(흐르지 않고 천천히 밝아졌다 흐려진다)', () => {
    const reduced = (css: string, sel: string): string => {
      const blocks = [...css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/@media \(prefers-reduced-motion: reduce\) \{((?:[^{}]|\{[^{}]*\})*)\}/g)].map((m) => m[1]!);
      return blocks.flatMap((b) => bodies(b, sel))[0]!;
    };
    const game = reduced(gameCss, '.boot-bar::after');
    const mine = reduced(siteCss, '.launch.is-on .launch__bar::after');
    for (const k of ['width', 'transform', 'animation']) expect(decl(mine, k), k).toBe(decl(game, k));
    expect(siteCss).toContain('@keyframes boot-breathe');
  });
});
