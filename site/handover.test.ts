// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { handOver, hangStyles, PREPARE_MS, raiseGame, readGame } from './handover';

/**
 * 「게임 시작」: 랜딩 문서가 그 자리에서 게임이 된다(site/handover.ts). 여기서는 문서를 갈아 끼우는 일만 원본 파일로 본다
 * (스크립트는 돌지 않는다). 실제 브라우저 — 전체 화면이 남는지 · 랜딩이 남기는 것이 없는지 — 는 e2e/site.spec.ts.
 */
const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8');

/** 배포 빌드의 게임 HTML처럼: 진입 스크립트가 head 끝에 있고 그 뒤에 미리 받기와 CSS가 온다(Vite). */
const GAME = read('../index.html')
  .replace('<script type="module" src="/src/main.ts"></script>', '')
  .replace(
    '</head>',
    `<script type="module" crossorigin src="/assets/game-new.js"></script>
     <link rel="modulepreload" crossorigin href="/assets/shared-new.js">
     <link rel="stylesheet" crossorigin href="/assets/game-new.css"></head>`,
  );

// happy-dom은 파일을 받지 않는다: 받은 것으로 친다(끄면 못 받은 것 — load 대신 error가 온다).
const { settings } = (window as unknown as { happyDOM: { settings: { handleDisabledFileLoadingAsSuccess: boolean } } }).happyDOM;
const launch = (): HTMLElement => document.querySelector<HTMLElement>('[data-launch]')!;
/** 요소를 글로 — 속성 차례는 보지 않는다. */
const outer = (els: Iterable<Element>): string[] =>
  [...els].map((el) => {
    const copy = el.cloneNode(true) as Element;
    for (const e of [copy, ...copy.querySelectorAll('*')]) {
      const attrs = [...e.attributes].map((a) => [a.name, a.value] as const).sort(([a], [b]) => (a < b ? -1 : 1));
      for (const [name] of attrs) e.removeAttribute(name);
      for (const [name, value] of attrs) e.setAttribute(name, value);
    }
    return copy.outerHTML;
  });

/** 덮개의 사진이 다 온 것으로 친다(happy-dom은 그림을 풀지 않는다). */
const arrive = (complete: boolean, width: number): HTMLImageElement => {
  const shown = launch().querySelector<HTMLImageElement>('.launch__art img')!;
  for (const [name, value] of Object.entries({ complete, naturalWidth: width })) Object.defineProperty(shown, name, { configurable: true, value });
  return shown;
};

beforeEach(() => {
  settings.handleDisabledFileLoadingAsSuccess = true;
  const site = new DOMParser().parseFromString(read('./index.html'), 'text/html');
  document.head.innerHTML = `${site.head.innerHTML}<link rel="stylesheet" href="/assets/site-old.css"><style>.lenis{}</style>`;
  document.body.innerHTML = site.body.innerHTML;
  document.documentElement.setAttribute('class', 'js lenis launching launch-hero');
  document.documentElement.setAttribute('data-auth', 'in');
  document.documentElement.setAttribute('style', '--x: 1');
  arrive(true, 1600);
});

describe('게임 HTML 읽기(readGame)', () => {
  it('게임 페이지면 문서로 읽는다', () => {
    expect(readGame(GAME).getElementById('boot')).not.toBeNull();
  });

  it.each([
    ['빈 답', ''],
    ['오류 페이지', '<!doctype html><title>500</title><p>잠시 뒤 다시</p>'],
    ['랜딩(다른 페이지)', read('./index.html')],
  ])('%s이면 던진다 — 부른 쪽이 예전처럼 페이지를 옮긴다', (_name, html) => {
    expect(() => readGame(html)).toThrow();
  });
});

describe('게임 CSS는 걸어만 둔다(hangStyles)', () => {
  it('랜딩이 보이는 동안 섞이지 않게 입히지 않고 받고, 다 받으면 알린다', async () => {
    const { links, ready } = hangStyles(document, readGame(GAME));
    expect(links.map((l) => [l.getAttribute('href'), l.media])).toEqual([['/assets/game-new.css', 'not all']]);
    expect(links[0]!.isConnected).toBe(true);
    await ready;
  });

  it('못 받으면 거절한다', async () => {
    const game = readGame(GAME);
    settings.handleDisabledFileLoadingAsSuccess = false;
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    await expect(hangStyles(document, game).ready).rejects.toThrow('/assets/game-new.css');
    quiet.mockRestore();
  });
});

