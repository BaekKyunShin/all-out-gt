import { describe, expect, it } from 'vitest';
import { CARS } from '../data/cars';
import { DRIVERS } from '../data/drivers';
import { ALLOWED_PARTS, ALLOWED_TAILS, BANNED_LONG, BANNED_TOKENS } from './bannedWords';
import { checkNick, isNickProblem, nickKey, normalizeNick } from './nickname';

/** 코드 포인트로 글자를 만든다(풀어 쓴 자모·전각·폭 없는 글자 — 소스에 그대로 두면 편집기가 바꿔 버릴 수 있다). */
const cp = (...codes: number[]): string => String.fromCodePoint(...codes);
/** 풀어 쓴 자모: 가 = ᄀ + ᅡ, 김 = ᄀ + ᅵ + ᆷ. */
const GA_NFD = cp(0x1100, 0x1161);
const KIM_NFD = cp(0x1100, 0x1175, 0x11b7);

describe('닉네임 규칙(설계 1절)', () => {
  it.each([
    ['김GT', undefined], ['drift_king', undefined], ['kim-gt', undefined], ['A1', undefined], ['가나다라마바사아자차카타', undefined],
    ['김', 'short'], [' 김 ', 'short'], ['가나다라마바사아자차카타파', 'long'],
    ['kim gt', 'chars'], ['kim.gt', 'chars'], ['ㅋㅋ', 'chars'], ['김😀', 'chars'],
    ['-kim', 'edge'], ['kim_', 'edge'], ['kim--gt', 'double'], ['kim-_gt', 'double'],
    ['admin', 'banned'], ['운영자', 'banned'], ['xfuckx', 'banned'], ['시-발', 'banned'], ['s1bal', 'banned'],
  ] as const)('%s → %s', (raw, want) => {
    expect(checkNick(raw)).toBe(want);
  });

  it('길이는 글자 수(이모지 하나 = 한 글자, 앞뒤 공백 제외)', () => {
    expect(checkNick('  드리프트왕  ')).toBeUndefined();
    expect(checkNick('김😀')).toBe('chars'); // 두 글자라 짧지 않다 — 글자 종류에서 걸린다
  });

  it.each([
    ['전각 영문(ｋｉｍ)', cp(0xff4b, 0xff49, 0xff4d)],
    ['전각 숫자(GT１)', `GT${cp(0xff11)}`],
    ['폭 없는 공백(kim​gt)', `kim${cp(0x200b)}gt`],
    ['폭 없는 이음(김‍GT)', `김${cp(0x200d)}GT`],
    ['홑자모(ㄱㄱ)', cp(0x3131, 0x3131)],
    ['완성형으로 합쳐지지 않는 자모(ᄀᄀ)', cp(0x1100, 0x1100)],
  ])('%s → chars', (_, raw) => {
    expect(checkNick(raw)).toBe('chars');
  });

  it('중복 키: NFC + 소문자, 앞뒤 공백 제거', () => {
    expect(nickKey('DriftKing')).toBe(nickKey(' driftking '));
    expect(nickKey(GA_NFD)).toBe(nickKey('가')); // 풀어 쓴 자모 → 완성형
    expect(normalizeNick(` ${GA_NFD}GT `)).toBe('가GT'); // 보이는 그대로(대소문자 유지)
  });

  it('중복 키는 헷갈리게 닮은 글자를 같은 글자로 본다(l·1 → i, 0 → o): 보이는 이름은 친 그대로', () => {
    expect(nickKey('Ian')).toBe(nickKey('lan'));
    expect(nickKey('B0B')).toBe(nickKey('BOB'));
    expect(nickKey('kim1')).toBe(nickKey('kiml'));
    expect(nickKey('kim1')).toBe(nickKey('KIMI'));
    expect(nickKey('kim2')).not.toBe(nickKey('kimz'));
    expect(normalizeNick('B0B')).toBe('B0B');
  });

  it('풀어 쓴 자모로 친 한글도 완성형으로 보고 검사한다', () => {
    expect(checkNick(`${KIM_NFD}GT`)).toBeUndefined();
  });

  it('서버가 알린 까닭이 아는 규칙 위반인가(모르는 글자 · 물려받은 속성 이름은 아니다)', () => {
    for (const p of ['short', 'long', 'chars', 'edge', 'double', 'banned']) expect(isNickProblem(p), p).toBe(true);
    for (const p of [undefined, '', 'taken', 'toString', 'constructor']) expect(isNickProblem(p), String(p)).toBe(false);
  });
});

