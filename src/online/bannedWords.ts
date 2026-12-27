/**
 * 닉네임 금칙어(설계 3-6): 직접 고른 목록이다 — 외부 목록을 가져오지 않아 라이선스·출처 표기 걱정이 없다.
 * 친구 방의 채팅 가리기(room/chatFilter.ts)도 예약어를 뺀 욕설(CURSE_*)을 같이 쓴다.
 * 닉네임의 비교는 nickname.ts가 한다: 소문자 NFC로 바꾸고, `-` `_`를 뺀 꼴·숫자를 글자로 읽은 꼴(5 → s, 1 → i·l …)·숫자를 뺀 꼴·
 * 한글에 붙은 숫자를 한국어로 읽은 꼴(시8 → 시팔)·같은 글자를 셋 이상 늘여 쓴 것을 줄인 꼴로도 본다.
 * 항목은 모두 소문자 한글·영문만 쓴다(nickname.test.ts가 지킨다).
 *
 * 어느 목록에 둘지: 보통 막으려면 CURSE_LONG(부분 일치)에 두고, 그 낱말을 품은 보통 낱말을 ALLOWED_PARTS·ALLOWED_TAILS에 더한다.
 * 보통 낱말·이름 속에 너무 흔해 하나하나 봐줄 수 없으면 CURSE_TOKENS(낱말 전체일 때만 — ass·tit·anal 등)에 둔다.
 * 욕설이 아니라 운영자·게임 사칭을 막는 말은 RESERVED_LONG·RESERVED_TOKENS에 둔다(채팅에서는 보통 말이다 — 「공식 기록」「시스템」).
 * 낱말마다의 판단은 nickname.test.ts에 예로 남긴다.
 */

/** 어디에 들어 있어도 욕설이다(부분 일치). */
export const CURSE_LONG: readonly string[] = [
  // ── 한국어 욕설
  '시발', '씨발', '씨빨', '시빨', '씨팔', '시팔', '쓰발', '쉬발', '쒸발', '씨이발', '시이발', '씨벌', '씨부랄', '시부랄', '시부럴',
  '씹', '좆', '좃', '조옷', '존나', '십팔놈', '십팔년',
  '개새끼', '개새기', '개색', '개세끼', '개쌔끼', '개섀끼', '쌔끼', '개쉐이', '개쉑', '개시키',
  '병신', '븅신', '빙신', '병쉰', '지랄', '염병', '엠창', '앰창',
  '니애미', '니미럴', '니기미', '느금', '느개비', '애미뒤', '애비뒤', '애미없', '애비없', '후레자식', '호로자식', '호로새끼',
  '썅', '쌍년', '쌍놈', '미친년', '미친놈', '걸레년',
  // ── 한국어 성적 낱말
  '보지', '자지', '섹스', '쎅스', '섹쓰', '쎾스', '빠구리', '자위행위', '딸딸이', '야동', '포르노', '강간', '성폭행', '창녀', '매춘',
  '원조교제', '젖꼭지', '애널', '오르가즘',
  // ── 한국어 비하어(성별·지역·나이·인종)·혐오
  '한남충', '김치녀', '된장녀', '일베충', '메갈리아', '틀딱', '맘충', '쪽바리', '쪽발이', '조센징', '깜둥이', '히틀러',
  // ── 한국어 욕설을 로마자·영문 자판으로 친 꼴(시발 = tlqkf, 병신 = qudtls, 지랄 = wlfkf, 존나 = whssk)
  'sibal', 'shibal', 'cibal', 'byungsin', 'byeongsin', 'gaesaekki', 'tlqkf', 'qudtls', 'wlfkf', 'whssk',
  // ── 영어 욕설·비하어·성적 낱말
  'fuck', 'bitch', 'cunt', 'piss', 'slut', 'whore', 'bastard', 'retard', 'nigger', 'nigga', 'faggot', 'hitler', 'nazi', 'kkk',
  'sex', 'cock', 'dick', 'shit', 'rape', 'porn', 'penis', 'vagina', 'pussy', 'wanker', 'blowjob', 'handjob', 'dildo', 'hentai', 'jizz',
  // 겹친 낱말: 짧은 금칙어(ass·cum)를 품었거나, 봐주는 낱말에 덧붙여 비켜 가지 못하게(peacock + cocksuck)
  'asshole', 'asshat', 'asswipe', 'jackass', 'cumshot', 'cumdump', 'bullshit', 'shithead', 'shitface', 'dickhead', 'dickface',
  'dicksuck', 'cocksuck', 'bigdick', 'bigcock',
];

