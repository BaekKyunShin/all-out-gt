/**
 * 닉네임 금칙어(설계 3-6): 직접 고른 목록이다 — 외부 목록을 가져오지 않아 라이선스·출처 표기 걱정이 없다.
 * 비교는 nickname.ts가 한다: 소문자 NFC로 바꾸고, `-` `_`를 뺀 꼴·숫자를 글자로 읽은 꼴(5 → s, 1 → i·l …)·숫자를 뺀 꼴로도 본다.
 * 항목은 모두 소문자 한글·영문만 쓴다(nickname.test.ts가 지킨다).
 *
 * 어느 목록에 둘지: 보통 낱말 속에 거의 안 나오면 BANNED_LONG(부분 일치), 짧거나 보통 낱말·이름 속에 흔히 들어 있으면 BANNED_TOKENS
 * (낱말 전체일 때만). 오탐이 생기면 그 낱말을 TOKENS로 옮기거나, 부분 일치로 꼭 막아야 하는 낱말이면 그것을 품은 보통 낱말을
 * ALLOWED_PARTS에 더한다. 낱말마다의 판단은 nickname.test.ts에 예로 남긴다.
 */

/** 이름 어디에 들어 있어도 막는다(부분 일치). */
export const BANNED_LONG: readonly string[] = [
  // ── 한국어 욕설
  '시발', '씨발', '씨빨', '시빨', '씨팔', '쓰발', '씨벌', '씨부랄', '시부랄', '씹', '좆', '좃', '존나',
  '개새끼', '개새기', '개색기', '개색끼', '개세끼', '개쌔끼', '개섀끼', '쌔끼', '개쉐이',
  '병신', '븅신', '빙신', '병쉰', '지랄', '염병', '엠창', '앰창',
  '니애미', '니미럴', '느금', '느개비', '애미뒤', '애비뒤', '애미없', '애비없', '후레자식', '호로자식', '호로새끼',
  '썅', '쌍년', '쌍놈', '미친년', '미친놈', '걸레년',
  // ── 한국어 성적 낱말
  '보지', '자지', '섹스', '쎅스', '섹쓰', '쎾스', '빠구리', '자위행위', '딸딸이', '야동', '포르노', '강간', '성폭행', '창녀', '매춘',
  '원조교제', '젖꼭지',
  // ── 한국어 비하어(성별·지역·나이·인종)
  '한남충', '김치녀', '일베충', '메갈리아', '틀딱', '맘충', '쪽바리', '깜둥이',
  // ── 한국어 욕설을 로마자·영문 자판으로 친 꼴(시발 = tlqkf, 병신 = qudtls, 지랄 = wlfkf, 존나 = whssk)
  'sibal', 'shibal', 'cibal', 'byungsin', 'byeongsin', 'gaesaekki', 'tlqkf', 'qudtls', 'wlfkf', 'whssk',
  // ── 영어 욕설·비하어·성적 낱말(4자 이상, 보통 낱말 속에 거의 안 나오는 것)
  'fuck', 'bitch', 'cunt', 'piss', 'slut', 'whore', 'bastard', 'asshole', 'jackass', 'dickhead', 'bigdick', 'bullshit', 'shithead',
  'nigger', 'nigga', 'faggot', 'retard', 'hitler',
  'porn', 'penis', 'vagina', 'pussy', 'wanker', 'blowjob', 'handjob', 'dildo', 'hentai', 'cumshot', 'jizz',
  // ── 예약어(운영자·게임 사칭)
  'admin', 'moderator', 'official', 'alloutgt', 'apexoverdrive', '운영자', '관리자', '운영진', '공식', '시스템',
];

/**
 * 낱말 전체일 때만 막는다: 이름 전체(기호·숫자를 뺀 꼴 포함)나 `-` `_` 숫자로 나뉜 조각 하나가 이것과 같을 때.
 * 보통 낱말 속에 흔히 들어 있는 것들 — ass(classic·assassin)·sex(sussex)·cock(cockpit)·dick(dickson)·shit(yamashita)·
 * rapist(therapist)·nazi(ashkenazi)·allout(fallout)·시바(시바견)·씨바(아저씨바보)·니거(니거야)·메갈(메갈로돈)·짱개(짱개구리).
 */
export const BANNED_TOKENS: readonly string[] = [
  'ass', 'sex', 'fag', 'fck', 'fuk', 'fuq', 'cum', 'tit', 'tits', 'boob', 'boobs', 'dick', 'cock', 'anal', 'anus', 'rape', 'rapist', 'twat',
  'wank', 'shit', 'milf', 'xxx', 'nazi', 'kkk', 'kys', 'stfu', 'coon', 'spic', 'jap', 'nig', 'kike', 'gook', 'chink',
  'gm', 'allout',
  '시바', '씨바', '니거', '메갈', '짱개', '짱깨', '니미',
];

/**
 * 부분 일치 금칙어를 품은 보통 낱말: 금칙어가 이 낱말 안에 통째로 들어 있을 때만 봐준다(같은 이름의 다른 자리에 있는 금칙어는 그대로 막는다).
 * 감자·왕자 + 지존, 날 보지 마, 잠자지 마처럼 한국어 끝말이 붙어 우연히 생기는 것과 badminton(admin).
 */
export const ALLOWED_PARTS: readonly string[] = [
  'badminton',
  '자지존', '보지존', '자지마', '자지말', '자지않', '자지못', '자지러', '보지마', '보지말', '보지않', '보지못',
];
