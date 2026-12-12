import { execFileSync } from 'node:child_process';
import type { OutputAsset, OutputBundle } from 'rolldown';
import type { Connect, Plugin } from 'vite';
import { CARS } from '../src/data/cars';
import { renderNews } from './news';
import { GAME_PARAMS } from './params';

/**
 * 랜딩 사이트(site/index.html)를 게임과 같은 빌드로 묶는다.
 *
 * 주소 구조
 * - 배포(dist·vercel): `/` = 랜딩, `/play/` = 게임(검색 제외 noindex). 빌드가 끝날 때 HTML 두 장의 자리를 바꾼다
 *   (게임 `index.html` → `play/index.html`, 랜딩 `site/index.html` → `index.html`). JS·CSS·에셋은 모두 절대 경로(`/assets/…`)라 그대로 맞는다.
 * - 개발 서버: 지금처럼 `/` = 게임(작업 습관·E2E 그대로), 랜딩은 `/site/`, `/play/`는 게임으로 넘긴다.
 *
 * 랜딩에 채우는 것
 * - `<!--@cars-->`: 차고 목록(src/data/cars.ts — 게임에 차가 늘면 같이 는다). 포털형 첫 화면에는 자리가 없다.
 * - `<!--@news-->`: 소식 목록(site/news.ts, 실제 커밋에서 옮긴 항목). 빌드 날짜에서 사흘 안의 소식에는 N 표시
 * - `%BUILD_DATE%`·`%BUILD_DATE_KO%`: 마지막 커밋 날짜(업데이트 표시·구조화 데이터)
 * - `%GAME_PARAMS%`: 게임이 읽는 주소 키 목록(site/params.ts). 첫 화면 주소에 이 키가 붙어 오면 게임으로 넘긴다.
 * - `#game-assets`: 게임 첫 화면이 받는 JS·CSS 목록(시작 버튼에 손이 가면 미리 받는다, site/prefetch.ts)
 */
export function landingSite(): Plugin {
  const date = buildDate();
  return {
    name: 'landing-site',
    enforce: 'post',
    configureServer(server) {
      server.middlewares.use(playAlias);
    },
    // vite preview도 배포(vercel.json)처럼 `/play` → `/play/`(안 하면 랜딩이 대신 나온다).
    configurePreviewServer(server) {
      server.middlewares.use(playSlash);
    },
    transformIndexHtml: {
      order: 'pre',
      handler(html, ctx) {
        if (!ctx.path.startsWith('/site/')) return html;
        return html
          .replace('<!--@cars-->', renderCars())
          .replace('<!--@news-->', renderNews(undefined, date))
          .replaceAll('%GAME_PARAMS%', JSON.stringify(GAME_PARAMS))
          .replaceAll('%BUILD_DATE_KO%', koDate(date))
          .replaceAll('%BUILD_DATE%', date);
      },
    },
    generateBundle(_options, bundle) {
      const game = htmlAsset(bundle, 'index.html');
      const site = htmlAsset(bundle, 'site/index.html');
      if (!game || !site) return;
      const landing = String(site.source).replace(
        /<script type="application\/json" id="game-assets">\[\]<\/script>/,
        `<script type="application/json" id="game-assets">${JSON.stringify(gameAssets(String(game.source)))}</script>`,
      );
      delete bundle['index.html'];
      delete bundle['site/index.html'];
      // 검색 결과에는 랜딩만 나온다(게임 페이지는 설명 글이 없는 캔버스). 링크는 따라가도 된다.
      const play = String(game.source).replace('<meta charset="UTF-8" />', '<meta charset="UTF-8" />\n    <meta name="robots" content="noindex, follow" />');
      this.emitFile({ type: 'asset', fileName: 'play/index.html', source: play });
      this.emitFile({ type: 'asset', fileName: 'index.html', source: landing });
    },
  };
}

