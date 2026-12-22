import { CURSE_LONG, CURSE_TOKENS } from '../bannedWords';
import { excused, LEET, SINO } from '../nickname';
import { CHAT_MAX } from './parse';

/**
 * 대기실 채팅의 욕설 가리기(설계 2-2): 막지 않고 욕설만 「***」로 바꾼다. 방 서버(Cloudflare)에서 돈다.
 * 목록 · 봐주는 낱말 · 읽는 법(숫자를 글자로 · 끼운 `-` `_`와 숫자 · 셋 이상 늘여 쓰기)은 닉네임 규칙과 같고, 다른 점은 셋이다.
 * - 예약어(공식 · 시스템 …)는 보지 않는다.
 * - 욕설이 든 낱말을 통째로 가리지 않고 욕설 부분만 가린다(씨발ㅋㅋ → ***ㅋㅋ): 한국어는 조사와 뒷말이 붙어 있어 통째로 가리면 하던 말까지 사라진다.
 * - 헷갈리면 가리지 않는다. 친구끼리의 방이라 욕설이 새는 것보다 평범한 말이 가려지는 것이 더 나쁘다. 닉네임에는 드문
 *   끝말(해보지 · 혼자지)과 붙여 쓴 말(역시빨라)이 문장에는 흔해 PLAIN_CONTEXT가 더 봐준다.
 */

/** 목록에 있지만 채팅에서는 보통 말: 웃음(kkk) · 빈칸(비번 xxx) · 「네 것」(니거 차 뭐야). */
const PLAIN_WORDS: ReadonlySet<string> = new Set(['kkk', 'xxx', '니거']);
const LONG = CURSE_LONG.filter((w) => !PLAIN_WORDS.has(w));
/** 홀로 설 때만 욕설인 낱말. 영문은 복수(-s)도. */
const TOKENS = CURSE_TOKENS.filter((w) => !PLAIN_WORDS.has(w)).flatMap((w) => (/[a-z]/.test(w) ? [w, `${w}s`] : [w]));

/** 욕설과 글자가 겹치는 보통 말. 욕설이 이 안에 통째로 들어 있으면 봐준다. */
const PLAIN_CONTEXT: readonly RegExp[] = [
  // 보다 · 자다: 앞말이 붙은 꼴(해보지 · 혼자지) · 뒷말(보지 말고 · 보지도 않고 · 자지 왜) · 앞 낱말(안 보지 · 민수 자지?).
  // 앞 낱말이 「내 · 니」이거나 뒤에 「가 · 에」가 붙으면 욕설이다(내 보지 · 저 보지가)
  /[가-힣][보자]지/g,
  /[보자]지(?:[는도를]? ?[마말않못]| ?[그뭐왜]|요|만)/g,
  /(?![내니네의큰])[가-힣] [보자]지(?![가에의])/g,
  // 「-시」 「씨」 뒤에 붙여 쓴 말, 시각(8시발 기차 · 7시8분)
  /시발[점역]|[게도동역임잠즉택표혹]시발|다시발[견동사]|[0-9]시발/g,
  /[시씨]빨[리라랐간강]|씨벌써/g,
  /[시씨]8[시분초명번랩등기대바개월일위]/g,
  // 18년식 · 18년 전(욕은 부르는 말 「18년아」만)
  /18년(?!아)/g,
  // 개수(두개색 · 2개시키자)와 색 이름(안개색 · 번개색)
  /[한두세네섯곱덟홉열몇러번안조0-9]개(?:색|시키)|개색[깔상]|개시키[자고면]/g,
  // 씹다
  /씹[는어었네냐지고을으던히힌힘혀혔]/g,
  /[전감]염병|[왼른]쪽발이|한강간/g,
  /sexy/gi,
];

/** 글의 한 토막 [from, to). */
interface Span { from: number; to: number }
/** 욕설을 찾으려고 읽은 꼴. 글자마다 원래 글의 어느 토막인지 안다(가릴 자리는 원래 글에 있다). */
interface Reading { text: string; spans: Span[] }

const KOREAN: Readonly<Record<string, string>> = Object.fromEntries(Object.entries(SINO));
/** 숫자를 글자로 읽는 법: 닮은 영문자(1은 i나 l) · 한국어(1은 일이나 십 — 18놈). 표에 없는 숫자는 건너뛴다. */
const DIGITS: readonly Readonly<Record<string, string>>[] = [{ ...LEET, 1: 'i' }, { ...LEET, 1: 'l' }, KOREAN, { ...KOREAN, 1: '십' }];

const isDigit = (c: string | undefined): boolean => c !== undefined && c >= '0' && c <= '9';
const hasHangul = (s: string): boolean => /[가-힣]/.test(s);

/** 소문자로, `-` `_`는 빼고, 숫자는 digits대로 읽는다. */
function read(text: string, digits: Readonly<Record<string, string>>): Reading {
  const r: Reading = { text: '', spans: [] };
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (c === '-' || c === '_') continue;
    const lower = c.toLowerCase();
    const said = isDigit(c) ? digits[c] : lower.length === 1 ? lower : c; // İ는 소문자가 두 글자라 자리가 어긋난다
    if (said === undefined) continue;
    r.text += said;
    r.spans.push({ from: i, to: i + 1 });
  }
  return r;
}

