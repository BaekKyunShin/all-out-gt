import { describe, expect, it } from 'vitest';
import { CARS } from '../data/cars';
import { DRIVERS } from '../data/drivers';
import { ALLOWED_PARTS, BANNED_LONG, BANNED_TOKENS } from './bannedWords';
import { NICK_PROBLEM_TEXT, checkNick, nickKey, normalizeNick, type NickProblem } from './nickname';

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

  it('중복 키: NFC + 소문자, 앞뒤 공백 제거', () => {
    expect(nickKey('DriftKing')).toBe(nickKey(' driftking '));
    expect(nickKey('가')).toBe(nickKey('가')); // 풀어 쓴 자모 → 완성형
    expect(normalizeNick(' 가GT ')).toBe('가GT'); // 보이는 그대로(대소문자 유지)
  });

  it('풀어 쓴 자모로 친 한글도 완성형으로 보고 검사한다', () => {
    expect(checkNick('김GT')).toBeUndefined(); // 김GT
  });

  it('문제마다 화면 문구가 있다', () => {
    const all: NickProblem[] = ['short', 'long', 'chars', 'edge', 'double', 'banned'];
    for (const p of all) expect(NICK_PROBLEM_TEXT[p], p).toMatch(/\S/);
    expect(Object.keys(NICK_PROBLEM_TEXT).sort()).toEqual([...all].sort());
  });
});

describe('욕설·예약어 거르기(설계 3-6)', () => {
  it('짧은 영어 금칙어는 낱말 전체일 때만(classic·sussex는 통과)', () => {
    expect(checkNick('classic')).toBeUndefined();
    expect(checkNick('sussex')).toBeUndefined();
    expect(checkNick('sex')).toBe('banned');
  });

  it.each([
    // 영어: 낱말 속에 든 짧은 금칙어는 통과(BANNED_TOKENS)
    'assassin', 'bass', 'cockpit', 'peacock', 'dickson', 'analog', 'canal', 'grape', 'scrape', 'therapist', 'spicy', 'title', 'titan',
    'raccoon', 'tycoon', 'document', 'swanky', 'hotwater', 'yamashita', 'kinoshita', 'ashkenazi', 'fukuoka', 'cucumber',
    // 예약어 allout은 낱말 전체만 — 다른 게임 이름 fallout은 통과. admin은 badminton 속에서만 봐준다(ALLOWED_PARTS).
    'fallout', 'callout', 'badminton',
    // 한국어: 보통 낱말 속의 금칙어
    '시바견', '시바이누', '감자지존', '왕자지존', '날보지마', '잠자지마', '아저씨바보', '이건니거야', '메갈로돈', '짱개구리', '짱깨끗',
  ])('보통 낱말 %s는 통과', (nick) => {
    expect(checkNick(nick)).toBeUndefined();
  });

  it.each([
    // 낱말 전체(또는 -·_·숫자로 나뉜 조각)이면 짧은 금칙어도 막는다
    'ass', 'ass-kim', 'kim_ass', 'cock', 'big_dick', 'rape', 'twat', 'nazi', 'shit', 'shit99', 'sex4you',
    // 숫자를 글자로 읽은 꼴(5 → s, 9 → g, 1 → i·l)과 기호·숫자를 뺀 꼴
    'a55', '5ex', 'ni99a', 's1ut', 'f-u-c-k', 'b1tch', 'p0rn',
    // 영어 욕설은 어디에 들어 있어도
    'xfuckx', 'motherfucker', 'bullshit', 'bitchy', 'pornstar',
    // 한국어 욕설을 영문 자판으로 친 꼴·로마자
    'tlqkf', 'qudtls', 'ssibal', 'shibal',
    // 한국어: 어디에 들어 있어도
    '시발', '씨발놈', '개새끼', '병신', '지랄', '좆밥', '존나빠름', '섹스', '니애미', '틀딱', '쪽바리', '깜둥이', '한남충', '김치녀',
    // 보통 낱말 속에서만 봐주는 금칙어(감자지존·날보지마)도 그 밖에서는 막는다
    '보지보지', '왕자지', '자지', '보지',
    // 봐주는 낱말과 겹치거나 그 밖에 또 있는 금칙어는 막는다(자지존 + 존나, 보지마 + 보지)
    '자지존나', '보지마보지',
    // 「시발점」은 욕설을 비켜 가는 흔한 수라 막는다(받아들인 오탐)
    '시발점',
    // 낱말 전체일 때만 막는 한국어(시바견·짱개구리는 통과)
    '시바', '시바_99', '씨바', '니거', '메갈', '메갈리아', '짱개', '짱깨',
  ])('금칙어 %s는 막는다', (nick) => {
    expect(checkNick(nick)).toBe('banned');
  });

  it.each([
    'admin', 'ADMIN', 'xadminx', 'sysadmin', 'moderator', 'official', 'allout', 'all-out', 'allout99', 'alloutgt', 'allout_gt',
    'gm', 'GM', 'gm-kim', '운영자', '관리자', '운영진', '공식', '시스템', '공식계정', '관리자1',
  ])('예약어(운영자 사칭) %s는 막는다', (nick) => {
    expect(checkNick(nick)).toBe('banned');
  });

  it('게임 속 차·드라이버 이름의 낱말은 금칙어에 걸리지 않는다', () => {
    const words = [...CARS.flatMap((c) => [c.brand, c.model, c.shortName]), ...DRIVERS.map((d) => d.name)]
      .flatMap((s) => s.split(/[^A-Za-z0-9가-힣]+/))
      .filter((w) => [...w].length >= 2 && [...w].length <= 12);
    expect(words.length).toBeGreaterThan(20);
    for (const w of words) expect(checkNick(w), w).toBeUndefined();
  });

  it('목록은 소문자·NFC이고 겹치지 않는다(비교가 소문자 NFC라 대문자 항목은 영영 안 걸린다)', () => {
    for (const w of [...BANNED_LONG, ...BANNED_TOKENS, ...ALLOWED_PARTS]) {
      expect(w, w).toBe(w.normalize('NFC').toLowerCase());
      expect(w, w).toMatch(/^[가-힣a-z]+$/);
    }
    // 봐주는 낱말은 부분 일치 금칙어를 품은 것만(아니면 둘 까닭이 없다)
    for (const w of ALLOWED_PARTS) expect(BANNED_LONG.some((b) => w.includes(b)), w).toBe(true);
    expect(new Set(BANNED_LONG).size).toBe(BANNED_LONG.length);
    expect(new Set(BANNED_TOKENS).size).toBe(BANNED_TOKENS.length);
    expect(BANNED_LONG.filter((w) => BANNED_TOKENS.includes(w))).toEqual([]);
  });
});
