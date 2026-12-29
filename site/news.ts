/**
 * 첫 화면 「소식」 목록. 지어낸 소식은 넣지 않는다: 항목마다 main 브랜치에 실제로 들어간 커밋(source)이 있다.
 * 새 소식은 맨 위에 추가한다. 빌드가 `<!--@news-->` 자리에 목록을 그린다(site/plugin.ts).
 */
/** 분류는 둘(2026-12-13): 버그 수정·조정(예전 「패치」)도 「업데이트」에 넣는다. */
export type NewsTag = '공지' | '업데이트';

export interface NewsItem {
  /** 공개한 날(배포한 날, YYYY-MM-DD — 보통 근거 커밋 날짜와 같다). 배포가 늦어지면 그날로 고친다. */
  date: string;
  tag: NewsTag;
  /** 공지 제목 형식: 명사로 끝낸다. */
  title: string;
  /** 근거 커밋(main). 사이트에는 링크로 싣지 않고, 지어낸 소식이 아니라는 기록으로만 둔다. */
  source: string;
}

export const NEWS: NewsItem[] = [
  // 메뉴 이름과 서킷 이름(뒤의 「오픈」까지), 끝의 「버그 수정」은 휴대폰에서 두 줄로 갈라지지 않게 줄을 바꾸지 않는 빈칸으로 잇는다
  { date: '2026-12-31', tag: '업데이트', title: '차 성능 조정, 더 치열해진 싱글\u00a0레이스', source: '0afe4406' },
  { date: '2026-12-30', tag: '공지', title: '개인정보 처리방침 안내', source: '5893fc39' },
  { date: '2026-12-28', tag: '업데이트', title: '코너가 더 잘 보이도록 주행 시점 개선, 방향\u00a0표지판\u00a0추가', source: 'c43245a8' },
  { date: '2026-12-27', tag: '업데이트', title: '사파리에서 화면이 흐리던 버그\u00a0수정', source: '31c0db2c' },
  { date: '2026-12-27', tag: '업데이트', title: '실제 유타 협곡 지형으로 만든 새 서킷 ‘레드\u00a0캐니언’\u00a0오픈', source: '4796ae8' },
  { date: '2026-12-26', tag: '업데이트', title: '날씨·시간대를 바꿀 때 화면이 깜빡이던 버그\u00a0수정', source: '3dfad53' },
  { date: '2026-12-24', tag: '업데이트', title: '실제 알프스를 달린다! 새 서킷 ‘알프스\u00a0밸리’\u00a0오픈', source: '10247ed' },
  { date: '2026-12-24', tag: '업데이트', title: '눈길 드리프트에 눈보라 효과 추가', source: 'f5ab1b6' },
  { date: '2026-12-24', tag: '업데이트', title: '드리프트 기능 개선', source: '5756a03' },
  { date: '2026-12-23', tag: '업데이트', title: '친구를 초대해 실시간으로 함께 달리는 ‘친구와\u00a0레이스’ 오픈', source: '58f7640' },
  { date: '2026-12-22', tag: '업데이트', title: '랭킹에 오른 다른 유저의 기록에 도전하기 기능 추가', source: '2c7fa40' },
  { date: '2026-12-20', tag: '공지', title: '기록 도전 랭킹 오픈, 기존 기록은 초기화', source: 'ec229c6' },
  { date: '2026-12-12', tag: '공지', title: '공개 주소 변경과 기존 기록 안내', source: '720d6d2' },
  { date: '2026-12-12', tag: '공지', title: '게임 이름 ALL OUT GT로 변경', source: '6253012' },
  { date: '2026-12-07', tag: '업데이트', title: '기록 도전 모드 오픈', source: 'e2a3875' },
  { date: '2026-12-07', tag: '업데이트', title: 'RX-7 후미등이 전조등처럼 빛나던 버그\u00a0수정', source: 'ce73d64' },
  { date: '2026-12-01', tag: '업데이트', title: '새 트랙 크레센트 베이 서킷 추가', source: 'f932394' },
];

/** 첫 화면에 보이는 줄 수(탭마다). 포털 소식 목록처럼 짧게 두고 나머지는 「지난 소식 모두 보기」로 여는 소식 창으로. */
export const NEWS_MAX = 5;
/** 빌드 날짜에서 이 날수 안에 올라온 소식에는 N 표시를 단다(밤에 올리며 다음 날로 적은 소식에도). */
export const NEW_DAYS = 3;

export const NEWS_TABS: (NewsTag | '전체')[] = ['전체', '공지', '업데이트'];

const WEEK = ['일', '월', '화', '수', '목', '금', '토'];

