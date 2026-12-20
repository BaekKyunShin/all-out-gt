// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { BAR_PERIOD_MS, barPhase, coverBox, intersect, LAUNCH_MS, matchTransform, MIN_MORPH_PX, parsePosition, planMorph, type Box } from './launch';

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
  return [...css.matchAll(new RegExp(`(?:^|[}\\s])${esc}\\s*\\{([^}]*)\\}`, 'g'))].map((m) => norm(m[1]!));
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
    for (const k of ['src', 'srcset', 'sizes', 'width', 'height']) expect(img.getAttribute(k), k).toBe(boot.getAttribute(k));
    expect(img.getAttribute('alt')).toBe('');
  });

  it('사진 맞춤(object-position, 좁은 창 포함)이 게임 사진과 같다', () => {
    const pos = (css: string, sel: string): (string | undefined)[] => bodies(css, sel).map((b) => decl(b, 'object-position')).filter(Boolean);
    expect(pos(siteCss, '.launch__art img')).toEqual(pos(gameCss, '#boot-art img'));
    expect(pos(gameCss, '#boot-art img')).toEqual(['62% 55%', '70% 55%']);
    expect(siteCss).toMatch(/@media \(max-aspect-ratio: 13\/10\) \{\s*\.launch__art img/);
  });

  it('그늘(.launch__shade)이 게임 로딩 화면 그늘(#boot 배경)과 같다', () => {
    const shade = decl(bodies(siteCss, '.launch__shade')[0]!, 'background');
    expect(shade).toBeDefined();
    expect(shade).toBe(decl(bodies(gameCss, '#boot')[0]!, 'background'));
  });

  it('로고·막대 자리와 꼴이 게임 로딩 화면과 같다(--u 식, 로고 묶음, 막대, 흐르는 조각, 움직임)', () => {
    expect(decl(bodies(siteCss, '.launch')[0]!, '--u')).toBe(decl(bodies(gameCss, '#boot')[0]!, '--u'));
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
