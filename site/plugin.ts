import { execFileSync } from 'node:child_process';
import type { OutputAsset, OutputBundle } from 'rolldown';
import type { Connect, Plugin } from 'vite';
import credits from '../public/assets/credits.json';
import { type Credit, renderCredits } from './credits';
import { latestNews, newsDate, pruneNewsTabs, renderLog, renderNews } from './news';
import { fillHeadScript } from './params';
import { trackKm } from './tracklen';

/**
 * 랜딩 사이트(site/index.html)를 게임과 같은 빌드로 묶는다.
 *
 * 주소 구조
 * - 배포(dist·vercel): `/` = 랜딩, `/play/` = 게임(검색 제외 noindex). 빌드가 끝날 때 HTML 두 장의 자리를 바꾼다
 *   (게임 `index.html` → `play/index.html`, 랜딩 `site/index.html` → `index.html`). JS·CSS·에셋은 모두 절대 경로(`/assets/…`)라 그대로 맞는다.
 * - 개발 서버: 지금처럼 `/` = 게임(작업 습관·E2E 그대로), 랜딩은 `/site/`, `/play/`는 게임으로 넘긴다.
 *
 * 랜딩에 채우는 것
 * - `<!--@news-->`: 소식 목록(site/news.ts, 실제 커밋에서 옮긴 항목). 빌드 날짜에서 사흘 안의 소식에는 N 표시
 * - `<!--@log-->`·`<!--@credits-->`: 사이트 안 안내 창의 업데이트 기록과 에셋 출처(public/assets/credits.json). 저장소 링크 없이 빌드 때 채운다
 * - `<!--@latest-->`: 첫 화면 기록 띠의 「최신 소식」 칸(맨 위 소식 하나). 둘 다 함수로 넘겨 제목 속 `$&` 같은 글자가 치환 패턴으로 읽히지 않게 한다
 * - `<!--@km:트랙-->`: 트랙 카드의 길이(site/tracklen.ts, 게임 트랙 데이터로 잰다)
 * - `%BUILD_DATE%`·`%BUILD_DATE_KO%`: 마지막 커밋 날짜(구조화 데이터 · 업데이트 표시). 표시는 소식과 같은 12.12(토) 꼴
 * - `%GAME_PARAMS%`: 게임이 읽는 주소 키 목록(site/params.ts). 첫 화면 주소에 이 키가 붙어 오면 게임으로 넘긴다.
 * - `%INVITE_LINK%`: 친구 방 초대 코드를 읽는 정규식(src/online/room/invite.ts). 휴대폰이면 게임으로 넘기지 않고 안내를 그린다(site/invite.ts)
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
        return pruneNewsTabs(fillHeadScript(html))
          .replace('<!--@news-->', () => renderNews(undefined, date))
          .replace('<!--@latest-->', () => latestNews())
          .replace('<!--@log-->', () => renderLog())
          .replace('<!--@credits-->', () => renderCredits(credits as Credit[]))
          .replace(/<!--@km:([a-z]+)-->/g, (_m, id: string) => trackKm(id))
          .replaceAll('%BUILD_DATE_KO%', newsDate(date))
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