const playSlash: Connect.NextHandleFunction = (req, res, next) => {
  const m = /^\/play(\?.*)?$/.exec(req.url ?? '');
  if (!m) return next();
  res.statusCode = 308;
  res.setHeader('Location', `/play/${m[1] ?? ''}`);
  res.end();
};

/** 개발 서버: `/play`·`/play/?…` → 게임(`/?…`). */
const playAlias: Connect.NextHandleFunction = (req, _res, next) => {
  const url = req.url ?? '';
  const m = /^\/play\/?(\?.*)?$/.exec(url);
  if (m) req.url = `/${m[1] ?? ''}`;
  next();
};

function htmlAsset(bundle: OutputBundle, name: string): OutputAsset | undefined {
  const a = bundle[name];
  return a && a.type === 'asset' ? a : undefined;
}

/** 게임 HTML이 첫 화면에 받는 파일(모듈 스크립트·미리 받는 모듈·스타일). */
export function gameAssets(html: string): string[] {
  const out = new Set<string>();
  for (const m of html.matchAll(/<script type="module"[^>]*\ssrc="([^"]+)"/g)) out.add(m[1]!);
  for (const m of html.matchAll(/<link rel="(?:modulepreload|stylesheet)"[^>]*\shref="([^"]+)"/g)) out.add(m[1]!);
  return [...out].filter((h) => h.startsWith('/assets/'));
}

function buildDate(): string {
  try {
    return execFileSync('git', ['log', '-1', '--format=%cs'], { encoding: 'utf8' }).trim();
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

function koDate(iso: string): string {
  const [, m, d] = iso.split('-').map(Number);
  return `${m}월 ${d}일`;
}

const CLASS_ORDER = ['S', 'A', 'B'] as const;
const BRAND_KO: Record<string, string> = {
  Mazda: '마쓰다',
  Ford: '포드',
  BMW: 'BMW',
  Porsche: '포르쉐',
  Nissan: '닛산',
  Audi: '아우디',
  'Mercedes-AMG': '메르세데스-AMG',
  Ferrari: '페라리',
  McLaren: '맥라렌',
  Lamborghini: '람보르기니',
  Bugatti: '부가티',
};

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** 차고 카드(정적 HTML — 검색 엔진이 그대로 읽는다). S → A → B, 같은 등급은 출력 높은 순. */
export function renderCars(): string {
  const cars = [...CARS].sort(
    (a, b) => CLASS_ORDER.indexOf(a.carClass as 'S') - CLASS_ORDER.indexOf(b.carClass as 'S') || b.engine.powerHp - a.engine.powerHp,
  );
  return cars
    .map((c) => {
      const name = `${c.brand} ${c.model}`;
      const ko = BRAND_KO[c.brand] ?? c.brand;
      return `<li class="car" data-class="${esc(c.carClass)}">
              <a class="car__link" href="/play/?car=${encodeURIComponent(c.id)}" data-play data-car="${esc(c.id)}">
                <span class="car__head">
                  <span class="car__name"><span class="car__brand">${esc(ko)}</span><span class="car__model">${esc(c.model)}</span></span>
                  <span class="car__class" title="${esc(c.carClass)} 클래스">${esc(c.carClass)}</span>
                </span>
                <img class="car__img" src="/assets/cars/thumbs/${encodeURIComponent(c.id)}.webp" width="960" height="320" loading="lazy" decoding="async" alt="${esc(name)} 옆모습" />
                <span class="car__specs">
                  <span><b class="num">${c.engine.powerHp.toLocaleString('en-US')}<i>hp</i></b><small>출력</small></span>
                  <span><b class="num">${c.targets.zeroTo100.toFixed(1)}<i>초</i></b><small>제로백</small></span>
                  <span><b class="num">${c.targets.topSpeedKmh}<i>km/h</i></b><small>최고 속도</small></span>
                </span>
                <span class="car__go">이 차로 달리기</span>
              </a>
            </li>`;
    })
    .join('\n            ');
}