describe('게임 화면 세우기(raiseGame)', () => {
  const raise = (): { reveal: () => void; game: Document } => {
    const game = readGame(GAME);
    const { links } = hangStyles(document, game);
    return { reveal: raiseGame(document, game, launch(), links), game: readGame(GAME) };
  };

  it('덮개 밑에 세운다: 랜딩은 덮개와 그 스타일만 남고, 게임 스크립트는 아직 돌리지 않는다', () => {
    const over = launch();
    raise();
    expect(document.body.lastElementChild).toBe(over);
    expect(document.getElementById('game-canvas')).not.toBeNull();
    for (const sel of ['main', 'header', 'footer', 'dialog']) expect(document.querySelector(sel), sel).toBeNull();
    // 덮개가 아직 랜딩 스타일을 입고 있다.
    expect(document.querySelector('link[href="/assets/site-old.css"]')).not.toBeNull();
    expect(document.querySelector<HTMLLinkElement>('link[href="/assets/game-new.css"]')!.media).toBe('not all');
    expect(document.querySelector('script[type="module"]')).toBeNull();
    // 랜딩의 검색용 데이터 · 대표 주소 · 제목은 남지 않는다.
    expect(document.querySelector('script[type="application/ld+json"], link[rel="canonical"]')).toBeNull();
    expect(document.title).toBe('ALL OUT GT');
  });

  it('덮개를 걷으면 문서가 /play/를 바로 연 것과 같다 — 로딩 사진을 고르고 받는 것(data-direct)만 빼고', () => {
    const { reveal, game } = raise();
    reveal();
    expect(document.querySelector('[data-launch]')).toBeNull();
    const direct = game.querySelectorAll('script[data-direct]');
    expect(direct).toHaveLength(3);
    for (const el of direct) el.remove();
    for (const doc of [document, game]) doc.querySelector('#boot-art img')!.remove();
    expect(outer([document.documentElement]).map((s) => s.slice(0, s.indexOf('>') + 1))).toEqual(['<html data-boot-photo="sunset-lambo" lang="ko">']);
    expect(outer(document.body.children)).toEqual(outer(game.body.children));
    // 스크립트만 맨 뒤에 붙는다(세운 뒤에 돌리므로). 나머지 차례는 그대로 — 인라인 스타일이 CSS 파일보다 앞이다.
    const entry = (el: Element): boolean => el.matches('script[type="module"]');
    const head = [...game.head.children];
    expect(outer(document.head.children)).toEqual(outer([...head.filter((el) => !entry(el)), ...head.filter(entry)]));
  });

  it('길어질 때의 한 줄은 누른 때부터 센다: 덮개에서 이미 기다린 만큼 덜 늦춘다', () => {
    launch().dataset.at = String(Date.now() - 2000);
    raise();
    const delay = parseFloat(document.getElementById('boot')!.style.getPropertyValue('--boot-slow'));
    expect(delay).toBeGreaterThan(2500);
    expect(delay).toBeLessThanOrEqual(3000);
  });

  it('스크립트는 새 요소로 옮긴다 — 읽기만 한 문서의 스크립트를 그대로 옮기면 브라우저가 돌리지 않는다', () => {
    const game = readGame(GAME);
    const { links } = hangStyles(document, game);
    const imported = vi.spyOn(document, 'createElement');
    raiseGame(document, game, launch(), links)();
    const scripts = document.querySelectorAll('script').length;
    expect(scripts).toBe(game.querySelectorAll('script:not([data-direct])').length);
    expect(imported.mock.calls.filter(([tag]) => tag === 'script')).toHaveLength(scripts);
    imported.mockRestore();
  });

  it('로딩 사진은 덮개가 그려 둔 그 요소를 물려받는다 — 새로 받거나 풀며 비지 않는다', () => {
    const shown = launch().querySelector('.launch__art img')!;
    shown.setAttribute('src', '/site/alpine-amg-2560.webp');
    shown.setAttribute('style', 'left: 1px');
    const { reveal } = raise();
    // 사진마다 다른 맞춤(index.html :root[data-boot-photo])은 덮개를 걷기 전에 정해져 있다.
    expect(document.documentElement.dataset.bootPhoto).toBe('alpine-amg');
    reveal();
    const imgs = document.querySelectorAll('#boot-art img');
    expect(imgs).toHaveLength(1);
    expect(imgs[0]).toBe(shown);
    expect(shown.hasAttribute('style')).toBe(false);
    expect(document.getElementById('boot-art')!.className).toBe('');
  });

  it('사진이 아직 안 왔으면 바로 열 때처럼 숨겨 두었다가 오면 서서히 세운다', () => {
    const art = (): string => document.getElementById('boot-art')!.className;
    const shown = arrive(false, 0);
    raise().reveal();
    expect(art()).toBe('is-wait');
    shown.dispatchEvent(new Event('load'));
    expect(art()).toBe('is-late');
  });

  it('못 받은 사진(다 받았다지만 크기 0)은 숨긴 그대로 둔다 — 사파리는 깨진 그림 표시와 테두리를 그린다', () => {
    arrive(true, 0);
    raise().reveal();
    expect(document.getElementById('boot-art')!.className).toBe('is-wait');
  });
});

