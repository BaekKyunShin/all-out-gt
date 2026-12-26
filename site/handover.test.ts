// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { hangStyles, raiseGame, readGame } from './handover';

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
const outer = (els: Iterable<Element>): string[] => [...els].map((el) => el.outerHTML);

beforeEach(() => {
  settings.handleDisabledFileLoadingAsSuccess = true;
  const site = new DOMParser().parseFromString(read('./index.html'), 'text/html');
  document.head.innerHTML = `${site.head.innerHTML}<link rel="stylesheet" href="/assets/site-old.css"><style>.lenis{}</style>`;
  document.body.innerHTML = site.body.innerHTML;
  document.documentElement.setAttribute('class', 'js lenis launching launch-hero');
  document.documentElement.setAttribute('data-auth', 'in');
  document.documentElement.setAttribute('style', '--x: 1');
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

  it('덮개를 걷으면 문서가 /play/를 바로 연 것과 요소 하나까지 같다', () => {
    const { reveal, game } = raise();
    reveal();
    expect(document.querySelector('[data-launch]')).toBeNull();
    expect(outer([document.documentElement]).map((s) => s.slice(0, s.indexOf('>') + 1))).toEqual(['<html lang="ko">']);
    expect(outer(document.body.children)).toEqual(outer(game.body.children));
    // 스크립트만 맨 뒤에 붙는다(세운 뒤에 돌리므로). 나머지 차례는 그대로 — 인라인 스타일이 CSS 파일보다 앞이다.
    const entry = (el: Element): boolean => el.matches('script[type="module"]');
    const head = [...game.head.children];
    expect(outer(document.head.children)).toEqual(outer([...head.filter((el) => !entry(el)), ...head.filter(entry)]));
  });

  it('스크립트는 새 요소로 옮긴다 — 읽기만 한 문서의 스크립트를 그대로 옮기면 브라우저가 돌리지 않는다', () => {
    const game = readGame(GAME);
    const { links } = hangStyles(document, game);
    const imported = vi.spyOn(document, 'createElement');
    raiseGame(document, game, launch(), links)();
    const scripts = document.querySelectorAll('script').length;
    expect(scripts).toBe(game.querySelectorAll('script').length);
    expect(imported.mock.calls.filter(([tag]) => tag === 'script')).toHaveLength(scripts);
    imported.mockRestore();
  });

  it('덮개 밑에서 늦게 온 사진이 서서히 나타나는 중이었어도, 걷을 때는 다 선 모습이다', () => {
    const { reveal } = raise();
    const art = document.getElementById('boot-art')!;
    art.className = 'is-late';
    reveal();
    expect(art.className).toBe('');
  });
});
