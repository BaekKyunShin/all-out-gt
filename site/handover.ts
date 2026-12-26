import { endLanding } from './life';

/**
 * 「게임 시작」: 페이지를 옮기지 않고 랜딩 문서가 그 자리에서 게임이 된다. 문서가 바뀌면 브라우저가 전체 화면을 끄기 때문이다(Fullscreen 표준) —
 * 문서를 그대로 두면 누른 순간 켠 전체 화면이 게임까지 이어진다. 게임은 `/play/`를 바로 연 것과 똑같이 돈다: 같은 HTML이고, 랜딩이 하던 일은
 * 모두 멈춘다(site/life.ts). 그래서 게임 쪽에는 이 길을 위한 코드가 없다.
 *
 * 차례: 덮개(site/launch.ts)가 다 덮으면 그 밑에 게임 화면을 세우고(raiseGame), 전체 화면이 자리 잡고 사진이 다 풀리면 덮개를 걷은 뒤에야
 * 게임 스크립트를 돌린다. 덮개의 끝 모습이 게임 첫 로딩 화면과 같아 바뀌는 순간이 보이지 않는다.
 * 어느 단계든 실패하면 던진다 → 부른 쪽(site/main.ts)이 예전처럼 페이지를 옮긴다.
 */
export interface Handover {
  /** 덮개(site/index.html `[data-launch]`). */
  launch: HTMLElement;
  /** 게임 주소(시작 버튼의 링크). */
  href: string;
  /** 게임 HTML(site/prefetch.ts gamePage). */
  page: Promise<string>;
  /** 덮개가 다 덮은 때. */
  covered: Promise<void>;
  /** 전체 화면 요청의 끝(켜졌으면 참 — enterFullscreen). */
  fullscreen: Promise<boolean>;
}

/** 덮개 밑 사진이 풀리기를 길어야 이만큼(ms) 기다린다. 못 받아도 게임의 흐린 자리 그림이 선다. */
const ART_MS = 400;
/**
 * 전체 화면이 켜진 뒤 창이 화면만큼 커지기를 길어야 이만큼(ms) 기다린다(맥은 커지는 움직임이 1초 가까이 걸린다). 게임의 무거운 시작이 주 스레드를
 * 1~3초 멈추므로, 커지는 중에 시작하면 그동안 화면 가장자리가 빈다.
 */
const SETTLE_MS = 1200;

const wait = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));
const frame = (): Promise<void> => new Promise((done) => requestAnimationFrame(() => done()));

export async function handOver({ launch, href, page, covered, fullscreen }: Handover): Promise<void> {
  const game = readGame(await page);
  preloadModules(document, game);
  const { links, ready } = hangStyles(document, game);
  await Promise.all([ready, covered]);

  endLanding();
  history.pushState(null, '', href);
  const reveal = raiseGame(document, game, launch, links);
  scrollTo({ top: 0, behavior: 'instant' });
  addEventListener('popstate', reopenLanding);

  const art = document.querySelector<HTMLImageElement>('#boot-art img');
  const [on] = await Promise.all([settled(fullscreen), Promise.race([art?.decode().catch(() => {}), wait(ART_MS)])]);
  // 게임이 타이틀에서 전체 화면을 다시 켜지 않게(그사이 사람이 껐을 수 있다 — src/app/fullscreen.ts StartFullscreen).
  if (on) document.documentElement.dataset.fullscreen = 'on';
  reveal();
}

/**
 * 뒤로 가기: 게임과 랜딩이 한 문서라 주소만 바뀐다 → 랜딩을 새로 연다. 달리는 중이면 게임의 떠나기 확인(src/app/pageGuard.ts)이 먼저 뜬다 —
 * 머물기로 하면 주소만 랜딩인 채로 게임이 이어진다.
 */
function reopenLanding(): void {
  if (!location.pathname.startsWith('/play/')) location.reload();
}

/** 화면을 채우는 크기인가. 노치가 있는 맥은 위쪽 몇 %를 비운다. */
const fills = (w: number, h: number): boolean => w >= screen.width * 0.98 && h >= screen.height * 0.9;

/** 전체 화면이 켜졌으면 창이 화면만큼 커져 멈출 때까지 기다린다. 켜졌는지를 돌려준다(거절됐으면 바로). */
async function settled(fullscreen: Promise<boolean>): Promise<boolean> {
  if (!(await fullscreen)) return false;
  const until = performance.now() + SETTLE_MS;
  for (let last = ''; performance.now() < until; await frame()) {
    const size = `${innerWidth}×${innerHeight}`;
    // 페이지를 확대·축소해 보는 사람은 안쪽 크기가 화면과 다르다 → 창 크기로도 본다.
    if (size === last && (fills(innerWidth, innerHeight) || fills(outerWidth, outerHeight))) break;
    last = size;
  }
  return true;
}