/** 예약어(운영자·게임 사칭): 부분 일치. 마지막 줄은 크레딧과 랜딩 바닥글에 이름이 있는 만든 사람. */
const RESERVED_LONG: readonly string[] = [
  'admin', 'moderator', 'official', 'alloutgt', '운영자', '관리자', '운영진', '운영팀', '개발자', '개발팀', '어드민', '공식', '시스템', '올아웃',
  '신백균', 'baekkyunshin', 'shinbaekkyun', '제작자', '만든사람',
];

/** 이름 어디에 들어 있어도 막는다(부분 일치). */
export const BANNED_LONG: readonly string[] = [...CURSE_LONG, ...RESERVED_LONG];

/**
 * 낱말 전체일 때만 욕설이다: 이름 전체(기호·숫자를 뺀 꼴 포함)나 조각 하나가 이것과 같을 때. 조각은 `-` `_` · 숫자 · 한글↔영문 ·
 * 소문자→대문자(BigAss) 경계에서 나눈다. 보통 낱말 속에 너무 흔한 것들 — ass(classic·assassin·bass)·tit(title)·anal(analog)·
 * cum(document)·twat(hotwater)·rapist(therapist)·allout(fallout)·fuk(fukushima)·시바(시바견)·씨바(아저씨바보)·니거(니거야)·
 * 메갈(메갈로돈)·짱개(짱개구리)·나치(하나치킨).
 */
export const CURSE_TOKENS: readonly string[] = [
  'ass', 'fag', 'fck', 'fuk', 'fuq', 'cum', 'tit', 'tits', 'boob', 'boobs', 'anal', 'anus', 'rapist', 'twat', 'wank', 'milf', 'xxx',
  'kys', 'stfu', 'coon', 'spic', 'jap', 'nig', 'kike', 'gook', 'chink',
  '시바', '씨바', '니거', '메갈', '짱개', '짱깨', '니미', '나치',
];

/** 예약어: 낱말 전체일 때만. 「방장」은 친구 방의 명단과 채팅에서 방장 표시로 읽힌다(주방장은 된다). */
const RESERVED_TOKENS: readonly string[] = ['gm', 'allout', '방장', '방장님'];

/** 이름에서 낱말 전체일 때만 막는다. */
export const BANNED_TOKENS: readonly string[] = [...CURSE_TOKENS, ...RESERVED_TOKENS];

/**
 * 부분 일치 금칙어를 품은 보통 낱말: 금칙어가 이 낱말 안에 통째로 들어 있을 때만 봐준다(같은 이름의 다른 자리에 있거나 걸쳐 있는
 * 금칙어는 그대로 막는다 — peacocksuck). 보통 영어 낱말·이름, 한국어 끝말(날 보지 마·잠자지 마·남자지만).
 */
export const ALLOWED_PARTS: readonly string[] = [
  'badminton',
  'sussex', 'essex', 'middlesex', 'sextet', 'sextant', 'sexton', 'sextuple',
  'cockpit', 'cocktail', 'peacock', 'cockatoo', 'cockatiel', 'cockroach', 'cockney', 'cockerel', 'gamecock', 'woodcock', 'shuttlecock',
  'weathercock', 'poppycock', 'hancock', 'babcock', 'hitchcock',
  'dickens', 'dickson', 'dickinson', 'dickerson',
  'yamashita', 'kinoshita', 'matsushita', 'morishita', 'miyashita', 'takeshita', 'iwashita', 'yoshitaka', 'toshitaka',
  'ashkenazi', 'nazir', 'nazim',
  'grape', 'drape', 'scrape', 'trapez', 'parapet', 'therapeu', 'rapeseed',
  '보지마', '보지말', '보지않', '보지못', '자지마', '자지말', '자지않', '자지못', '자지러지', '남자지', '여자지',
  '정보지', '홍보지', '무지개색', '애널리',
];

/**
 * 끝말로만 봐주는 낱말: 바로 앞에 한글이 하나 이상 붙어 있을 때만 ALLOWED_PARTS처럼 봐준다(감자지존·날보지존·가자지구·부자지간은 통과,
 * 이름이 이것으로 시작하는 자지존·자지구는 막는다 — 앞말 없이 쓰면 금칙어를 그대로 쓰는 셈이다).
 */
export const ALLOWED_TAILS: readonly string[] = ['자지존', '보지존', '자지구', '자지간'];
