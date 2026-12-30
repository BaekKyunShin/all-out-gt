/** 파일(assets/ 안의 경로) → 내용의 지문. */
type Prints = Readonly<Record<string, string>>;

/** 배포 빌드가 채운다(site/assetPrints.ts). 개발 서버와 시험에는 없다. */
const PRINTS = (import.meta.env.ASSET_PRINTS ?? {}) as Prints;

export function withPrint(path: string, prints: Prints): string {
  const print = prints[path.slice('assets/'.length)];
  return `${import.meta.env.BASE_URL}${path}${print ? `?v=${print}` : ''}`;
}

/**
 * 받는 자료(public/assets)의 주소. 받는 것은 모두 여기서 주소를 짓는다(assetUrl.test.ts가 지킨다).
 * 배포에서는 그 파일 내용의 지문이 붙는다: 지문이 붙은 요청만 1년 캐시라(vercel.json) 다시 올 때 되묻지 않고, 내용이 바뀌면 주소가 바뀌어 새로 받는다.
 * 같은 파일을 지문 없는 주소로도 부르면 두 번 받는다.
 */
export const assetUrl = (path: string): string => withPrint(path, PRINTS);