/** 같은 글자를 셋 이상 늘여 쓴 것을 keep개로 줄인다(fuuuck → fuck, assss → ass). 둘은 그대로 둔다(rapper). */
function shrink({ text, spans }: Reading, keep: 1 | 2): Reading {
  const r: Reading = { text: '', spans: [] };
  for (let i = 0, end = 0; i < text.length; i = end) {
    while (text[end] === text[i]) end++;
    const left = end - i > 2 ? keep : end - i;
    r.text += text[i]!.repeat(left);
    for (let k = i; k < i + left; k++) r.spans.push({ from: spans[k]!.from, to: spans[k === i + left - 1 ? end - 1 : k]!.to });
  }
  return r;
}

/** 글을 읽는 꼴 모두. 숫자도 늘여 쓴 글자도 없는 보통 글은 하나뿐이다. */
function readingsOf(text: string): Reading[] {
  const all = [{}, ...(/[0-9]/.test(text) ? DIGITS : [])].map((digits) => read(text, digits));
  return all.flatMap((r) => (/(.)\1\1/.test(r.text) ? [r, shrink(r, 2), shrink(r, 1)] : [r]));
}

/** 이웃한 두 글자가 한 낱말로 이어지는가(한글끼리 · 영문끼리). 소문자 다음 대문자는 새 낱말이다(BigAss). */
const joins = (a = '', b = ''): boolean =>
  (hasHangul(a) && hasHangul(b)) || (/[a-z]/i.test(a) && /[a-z]/i.test(b) && !(/[a-z]/.test(a) && /[A-Z]/.test(b)));

/** 수를 욕설로 읽은 것인가: 수의 한가운데에서 끊기거나(시80) 영문자보다 숫자가 많다(a55 · 455마력). */
function isNumber(text: string, { from, to }: Span): boolean {
  if ((isDigit(text[from - 1]) && isDigit(text[from])) || (isDigit(text[to - 1]) && isDigit(text[to]))) return true;
  const found = text.slice(from, to);
  return !hasHangul(found) && found.replace(/[^0-9]/g, '').length > found.replace(/[^a-z]/gi, '').length;
}

/** 식이 맞는 자리 모두(서로 걸친 것도). */
function spansOf(re: RegExp, text: string): Span[] {
  const spans: Span[] = [];
  re.lastIndex = 0;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    spans.push({ from: m.index, to: m.index + m[0].length });
    re.lastIndex = m.index + 1;
  }
  return spans;
}

/** 욕설의 자리(원래 글 기준, 겹칠 수 있다). */
function findCurses(text: string): Span[] {
  const found: Span[] = [];
  let plain: Span[] | undefined; // 욕설 같은 것이 나와야 찾는다(거의 모든 글에는 없다)
  const isPlain = (s: Span): boolean => (plain ??= PLAIN_CONTEXT.flatMap((re) => spansOf(re, text))).some((p) => p.from <= s.from && s.to <= p.to);
  for (const { text: form, spans } of readingsOf(text)) {
    const look = (words: readonly string[], alone: boolean): void => {
      for (const w of words) {
        for (let i = form.indexOf(w); i >= 0; i = form.indexOf(w, i + 1)) {
          const s = { from: spans[i]!.from, to: spans[i + w.length - 1]!.to };
          if (alone && (joins(text[s.from - 1], text[s.from]) || joins(text[s.to - 1], text[s.to]))) continue;
          if (!isNumber(text, s) && !isPlain(s) && !excused(form, i, w.length)) found.push(s);
        }
      }
    };
    look(LONG, false);
    look(TOKENS, true);
  }
  return found;
}

/** 가린 자리의 표(cleanChat을 지난 글에는 없는 글자). */
const HIDDEN = '\0';

/** 욕설만 「***」로 바꾼 글(없으면 그대로). 글은 cleanChat을 지난 것(NFC · 60자 이내)이고, 가린 글도 60자 이내다. */
export function maskChat(text: string): string {
  // 가린 자리를 같은 길이의 표로 바꿔 가며 더 나오지 않을 때까지 본다: 앞 욕설이 가려지면 홀로 서는 욕설이 있다(좆시바)
  let seen = text;
  for (let found = findCurses(seen); found.length > 0; found = findCurses(seen)) {
    for (const { from, to } of found) seen = seen.slice(0, from) + HIDDEN.repeat(to - from) + seen.slice(to);
  }
  if (seen === text) return text;
  const shown = seen.replace(/\0+/g, '***');
  // 한 글자 욕설이 많아 60자를 넘으면 별을 욕설 길이만큼만 쓴다(뒤를 자르면 하던 말이 사라진다)
  return [...shown].length <= CHAT_MAX ? shown : seen.replace(/\0+/g, (run) => '*'.repeat(Math.min(run.length, 3)));
}
