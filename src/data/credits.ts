import { assetUrl } from '../core/assetUrl';

/**
 * 에셋 출처 목록(`public/assets/credits.json` — 에셋 스크립트가 `addCredit`으로 쌓는다).
 * 게임 안 크레딧 화면이 이 파일을 그대로 읽어 보여 준다: 새 에셋을 스크립트로 받으면 화면에도 저절로 나온다.
 */
export interface CreditItem {
  /** `<종류>-<이름>` (예: `car-audi-r8-v10`, `sky-day`). 앞 낱말이 화면의 묶음을 정한다. */
  key: string;
  title: string;
  authors: readonly string[];
  /** 원본이 있는 웹 주소(파생물은 만든 스크립트 경로). */
  source: string;
  license: string;
}

const FILE = 'assets/credits.json';
/** 목록을 받지 못했을 때 화면에 알려 줄 주소. */
export const CREDITS_URL = `/${FILE}`;

const isText = (v: unknown): v is string => typeof v === 'string';

function isCredit(v: unknown): v is CreditItem {
  if (typeof v !== 'object' || v === null) return false;
  const o = v as Record<string, unknown>;
  return isText(o.key) && isText(o.title) && isText(o.source) && isText(o.license) && Array.isArray(o.authors) && o.authors.every(isText);
}

/** 받은 JSON에서 모양이 맞는 항목만 고른다(파일이 깨졌어도 화면이 죽지 않게). */
export function parseCredits(json: unknown): CreditItem[] {
  return Array.isArray(json) ? json.filter(isCredit) : [];
}

export async function fetchCredits(): Promise<CreditItem[]> {
  const res = await fetch(assetUrl(FILE));
  if (!res.ok) throw new Error(`출처 목록을 받지 못했다(${res.status})`);
  return parseCredits(await res.json());
}