/** '2026-12-12' → '12.12(토)'. 요일은 달력으로 계산한다(손으로 적지 않는다). */
export function newsDate(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number) as [number, number, number];
  const day = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return `${m}.${d}(${WEEK[day]})`;
}

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** 두 날짜(YYYY-MM-DD) 사이 날수. */
function daysBetween(a: string, b: string): number {
  const t = (iso: string): number => {
    const [y, m, d] = iso.split('-').map(Number) as [number, number, number];
    return Date.UTC(y, m - 1, d);
  };
  return Math.round((t(b) - t(a)) / 86_400_000);
}

/** 첫 화면에 그리는 소식: 「전체」의 맨 위 NEWS_MAX줄과, 분류 탭을 골랐을 때 채울 그 분류의 맨 위 NEWS_MAX줄. */
function frontNews(items: NewsItem[]): { item: NewsItem; older: boolean }[] {
  const seen = new Map<NewsTag, number>();
  return items.flatMap((item, i) => {
    const nth = seen.get(item.tag) ?? 0;
    seen.set(item.tag, nth + 1);
    return nth < NEWS_MAX ? [{ item, older: i >= NEWS_MAX }] : [];
  });
}

/**
 * 목록 줄(정적 HTML). 탭은 data-tag로 거르고, 「전체」에서는 data-older 줄(분류 탭에만 드는 줄)을 숨긴다(site/main.ts).
 * 제목은 줄임표 없이 두 줄까지 접힌다(site.css).
 * 줄을 누르면 사이트 안 소식 창이 열린다(site/info.ts). 스크립트가 없으면 같은 창이 #info-log로 펼쳐진다.
 * today(빌드 날짜)가 있으면 최근 소식에 N 표시를 붙인다.
 */
export function renderNews(items: NewsItem[] = NEWS, today?: string): string {
  return frontNews(items)
    .map(({ item: n, older }) => {
      const isNew = today !== undefined && daysBetween(n.date, today) < NEW_DAYS;
      return `<li class="news__row" data-tag="${esc(n.tag)}"${older ? ' data-older hidden' : ''}>
                <a href="#info-log" data-info-open="log">
                  <span class="news__tag" data-t="${esc(n.tag)}">${esc(n.tag)}</span>
                  <span class="news__title">${esc(n.title)}${isNew ? '<span class="news__new"><span aria-hidden="true">N</span><span class="sr-only">새 소식</span></span>' : ''}</span>
                  <time class="news__date" datetime="${esc(n.date)}">${newsDate(n.date)}</time>
                </a>
              </li>`;
    })
    .join('\n              ');
}

/**
 * 소식이 한 줄도 없는 분류의 탭은 빌드에서 뺀다(5인 검토, 2026-12-13).
 * 빈 탭을 누르면 「아직 올라온 소식이 없어요」가 떠서 운영이 멈춘 사이트처럼 보인다. 「전체」는 늘 둔다.
 */
export function pruneNewsTabs(html: string, items: NewsItem[] = NEWS): string {
  const shown = new Set<string>(items.map((n) => n.tag));
  return html.replace(/[ \t]*<button type="button" role="tab"[^>]*\sdata-tab="([^"]+)"[^>]*>[^<]*<\/button>\n?/g, (m, tag: string) =>
    tag === '전체' || shown.has(tag) ? m : '',
  );
}

/** 첫 화면 기록 띠의 「최신 소식」 칸 글(정적 HTML): 맨 위 소식의 제목과 날짜. 빌드가 `<!--@latest-->` 자리에 넣는다. */
export function latestNews(items: NewsItem[] = NEWS): string {
  const n = items[0];
  if (!n) return '';
  return `<span class="strip__value strip__value--text">${esc(n.title)}</span><span class="strip__sub"><time datetime="${esc(n.date)}">${newsDate(n.date)}</time> · ${esc(n.tag)}</span>`;
}

/**
 * 소식 창(「지난 소식 모두 보기」)의 전체 목록(정적 HTML). 빌드가 `<!--@log-->` 자리에 넣는다. 첫 화면 소식과 같은 항목을 모두, 최신순으로.
 * 날짜에는 해가 없으니 두 해에 걸치면 해마다 머리줄을 넣는다.
 * 바깥(저장소) 링크는 달지 않는다.
 */
export function renderLog(items: NewsItem[] = NEWS): string {
  const year = (n: NewsItem): string => n.date.slice(0, 4);
  const years = new Set(items.map(year)).size > 1;
  return items
    .map(
      (n, i) => `${years && (i === 0 || year(items[i - 1]!) !== year(n)) ? `<li class="log__year">${year(n)}</li>\n` : ''}<li><time datetime="${esc(n.date)}">${newsDate(n.date)}</time><span class="news__tag" data-t="${esc(n.tag)}">${esc(n.tag)}</span><span class="log__title">${esc(n.title)}</span></li>`,
    )
    .join('\n');
}