describe('욕설·예약어 거르기(설계 3-6)', () => {
  it('짧은 영어 금칙어는 낱말 전체일 때만(classic·assassin은 통과)', () => {
    expect(checkNick('classic')).toBeUndefined();
    expect(checkNick('assassin')).toBeUndefined();
    expect(checkNick('ass')).toBe('banned');
  });

  it.each([
    // 영어: 낱말 속의 짧은 금칙어(BANNED_TOKENS) 또는 보통 낱말(ALLOWED_PARTS) 속의 부분 일치 금칙어
    'classic', 'assassin', 'bass', 'cockpit', 'cocktail', 'peacock', 'hancock', 'hitchcock', 'cockatoo', 'shuttlecock',
    'dickson', 'dickens', 'dickinson', 'sussex', 'essex', 'wessex', 'middlesex', 'sextet', 'sextant', 'sexton',
    'yamashita', 'kinoshita', 'matsushita', 'ashkenazi', 'nazir', 'benazir', 'grape', 'grapefruit', 'drapery', 'scraper', 'skyscraper',
    'trapeze', 'parapet', 'therapeutic', 'therapist', 'rapper', 'wrapped', 'trapped', 'shiitake',
    'analog', 'canal', 'spicy', 'title', 'titan', 'raccoon', 'tycoon', 'document', 'swanky', 'hotwater', 'fukuoka', 'fukushima',
    'peninsula', 'cucumber', 'piston',
    // 예약어 allout은 낱말 전체만(다른 게임 fallout은 통과), admin은 badminton 속에서만 봐준다
    'fallout', 'callout', 'badminton', '주방장', '주방장김씨',
    // 대소문자를 섞어 써도(낱말 경계로만 나눈다)
    'McLaren', 'ClassicCar', 'AnalogKid', 'TitanFall',
    // 한국어: 보통 낱말 속의 금칙어
    '시바견', '시바이누', '감자지존', '왕자지존', '날보지존', '날보지마', '잠자지마', '남자지만', '여자지만', '자지러지게',
    '아저씨바보', '이건니거야', '메갈로돈', '짱개구리', '짱깨끗', '하나치킨', '무지개색', '애널리스트',
    '가자지구', '부자지간', '모자지간', '정보지', '홍보지원', '정보지식',
    // 한글에 붙은 숫자를 한국어로 읽어도 금칙어가 아니면 통과
    '피자2판', '김2', '드리프트8',
  ])('보통 낱말 %s는 통과', (nick) => {
    expect(checkNick(nick)).toBeUndefined();
  });

  it.each([
    // 낱말 전체(또는 -·_·숫자·한글↔영문·소문자→대문자 경계로 나뉜 조각)이면 짧은 금칙어도 막는다
    'ass', 'ass-kim', 'kim_ass', 'ass김', 'BigAss', 'twat', 'shit99', 'sex4you', 'GM김철수', 'GM운영', 'kimGM',
    // 부분 일치로 옮긴 짧은 금칙어(sex·cock·dick·shit·nazi·rape·kkk)는 다른 글자를 붙여도
    'sex', 'sex김', '김sex', 'sexgod', 'sexking', 'SexGod', 'cock', 'bigcock', 'BigCock', 'big_dick', 'dick김', 'shit',
    'nazi', 'nazi김', 'nazikim', 'rape', 'rapeking', 'kkkclan',
    // 겹친 낱말
    'cocksucker', 'dicksucker', 'dickface', 'shitface', 'asshat', 'asswipe', 'cumdump',
    // 보통 낱말에 금칙어를 덧붙인 것(봐주는 낱말 밖의 금칙어)
    'peacocksuck', 'cockpitdick', 'sussexsex',
    // 숫자를 글자로 읽은 꼴(5 → s, 9 → g, 1 → i·l)과 기호·숫자를 뺀 꼴
    'a55', '5ex', 'ni99a', 's1ut', 'f-u-c-k', 'b1tch', 'p0rn',
    // 같은 글자를 셋 이상 늘여 쓴 꼴과 끝의 복수 s
    'fuuuck', 'shiiit', 'sexxx', 'fags', 'dicks', 'assss',
    // 영어 욕설은 어디에 들어 있어도
    'xfuckx', 'motherfucker', 'bullshit', 'bitchy', 'pornstar',
    // 한국어 욕설을 영문 자판으로 친 꼴·로마자
    'tlqkf', 'qudtls', 'ssibal', 'shibal',
    // 한국어: 어디에 들어 있어도
    '시발', '씨발놈', '개새끼', '병신', '지랄', '좆밥', '존나빠름', '섹스', '니애미', '틀딱', '쪽바리', '깜둥이', '한남충', '김치녀',
    '시팔', '쉬발', '쒸발', '씨이발', '시이발', '개색', '개쉑', '개시키', '시부럴', '니기미', '조옷', '쪽발이', '조센징', '된장녀',
    '히틀러', '애널', '오르가즘',
    // 한글에 붙은 숫자를 한국어로 읽은 꼴(8 → 팔, 18 → 십팔, 2 → 이)
    '시8', '씨8', '씨8놈', '18놈', '딸딸2',
    // 보통 낱말 속에서만 봐주는 금칙어도 그 밖에서는 막는다
    '보지보지', '왕자지', '자지', '보지', '자지러',
    // 앞에 다른 한글이 있을 때만 봐주는 끝말(감자지존·가자지구는 통과)
    '보지존', '자지존', '자지존왕', '보지존짱', '보지존1', '자지구', 'x자지존',
    // 봐주는 낱말과 겹치거나 그 밖에 또 있는 금칙어(자지존 + 존나, 보지마 + 보지)
    '자지존나', '보지마보지',
    // 「시발점」은 욕설을 비켜 가는 흔한 수라 막는다(받아들인 오탐)
    '시발점',
    // 낱말 전체일 때만 막는 한국어(시바견·짱개구리·하나치킨은 통과)
    '시바', '시바_99', '씨바', '니거', '메갈', '메갈리아', '짱개', '짱깨', '나치',
  ])('금칙어 %s는 막는다', (nick) => {
    expect(checkNick(nick)).toBe('banned');
  });

  it.each([
    'admin', 'ADMIN', 'xadminx', 'sysadmin', 'moderator', 'official', 'allout', 'all-out', 'allout99', 'alloutgt', 'allout_gt',
    'gm', 'GM', 'gm-kim', '운영자', '관리자', '운영진', '공식', '시스템', '공식계정', '관리자1',
    '어드민', '운영팀', '개발자', '개발팀', '올아웃', '올아웃GT',
    '방장', '방장님', '방장1', '방-장', 'the방장', '방장_김',
  ])('예약어(운영자 · 방장 사칭) %s는 막는다', (nick) => {
    expect(checkNick(nick)).toBe('banned');
  });

  it.each([
    '신백균', '신백균1', '신_백균', '진짜신백균', 'BaekKyunShin', 'baekkyunshin', 'ShinBaekKyun', 'BaekKyunSh1n',
    '제작자', '게임제작자', '만든사람', '만든_사람',
  ])('예약어(크레딧에 이름이 있는 만든 사람 사칭) %s는 막는다', (nick) => {
    expect(checkNick(nick)).toBe('banned');
  });

  // 영문은 이름 전체만 막는다: 앞부분(baekkyun)만 보면 백경호(BaekKyungHo) 같은 다른 사람의 이름이 걸린다.
  it.each(['신백호', '백균이', '신균', '김백균', 'BKShin', 'baek_shin', 'kyunshin', 'BaekKyungHo', 'Baek_Kyung', 'baekkyung1', '내가만든차', '제작왕'])('만든 사람 이름과 닮기만 한 %s는 된다', (nick) => {
    expect(checkNick(nick)).toBeUndefined();
  });

  it('게임 속 차·드라이버 이름의 낱말은 금칙어에 걸리지 않는다', () => {
    const words = [...CARS.flatMap((c) => [c.brand, c.model, c.shortName]), ...DRIVERS.map((d) => d.name)]
      .flatMap((s) => s.split(/[^A-Za-z0-9가-힣]+/))
      .filter((w) => [...w].length >= 2 && [...w].length <= 12);
    expect(words.length).toBeGreaterThan(20);
    for (const w of words) expect(checkNick(w), w).toBeUndefined();
  });

  it('목록은 소문자·NFC이고 겹치지 않는다(비교가 소문자 NFC라 대문자 항목은 영영 안 걸린다)', () => {
    for (const w of [...BANNED_LONG, ...BANNED_TOKENS, ...ALLOWED_PARTS, ...ALLOWED_TAILS]) {
      expect(w, w).toBe(w.normalize('NFC').toLowerCase());
      expect(w, w).toMatch(/^[가-힣a-z]+$/);
    }
    for (const list of [BANNED_LONG, BANNED_TOKENS, ALLOWED_PARTS, ALLOWED_TAILS]) expect(new Set(list).size).toBe(list.length);
    expect(BANNED_LONG.filter((w) => BANNED_TOKENS.includes(w))).toEqual([]);
    // 봐주는 낱말은 부분 일치 금칙어를 품은 것만(아니면 둘 까닭이 없다)
    for (const w of [...ALLOWED_PARTS, ...ALLOWED_TAILS]) expect(BANNED_LONG.some((b) => w.includes(b)), w).toBe(true);
  });
});
