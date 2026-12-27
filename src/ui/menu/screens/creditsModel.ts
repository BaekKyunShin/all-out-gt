import type { CreditItem } from '../../../data/credits';

/** 크레딧 화면의 한 줄. */
export interface CreditRow {
  title: string;
  /** 제작자(여럿이면 쉼표로 이음). */
  by: string;
  /** 짧은 라이선스 표기(CC BY-NC-SA 등). */
  license: string;
  /** 원본 페이지 주소. */
  link: string;
}

export interface CreditGroup {
  id: string;
  label: string;
  rows: CreditRow[];
}

/** 묶음 순서와 이름: 출처 표기가 필요한 것(차·관중)부터. 키의 앞 낱말로 고른다. */
const KINDS: readonly { id: string; label: string }[] = [
  { id: 'car', label: '차 모델' },
  { id: 'crowd', label: '관중' },
  { id: 'sky', label: '하늘 사진' },
  { id: 'model', label: '나무·바위·집' },
  { id: 'prop', label: '거리 소품' },
  { id: 'facade', label: '건물 외벽' },
  { id: 'rooftop', label: '옥상' },
  { id: 'terrain', label: '산과 협곡의 지형·항공사진' },
  { id: 'texture', label: '노면·벽 재질' },
  { id: 'sound', label: '소리' },
];
const OTHER = { id: 'other', label: '기타' };

const LICENSE_CODES: Readonly<Record<string, string>> = {
  'CC Attribution-NonCommercial-ShareAlike': 'CC BY-NC-SA',
  'CC Attribution-NonCommercial': 'CC BY-NC',
  'CC Attribution': 'CC BY',
  'Public domain (U.S. Government work)': 'Public domain',
};

/** 라이선스 이름을 흔히 쓰는 짧은 표기로. 모르는 이름은 그대로. */
export function licenseCode(license: string): string {
  if (license.startsWith('원본 모델과 같은 조건')) return '원본과 같은 조건';
  return LICENSE_CODES[license] ?? license;
}

const isWebLink = (source: string): boolean => /^https?:\/\//.test(source);

/**
 * 출처 목록을 종류별로 묶는다. 빈 묶음은 빼고, 묶음 안은 파일 순서 그대로.
 * 출처가 웹 주소가 아닌 항목은 밖에서 가져온 것이 아니라 우리가 만든 파생물의 기록(차 썸네일)이라 목록에 넣지 않는다
 * — 그 조건은 화면 머리말이 밝힌다.
 */
export function creditGroups(items: readonly CreditItem[]): CreditGroup[] {
  const groups = [...KINDS, OTHER].map((k) => ({ ...k, rows: [] as CreditRow[] }));
  const other = groups[groups.length - 1]!;
  for (const it of items) {
    if (!isWebLink(it.source)) continue;
    const kind = it.key.split('-')[0];
    const group = groups.find((g) => g.id === kind) ?? other;
    group.rows.push({ title: it.title, by: it.authors.join(', '), license: licenseCode(it.license), link: it.source });
  }
  return groups.filter((g) => g.rows.length > 0);
}
