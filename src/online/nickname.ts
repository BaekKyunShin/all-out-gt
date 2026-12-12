import { ALLOWED_PARTS, ALLOWED_TAILS, BANNED_LONG, BANNED_TOKENS } from './bannedWords';

/**
 * 닉네임 규칙(설계 1절 · 3-6): 브라우저(입력 중 바로 알리기)와 서버(가입·닉네임 확인)가 같이 쓴다.
 * 2~12자, 완성된 한글·영문·숫자 + 가운데의 `-` `_`(맨 앞·맨 끝·두 개 연달아 금지), 욕설·예약어 금지. 중복은 서버가 nickKey로 본다.
 */

export const NICK_MIN = 2;
export const NICK_MAX = 12;
export type NickProblem = 'short' | 'long' | 'chars' | 'edge' | 'double' | 'banned';

/** 칸 아래 한 줄 안내(초안 — 화면 단계의 문구 윤문에서 다듬는다). */
export const NICK_PROBLEM_TEXT: Readonly<Record<NickProblem, string>> = {
  short: `닉네임은 ${NICK_MIN}자 이상이어야 합니다`,
  long: `닉네임은 ${NICK_MAX}자까지 쓸 수 있습니다`,
  chars: '완성된 한글·영문·숫자와 기호(- _)만 쓸 수 있습니다',
  edge: '기호(- _)는 맨 앞이나 맨 끝에 쓸 수 없습니다',
  double: '기호(- _)는 두 개 연달아 쓸 수 없습니다',
  banned: '쓸 수 없는 닉네임입니다',
};

/** 보이는 그대로 저장할 꼴: NFC(풀어 쓴 자모 → 완성형) + 앞뒤 공백 제거. */
export const normalizeNick = (raw: string): string => raw.normalize('NFC').trim();

/**
 * 중복 검사 키: 보이는 꼴을 소문자로 바꾸고, 헷갈리게 닮은 글자를 하나로 접는다(l·1 → i, 0 → o).
 * 대소문자만 다르거나 Ian/lan·B0B/BOB처럼 눈으로 가리기 어려운 이름이 따로 있으면 남을 사칭할 수 있어서다. 화면에는 친 그대로 보인다.
 */
export const nickKey = (raw: string): string => normalizeNick(raw).toLowerCase().replace(/[l1]/g, 'i').replace(/0/g, 'o');

/** 완성형 한글(가–힣)·영문·숫자·`-` `_`만. 홑자모(ㅋ)·공백·전각·폭 없는 글자·그 밖의 기호·이모지는 여기서 걸린다. */
const ALLOWED = /^[가-힣A-Za-z0-9_-]+$/;

const isHangul = (c: string | undefined): boolean => c !== undefined && c >= '가' && c <= '힣';

/** 숫자를 비슷하게 생긴 영문자로 읽는다(s1bal → sibal, a55 → ass). 1은 i와 l 둘 다로 읽어 본다. 표에 없는 숫자는 뺀다. */
const LEET: Readonly<Record<string, string>> = { '0': 'o', '3': 'e', '4': 'a', '5': 's', '7': 't', '8': 'b', '9': 'g' };
const readDigits = (s: string, one: 'i' | 'l'): string => s.replace(/[0-9]/g, (d) => (d === '1' ? one : (LEET[d] ?? '')));

/**
 * 한글에 붙은 숫자를 한국어로 읽는다(시8 → 시팔, 딸딸2 → 딸딸이). byNumber면 두 자리를 수로(18 → 십팔), 아니면 한 자리씩(일팔).
 * 한글에 닿지 않은 숫자는 그대로 둔다(kim18).
 */
const SINO = ['영', '일', '이', '삼', '사', '오', '육', '칠', '팔', '구'] as const;
function readKorean(s: string, byNumber: boolean): string {
  return s.replace(/[0-9]+/g, (run, at: number) => {
    if (!isHangul(s[at - 1]) && !isHangul(s[at + run.length])) return run;
    const d = [...run].map(Number);
    if (byNumber && d.length === 2 && d[0]! > 0) return `${d[0]! > 1 ? SINO[d[0]!] : ''}십${d[1]! > 0 ? SINO[d[1]!] : ''}`;
    return d.map((n) => SINO[n]).join('');
  });
}