describe('이어받기(handOver)', () => {
  const start = (over: Partial<Parameters<typeof handOver>[0]> = {}): Promise<void> =>
    handOver({ launch: launch(), href: '/play/?fullscreen=1', page: Promise.resolve(GAME), covered: Promise.resolve(), fullscreen: Promise.resolve(true), ...over });
  const onLanding = (): boolean => document.querySelector('main') !== null && location.pathname === '/';
  beforeEach(() => history.replaceState(null, '', '/'));
  afterEach(() => vi.useRealTimers());

  it('덮개가 다 덮기 전에는 랜딩을 건드리지 않고, 게임 스크립트는 전체 화면이 정해진 뒤에 붙인다', async () => {
    let cover!: () => void, settle!: (on: boolean) => void;
    const done = start({ covered: new Promise((r) => (cover = r)), fullscreen: new Promise((r) => (settle = r)) });
    await new Promise((r) => setTimeout(r, 20));
    expect(onLanding()).toBe(true);
    cover();
    await vi.waitFor(() => expect(location.pathname + location.search).toBe('/play/?fullscreen=1'));
    expect(document.getElementById('boot')).not.toBeNull();
    expect(document.querySelector('script[type="module"]')).toBeNull();
    settle(true);
    await done;
    expect(document.querySelector('script[type="module"]')!.getAttribute('src')).toBe('/assets/game-new.js');
    expect(document.documentElement.dataset.fullscreen).toBe('on');
  });

  it('전체 화면을 거절당했으면 켜졌다고 적지 않는다(게임이 타이틀에서 시작할 때 다시 켠다)', async () => {
    await start({ fullscreen: Promise.resolve(false) });
    expect(document.documentElement.dataset.fullscreen).toBeUndefined();
  });

  it(`게임 HTML이나 CSS가 ${PREPARE_MS / 1000}초 안에 오지 않으면 그만두고 랜딩을 그대로 둔다 — 부른 쪽이 페이지를 옮긴다(덮개에 갇히지 않는다)`, async () => {
    vi.useFakeTimers();
    const stuck = expect(start({ page: new Promise(() => {}) })).rejects.toThrow('제때');
    await vi.advanceTimersByTimeAsync(PREPARE_MS);
    await stuck;
    expect(onLanding()).toBe(true);
    vi.spyOn(HTMLLinkElement.prototype, 'addEventListener').mockImplementation(() => {}); // CSS가 왔다는 소식이 끝내 없다
    const hung = expect(start()).rejects.toThrow('제때');
    await vi.advanceTimersByTimeAsync(PREPARE_MS);
    await hung;
    expect(onLanding()).toBe(true);
    vi.restoreAllMocks();
  });
});