/** 게임 페이지인지 보고 읽는다. 빈 답이나 오류 페이지면 던진다. */
export function readGame(html: string): Document {
  const game = new DOMParser().parseFromString(html, 'text/html');
  if (!game.getElementById('boot') || !game.querySelector(MODULE)) throw new Error('게임 페이지가 아니다');
  return game;
}

const MODULE = 'script[type="module"]';

/** 덮개가 덮는 동안 게임 스크립트를 받아 뒤에서 읽어 둔다(돌리지는 않는다). */
function preloadModules(doc: Document, game: Document): void {
  for (const script of game.querySelectorAll<HTMLScriptElement>(`${MODULE}[src]`)) {
    const link = doc.createElement('link');
    link.rel = 'modulepreload';
    link.crossOrigin = script.getAttribute('crossorigin');
    link.href = script.getAttribute('src')!;
    doc.head.append(link);
  }
}

/** 게임 CSS를 걸어만 둔다: 받기는 하지만 입히지 않는다(랜딩이 보이는 동안 두 스타일이 섞이지 않게). ready는 다 받은 때. */
export function hangStyles(doc: Document, game: Document): { links: HTMLLinkElement[]; ready: Promise<void> } {
  const links = [...game.querySelectorAll('link[rel="stylesheet"]')].map((from) => doc.importNode(from, true) as HTMLLinkElement);
  const ready = Promise.all(
    links.map((link) => {
      link.media = 'not all';
      return new Promise<void>((done, fail) => {
        link.addEventListener('load', () => done(), { once: true });
        link.addEventListener('error', () => fail(new Error(`게임 CSS를 받지 못했다: ${link.getAttribute('href')}`)), { once: true });
      });
    }),
  ).then(() => {});
  doc.head.append(...links);
  return { links, ready };
}

/**
 * 문서를 게임 HTML로 갈아 끼운다 — 덮개만 맨 위에 남기고. 인라인 스크립트는 바로 돌고(사진 고르기 · 막대 위상), 게임 본체는 돌려주는 함수가 돌린다:
 * 그 함수는 덮개와 랜딩 스타일을 걷고 게임 CSS를 입힌다(한 작업 안 — 그 사이가 그려지지 않는다). 그 뒤 문서는 `/play/`를 바로 연 것과 같다.
 * `<html>` 요소는 그대로 둔다: 이것이 전체 화면 요소라 바꾸면 전체 화면이 풀린다.
 */
export function raiseGame(doc: Document, game: Document, launch: HTMLElement, links: readonly HTMLLinkElement[]): () => void {
  const root = doc.documentElement;
  const skin: Element[] = [];
  for (const el of [...doc.head.children]) {
    if (links.includes(el as HTMLLinkElement)) continue;
    if (el.matches('style, link[rel="stylesheet"]')) skin.push(el); // 덮개가 아직 입고 있다
    else el.remove();
  }
  // 하나씩 떼어 낸다: 랜딩 코드가 쥔 요소 몇 개 때문에 랜딩 전체가 메모리에 남지 않게.
  for (const el of doc.body.querySelectorAll('*')) if (!launch.contains(el)) el.remove();
  for (const { name } of [...root.attributes]) root.removeAttribute(name);
  for (const { name, value } of game.documentElement.attributes) root.setAttribute(name, value);

  const modules: Element[] = [];
  const bring = (parent: Element): Element[] =>
    [...parent.children].flatMap((from) => {
      if (from.matches('link[rel="stylesheet"]')) return []; // 걸어 둔 것이 그 자리다
      const el = revive(doc, from);
      if (!el.matches(MODULE)) return [el];
      modules.push(el);
      return [];
    });
  const head = bring(game.head);
  // CSS 파일은 인라인 스타일 뒤(빌드한 HTML의 차례 그대로)
  if (links[0]) links[0].before(...head);
  else doc.head.append(...head);
  launch.before(...bring(game.body));

  return () => {
    for (const link of links) link.removeAttribute('media');
    for (const el of skin) el.remove();
    // 덮개 밑에서 늦게 왔다고 서서히 나타나는 중이었어도(index.html의 is-wait · is-late) 다 선 모습으로
    doc.getElementById('boot-art')?.removeAttribute('class');
    launch.remove();
    doc.head.append(...modules);
  };
}

/** 이 문서의 요소로 옮긴다. 스크립트는 새로 만든다 — 읽기만 한 문서의 스크립트는 옮겨도 돌지 않는다. */
function revive(doc: Document, from: Element): Element {
  const el = doc.importNode(from, true);
  const fresh = (old: Element): Element => {
    const script = doc.createElement('script');
    for (const { name, value } of old.attributes) script.setAttribute(name, value);
    script.textContent = old.textContent;
    return script;
  };
  if (el.matches('script')) return fresh(el);
  for (const old of el.querySelectorAll('script')) old.replaceWith(fresh(old));
  return el;
}
