/**
 * 「에셋 출처·라이선스」 창(site/index.html의 `#info-credits`)에 들어갈 목록. 빌드가 `<!--@credits-->` 자리에 그린다(site/plugin.ts).
 * 원본은 게임이 쓰는 public/assets/credits.json 하나다(손으로 따로 적지 않는다).
 *
 * CC BY 계열은 저작자 표시가 조건이라 항목마다 제목·만든 사람·라이선스·원본 주소를 그대로 보인다.
 * 원본 주소는 모델·재질을 받은 곳(Sketchfab·Poly Haven·ambientCG)이고, 저장소 주소는 싣지 않는다.
 * 원본이 웹 주소가 아닌 항목(게임 안에서 원본 모델로 만든 파생물)은 링크 없이 「원본 모델과 같은 조건」으로 적는다.
 * 표준 문서 주소가 없는 조건(퍼블릭 도메인 · swisstopo)은 이름만 적는다.
 */
export interface Credit {
  key: string;
  title: string;
  authors: string[];
  source: string;
  license: string;
}

/** 라이선스 이름 → 표준 문서 주소. Sketchfab의 CC 표기는 4.0판이다. */
const LICENSE_URL: Record<string, string> = {
  'CC Attribution': 'https://creativecommons.org/licenses/by/4.0/',
  'CC Attribution-NonCommercial': 'https://creativecommons.org/licenses/by-nc/4.0/',
  'CC Attribution-NonCommercial-ShareAlike': 'https://creativecommons.org/licenses/by-nc-sa/4.0/',
  CC0: 'https://creativecommons.org/publicdomain/zero/1.0/',
};
const LICENSE_SHORT: Record<string, string> = {
  'CC Attribution': 'CC BY 4.0',
  'CC Attribution-NonCommercial': 'CC BY-NC 4.0',
  'CC Attribution-NonCommercial-ShareAlike': 'CC BY-NC-SA 4.0',
  CC0: 'CC0',
  'Public domain (U.S. Government work)': 'Public domain',
};

/** key 앞부분으로 묶는다. 순서가 곧 창에 보이는 순서. */
const GROUPS: [prefix: string, name: string][] = [
  ['car-', '자동차'],
  ['crowd-', '관중'],
  ['sky-', '하늘'],
  ['facade-', '건물 외벽'],
  ['rooftop-', '지붕'],
  ['model-', '나무·소품'],
  ['prop-', '나무·소품'],
  ['terrain-', '지형·항공사진'],
  ['texture-', '바닥·벽 재질'],
];

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const isWeb = (u: string): boolean => /^https:\/\//.test(u) && !/github/i.test(u);

function row(c: Credit): string {
  const web = isWeb(c.source);
  // 파생물: 「차 옆모습 썸네일 12장(경로) — 설명」 → 「차 옆모습 썸네일」
  const title = web ? c.title : c.title.split(/[(—]/)[0]!.replace(/\s*\d+장$/, '').trim();
  const name = web ? `<a href="${esc(c.source)}" rel="noopener" target="_blank">${esc(title)}</a>` : esc(title);
  const lic = LICENSE_URL[c.license]
    ? `<a href="${LICENSE_URL[c.license]}" rel="noopener license" target="_blank">${LICENSE_SHORT[c.license]}</a>`
    : web
      ? esc(LICENSE_SHORT[c.license] ?? c.license)
      : '원본 모델과 같은 조건';
  return `<li><span class="credits__title">${name}</span><span class="credits__meta">${esc(c.authors.join(', '))} · ${lic}</span></li>`;
}

export function renderCredits(list: Credit[]): string {
  const names = [...new Set(GROUPS.map(([, n]) => n))];
  const byName = new Map<string, Credit[]>(names.map((n) => [n, []]));
  const rest: Credit[] = [];
  for (const c of list) {
    const g = GROUPS.find(([p]) => c.key.startsWith(p));
    (g ? byName.get(g[1])! : rest).push(c);
  }
  if (rest.length) byName.set('기타', rest);
  return [...byName]
    .filter(([, items]) => items.length)
    .map(
      ([name, items]) => `<section class="credits__group"><h3>${esc(name)}</h3><ul>${items.map(row).join('')}</ul></section>`,
    )
    .join('\n');
}
