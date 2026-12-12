/**
 * 첫 화면 「소식」 목록. 지어낸 소식은 넣지 않는다: 항목마다 main 브랜치에 실제로 들어간 커밋(source)이 있다.
 * 새 소식은 맨 위에 추가한다. 빌드가 `<!--@news-->` 자리에 목록을 그린다(site/plugin.ts).
 */
export type NewsTag = '공지' | '업데이트' | '패치';

export interface NewsItem {
  /** 반영된 날(커밋 날짜, YYYY-MM-DD). */
  date: string;
  tag: NewsTag;
  /** 공지 제목 형식: 명사로 끝낸다. */
  title: string;
  /** 근거 커밋(main). 제목을 누르면 이 커밋으로 간다. */
  source: string;
}

export const NEWS: NewsItem[] = [
  { date: '2026-12-12', tag: '공지', title: '게임 이름 ALL OUT GT로 변경 안내', source: '6253012' },
  { date: '2026-12-12', tag: '공지', title: '공개 주소 all-out-gt.vercel.app 이전 안내', source: 'a659326' },
  { date: '2026-12-07', tag: '업데이트', title: '기록 도전 모드 추가', source: 'e2a3875' },
  { date: '2026-12-07', tag: '패치', title: 'RX-7 후미등이 전조등처럼 빛나던 오류 수정', source: 'ce73d64' },
  { date: '2026-12-05', tag: '패치', title: 'AI 상대 난이도 조정 및 앞차 정체 현상 수정', source: '529850d' },
  { date: '2026-12-02', tag: '업데이트', title: '조향 감각 조정 및 F 키 전체 화면 추가', source: '79c8903' },
  { date: '2026-12-01', tag: '업데이트', title: '새 트랙 크레센트 베이 서킷 추가', source: 'f932394' },
  { date: '2026-12-01', tag: '업데이트', title: '저사양 PC 그래픽 품질 안내 추가', source: 'e5630eb' },
  { date: '2026-11-30', tag: '패치', title: '비 오는 날 노면이 검게 보이는 현상 수정', source: '1804ea1' },
];

export const NEWS_TABS: (NewsTag | '전체')[] = ['전체', '공지', '업데이트', '패치'];

const REPO = 'https://github.com/BaekKyunShin/all-out-gt';
const WEEK = ['일', '월', '화', '수', '목', '금', '토'];

/** '2026-12-12' → '12.12(토)'. 요일은 달력으로 계산한다(손으로 적지 않는다). */
export function newsDate(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number) as [number, number, number];
  const day = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return `${m}.${d}(${WEEK[day]})`;
}

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** 목록 줄(정적 HTML). 탭은 data-tag로 거른다(site/main.ts). */
export function renderNews(items: NewsItem[] = NEWS): string {
  return items
    .map(
      (n) => `<li class="news__row" data-tag="${esc(n.tag)}">
                <a href="${REPO}/commit/${esc(n.source)}" rel="noopener">
                  <span class="news__tag" data-t="${esc(n.tag)}">[${esc(n.tag)}]</span>
                  <span class="news__title">${esc(n.title)}</span>
                  <time class="news__date" datetime="${esc(n.date)}">${newsDate(n.date)}</time>
                </a>
              </li>`,
    )
    .join('\n              ');
}