/** 같은 글자를 셋 이상 늘여 쓴 것을 줄인다(fuuuck → fuck · 셋 이상 → 둘: assss → ass). 둘은 그대로 둔다(rapper·trapped). */
const shrinkToOne = (s: string): string => s.replace(/(.)\1{2,}/gu, '$1');
const shrinkToTwo = (s: string): string => s.replace(/(.)\1{2,}/gu, '$1$1');

const TOKENS = new Set(BANNED_TOKENS);
/** 셋 이상을 하나로 줄인 꼴에는 겹글자 없는 금칙어만 견준다(piss를 pis로 줄여 piston이 걸리지 않게 — 금칙어는 줄이지 않는다). */
const LONG_SINGLE = BANNED_LONG.filter((w) => !/(.)\1/u.test(w));

/** form[at, at + len)가 봐주는 낱말 하나 안에 통째로 들어 있는가. 끝말(ALLOWED_TAILS)은 바로 앞이 한글일 때만. */
function excused(form: string, at: number, len: number): boolean {
  const covers = (a: string, tail: boolean): boolean => {
    for (let i = form.indexOf(a); i >= 0; i = form.indexOf(a, i + 1)) {
      if (i <= at && at + len <= i + a.length && (!tail || isHangul(form[i - 1]))) return true;
    }
    return false;
  };
  return ALLOWED_PARTS.some((a) => covers(a, false)) || ALLOWED_TAILS.some((a) => covers(a, true));
}

/** 부분 일치 금칙어가 (봐주는 낱말 밖에) 들어 있는가. */
function hasLong(form: string, words: readonly string[]): boolean {
  return words.some((w) => {
    for (let i = form.indexOf(w); i >= 0; i = form.indexOf(w, i + 1)) if (!excused(form, i, w.length)) return true;
    return false;
  });
}

/** 낱말 하나가 짧은 금칙어인가: 그대로 · 끝의 복수 s를 뗀 꼴 · 늘여 쓴 것을 줄인 꼴. */
const isToken = (p: string): boolean => [p, p.replace(/s$/, ''), shrinkToTwo(p), shrinkToOne(p)].some((x) => TOKENS.has(x));

function isBanned(nick: string): boolean {
  // 부분 일치: 기호를 뺀 이름(시-발 → 시발)의 여러 꼴 — 숫자 그대로·영문자로 읽은 꼴(i·l)·뺀 꼴·한국어로 읽은 꼴(수·한 자리씩)
  const joined = nick.toLowerCase().replace(/[-_]/g, '');
  const forms = new Set([joined, readDigits(joined, 'i'), readDigits(joined, 'l'), joined.replace(/[0-9]/g, ''), readKorean(joined, true), readKorean(joined, false)]);
  for (const f of forms) {
    if (hasLong(f, BANNED_LONG) || hasLong(shrinkToTwo(f), BANNED_LONG) || hasLong(shrinkToOne(f), LONG_SINGLE)) return true;
  }
  // 낱말 전체: 소문자→대문자(BigAss)·한글↔그 밖(ass김) 경계에 틈을 넣고 -·_·틈(숫자 그대로인 꼴은 숫자도)으로 나눈 조각 + 이름 전체(위 꼴들)
  const marked = nick
    .replace(/([a-z])(?=[A-Z])/g, '$1 ')
    .replace(/([가-힣])(?=[^가-힣])|([^가-힣])(?=[가-힣])/g, '$1$2 ')
    .toLowerCase();
  const pieces = [
    ...[marked, readDigits(marked, 'i'), readDigits(marked, 'l'), marked.replace(/[0-9]/g, '')].flatMap((v) => v.split(/[\s_-]+/)),
    ...marked.split(/[\s_0-9-]+/),
    ...forms,
  ];
  return pieces.some((p) => p !== '' && isToken(p));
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
