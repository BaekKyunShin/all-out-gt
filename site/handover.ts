import { photoName, slowDelay } from './launch';
import { endLanding } from './life';

/**
 * 「게임 시작」: 페이지를 옮기지 않고 랜딩 문서가 그 자리에서 게임이 된다. 문서가 바뀌면 브라우저가 전체 화면을 끄기 때문이다(Fullscreen 표준) —
 * 문서를 그대로 두면 누른 순간 켠 전체 화면이 게임까지 이어진다. 게임은 `/play/`를 바로 연 것과 똑같이 돈다: 같은 HTML이고, 랜딩이 하던 일은
 * 모두 멈춘다(site/life.ts).
 *
 * 차례: 덮개(site/launch.ts)가 다 덮으면 그 밑에 게임 화면을 세우고(raiseGame), 전체 화면이 자리 잡으면 덮개를 걷은 뒤에야 게임 스크립트를 돌린다.
 * 덮개의 끝 모습이 게임 첫 로딩 화면과 같고 사진은 그 요소를 그대로 물려주어, 바뀌는 순간이 보이지 않는다.
 * 뒤로 가기는 주소만 바꾸므로(한 문서의 두 주소다) 랜딩(site/main.ts)과 게임(index.html)이 저마다 제 주소가 아니게 되면 새로 연다.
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

/** 게임 HTML과 CSS를 길어야 이만큼(ms) 기다린다. 넘으면 던진다 — 받는 것이 멈춰도 덮개에 갇히지 않게. */
export const PREPARE_MS = 8000;
/**
 * 전체 화면이 켜진 뒤 창이 화면만큼 커지기를 길어야 이만큼(ms) 기다린다(맥은 커지는 움직임이 1초 가까이 걸린다). 게임의 무거운 시작이 주 스레드를
 * 1~3초 멈추므로, 커지는 중에 시작하면 그동안 화면 가장자리가 빈다.
 */
const SETTLE_MS = 1200;

const wait = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));
/** 다음 프레임(탭이 가려져 프레임이 멈췄으면 0.1초 뒤 — 뒤에서도 게임을 마저 불러오게). */
const frame = (): Promise<void> => Promise.race([new Promise<void>((done) => requestAnimationFrame(() => done())), wait(100)]);

export async function handOver({ launch, href, page, covered, fullscreen }: Handover): Promise<void> {
  const { game, links } = await inTime(prepare(document, page, covered));

  endLanding();
  history.pushState(null, '', href);
  const reveal = raiseGame(document, game, launch, links);
  window.scrollTo({ top: 0, behavior: 'instant' });

  // 게임이 타이틀에서 전체 화면을 다시 켜지 않게(그사이 사람이 껐을 수 있다 — src/app/fullscreen.ts StartFullscreen).
  if (await settled(fullscreen)) document.documentElement.dataset.fullscreen = 'on';
  reveal();
}

/** 랜딩은 그대로 둔 채 받을 것을 다 받고 덮개가 다 덮을 때까지. */
async function prepare(doc: Document, page: Promise<string>, covered: Promise<void>): Promise<{ game: Document; links: HTMLLinkElement[] }> {
  const game = readGame(await page);
  preload(doc, game);
  const { links, ready } = hangStyles(doc, game);
  await Promise.all([ready, covered]);
  return { game, links };
}

function inTime<T>(work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const late = new Promise<never>((_, fail) => (timer = setTimeout(() => fail(new Error('게임을 제때 받지 못했다')), PREPARE_MS)));
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

/** 화면을 채우는 크기인가. 노치가 있는 맥은 위쪽 몇 %를 비운다. */
const fills = (w: number, h: number): boolean => w >= screen.width * 0.98 && h >= screen.height * 0.9;

/** 전체 화면이 켜졌으면 창이 화면만큼 커져 멈출 때까지 기다린다. 켜졌는지를 돌려준다(거절됐거나 답이 없으면 거짓 — 게임은 창으로 시작한다). */
async function settled(fullscreen: Promise<boolean>): Promise<boolean> {
  if (!(await Promise.race([fullscreen, wait(SETTLE_MS).then(() => false)]))) return false;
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

/** 덮개가 덮는 동안 게임 스크립트를 받아 뒤에서 읽어 두고(돌리지는 않는다), CSS도 먼저 받게 한다(걸어만 둔 CSS는 브라우저가 맨 뒤로 미룬다). */
function preload(doc: Document, game: Document): void {
  const add = (from: Element, href: string, attrs: Record<string, string>): void => {
    const link = doc.createElement('link');
    link.crossOrigin = from.getAttribute('crossorigin');
    for (const [name, value] of Object.entries({ ...attrs, href })) link.setAttribute(name, value);
    doc.head.append(link);
  };
  for (const script of game.querySelectorAll(`${MODULE}[src]`)) add(script, script.getAttribute('src')!, { rel: 'modulepreload' });
  for (const css of game.querySelectorAll('link[rel="stylesheet"]')) add(css, css.getAttribute('href')!, { rel: 'preload', as: 'style' });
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
 * 문서를 게임 HTML로 갈아 끼운다 — 덮개만 맨 위에 남기고. 인라인 스크립트는 바로 돌고(뒤로 가기 · 오류 지킴이 · 막대 위상), 게임 본체는 돌려주는 함수가 돌린다:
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
  // 로딩 사진은 덮개에서 물려받는다(passPhoto) → 고르고 받는 스크립트(data-direct)는 돌리지 않고, 사진마다 다른 맞춤만 정한다.
  const photo = photoName(launch.querySelector('.launch__art img')?.getAttribute('src'));
  if (photo) root.dataset.bootPhoto = photo;
  for (const script of game.querySelectorAll('script[data-direct]')) script.remove();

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
  if (launch.dataset.at) doc.getElementById('boot')!.style.setProperty('--boot-slow', slowDelay(Number(launch.dataset.at), Date.now()));

  return () => {
    for (const link of links) link.removeAttribute('media');
    for (const el of skin) el.remove();
    passPhoto(doc, launch);
    launch.remove();
    doc.head.append(...modules);
  };
}

/**
 * 로딩 사진은 덮개가 그려 둔 그 요소를 물려준다: 새 요소는 같은 사진도 다시 읽고 푸느라 한두 프레임 빈다.
 * 아직 안 왔거나 못 받은 사진은 바로 열 때(index.html)처럼 숨기고, 오면 서서히 세운다.
 */
function passPhoto(doc: Document, launch: HTMLElement): void {
  const shown = launch.querySelector<HTMLImageElement>('.launch__art img');
  const art = doc.getElementById('boot-art');
  if (!shown || !art) return;
  shown.removeAttribute('style');
  art.querySelector('img')?.replaceWith(shown);
  if (shown.complete && shown.naturalWidth) return;
  art.classList.add('is-wait');
  shown.addEventListener('load', () => art.classList.replace('is-wait', 'is-late'), { once: true });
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
