import { ALLOWED_PARTS, BANNED_LONG, BANNED_TOKENS } from './bannedWords';

/**
 * 닉네임 규칙(설계 1절 · 3-6): 브라우저(입력 중 바로 알리기)와 서버(가입·닉네임 확인)가 같이 쓴다.
 * 2~12자, 한글 완성형·영문·숫자 + 가운데의 `-` `_`(맨 앞·맨 끝·두 개 연달아 금지), 욕설·예약어 금지. 중복은 서버가 nickKey로 본다.
 */

export const NICK_MIN = 2;
export const NICK_MAX = 12;
export type NickProblem = 'short' | 'long' | 'chars' | 'edge' | 'double' | 'banned';

/** 칸 아래 한 줄 안내(초안 — 화면 단계의 문구 윤문에서 다듬는다). */
export const NICK_PROBLEM_TEXT: Readonly<Record<NickProblem, string>> = {
  short: `닉네임은 ${NICK_MIN}자 이상이어야 합니다`,
  long: `닉네임은 ${NICK_MAX}자까지 쓸 수 있습니다`,
  chars: '한글·영문·숫자와 - _만 쓸 수 있습니다',
  edge: '- _는 맨 앞이나 맨 끝에 쓸 수 없습니다',
  double: '- _를 두 개 연달아 쓸 수 없습니다',
  banned: '쓸 수 없는 닉네임입니다',
};

/** 보이는 그대로 저장할 꼴: NFC(풀어 쓴 자모 → 완성형) + 앞뒤 공백 제거. */
export const normalizeNick = (raw: string): string => raw.normalize('NFC').trim();
/** 중복 검사 키(대소문자만 다른 이름은 같은 이름). */
export const nickKey = (raw: string): string => normalizeNick(raw).toLowerCase();

/** 완성형 한글(가–힣)·영문·숫자·`-` `_`만. 홑자모(ㅋ)·공백·그 밖의 기호·이모지는 여기서 걸린다. */
const ALLOWED = /^[가-힣A-Za-z0-9_-]+$/;

/** 숫자를 비슷하게 생긴 글자로 읽는다(s1bal → sibal, a55 → ass). 1은 i와 l 둘 다로 읽어 본다. 표에 없는 숫자는 뺀다. */
const LEET: Readonly<Record<string, string>> = { '0': 'o', '3': 'e', '4': 'a', '5': 's', '7': 't', '8': 'b', '9': 'g' };
const readDigits = (s: string, one: 'i' | 'l'): string => s.replace(/[0-9]/g, (d) => (d === '1' ? one : (LEET[d] ?? '')));

const TOKENS = new Set(BANNED_TOKENS);

/** form[at, at + len)가 봐주는 낱말(ALLOWED_PARTS) 하나 안에 통째로 들어 있는가. */
function excused(form: string, at: number, len: number): boolean {
  return ALLOWED_PARTS.some((a) => {
    for (let i = form.indexOf(a); i >= 0; i = form.indexOf(a, i + 1)) if (i <= at && at + len <= i + a.length) return true;
    return false;
  });
}

/** 부분 일치 금칙어가 (봐주는 낱말 밖에) 들어 있는가. */
function hasLong(form: string): boolean {
  return BANNED_LONG.some((w) => {
    for (let i = form.indexOf(w); i >= 0; i = form.indexOf(w, i + 1)) if (!excused(form, i, w.length)) return true;
    return false;
  });
}

function isBanned(nick: string): boolean {
  const lower = nick.toLowerCase();
  // 숫자를 그대로·글자로 읽은 꼴·뺀 꼴(기호는 아직 남긴다 — 조각 나누기에 쓴다)
  const variants = [lower, readDigits(lower, 'i'), readDigits(lower, 'l'), lower.replace(/[0-9]/g, '')];
  // 기호를 뺀 꼴도(시-발 → 시발)
  const forms = variants.flatMap((v) => [v, v.replace(/[-_]/g, '')]);
  if (forms.some(hasLong)) return true;
  // 낱말 전체: 이름 전체(위 꼴들), -·_로 나뉜 조각, -·_·숫자로 나뉜 조각(sex4you → sex)
  const pieces = [...forms, ...variants.flatMap((v) => v.split(/[-_]+/)), ...lower.split(/[-_0-9]+/)];
  return pieces.some((p) => TOKENS.has(p));
}

/** 닉네임의 첫 문제(없으면 undefined). 앞뒤 공백은 빼고 본다. */
export function checkNick(raw: string): NickProblem | undefined {
  const n = normalizeNick(raw);
  const len = [...n].length;
  if (len < NICK_MIN) return 'short';
  if (len > NICK_MAX) return 'long';
  if (!ALLOWED.test(n)) return 'chars';
  if (/^[-_]|[-_]$/.test(n)) return 'edge';
  if (/[-_]{2}/.test(n)) return 'double';
  if (isBanned(n)) return 'banned';
  return undefined;
}
